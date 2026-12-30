// All queries in one read transaction. Never trust a client-supplied owner.
async function report(db,user,params) {
  const owner=user.role==="ADMIN"?"1":"r.user_id="+Number(user.id);
  const rev="SELECT value FROM app_meta WHERE key='state_revision'";
  if (params.has("detail")) {
    const [v,items]=await db.batch([rev,{sql:`SELECT i.id,i.product_id productId,i.quantity,i.unit,i.unit_price unitPrice,i.subtotal,
      coalesce(i.free_name,b.name,p.name || ' (nama saat ini)', 'Barang lama') name FROM purchase_records r JOIN purchase_items i ON i.purchase_id=r.id
      LEFT JOIN bill_names b ON b.line_id=i.id LEFT JOIN products p ON p.id=i.product_id WHERE ${owner} AND r.id=? ORDER BY i.id`,args:[params.get("detail")]}],"read");
    return {revision:v.rows[0].value,items:items.rows};
  }
  const page=Number(params.get("page")||1),date=params.get("date"),month=params.get("month");
  const outlet=Number(params.get("outlet")||0),q=(params.get("q")||"").trim();
  if(!Number.isSafeInteger(page)||page<1||page>10000000||!Number.isSafeInteger(outlet)||
     !/^\d{4}-\d\d-\d\d$/.test(date)||!/^\d{4}-\d\d$/.test(month)) return null;
  const summary=params.get("mode")==="dashboard";
  const day=["r.date=?",[date]],monthly=["r.date BETWEEN ? AND ?",[month+"-01",month+"-31"]];
  const [period,values]=params.get("period")==="month"?monthly:day;
  const [selected,selectedArgs]=params.get("dashboard")==="month"?monthly:day;
  let where=owner, args=[];
  if(summary) {
    where+=" AND "+period;
    args.push(...values);
    if(outlet){where+=" AND r.outlet_location_id=?";args.push(outlet)}
    if(q){
      where+=` AND (instr(lower(r.id||' '||coalesce(r.note,'')),lower(?)) OR
        r.user_id IN (SELECT id FROM users WHERE instr(lower(name),lower(?))) OR
        r.outlet_location_id IN (SELECT id FROM locations WHERE instr(lower(name),lower(?))) OR
        EXISTS(SELECT 1 FROM purchase_items i LEFT JOIN bill_names b ON b.line_id=i.id LEFT JOIN products p ON p.id=i.product_id
          WHERE i.purchase_id=r.id AND instr(lower(coalesce(i.free_name,b.name,p.name || ' (nama saat ini)', 'Barang lama')),lower(?))))`;
      args.push(q,q,q,q);
    }
  }
  const join=" FROM purchase_records r JOIN purchase_items i ON r.id=i.purchase_id ";
  const totals=([condition,args])=>({sql:`SELECT r.outlet_location_id outlet,count(DISTINCT r.id) records,
      count(*) items,sum(i.subtotal) total ${join} WHERE ${owner} AND ${condition} GROUP BY r.outlet_location_id ORDER BY total DESC`,args});
  const queries=[rev,{sql:"SELECT count(*) n FROM purchase_records r WHERE "+where,args},
    {sql:`WITH bills AS (SELECT r.* FROM purchase_records r WHERE ${where}
      ORDER BY r.created_at DESC,r.id DESC LIMIT 9 OFFSET ?)
      SELECT b.id,b.outlet_location_id outletLocationId,b.user_id userId,b.date,b.note,b.type,b.created_at createdAt,
      (SELECT sum(subtotal) FROM purchase_items WHERE purchase_id=b.id) total,
      (SELECT count(*) FROM purchase_items WHERE purchase_id=b.id) itemCount
      FROM bills b ORDER BY b.created_at DESC,b.id DESC`,args:[...args,(page-1)*9]}];
  // Materialize text matches once for both the count and the page.
  const search=summary && q;
  if(search) {
    queries.splice(1,2,{
      sql:`WITH matches AS MATERIALIZED (SELECT r.id,r.created_at FROM purchase_records r WHERE ${where}),
        page AS (SELECT id FROM matches ORDER BY created_at DESC,id DESC LIMIT 9 OFFSET ?)
        SELECT c.n,b.id,b.outlet_location_id outletLocationId,b.user_id userId,b.date,b.note,b.type,b.created_at createdAt,
          (SELECT sum(subtotal) FROM purchase_items WHERE purchase_id=b.id) total,
          (SELECT count(*) FROM purchase_items WHERE purchase_id=b.id) itemCount
        FROM (SELECT count(*) n FROM matches) c LEFT JOIN page ON 1 LEFT JOIN purchase_records b ON b.id=page.id
        ORDER BY b.created_at DESC,b.id DESC`,args:[...args,(page-1)*9]
    });
  }
  if (!params.has("listOnly")) {
    queries.push(totals(day),totals(monthly));
    if(summary) queries.push(
      {sql:`SELECT r.date,sum(i.subtotal) total ${join} WHERE ${owner} AND ${monthly[0]} GROUP BY r.date ORDER BY r.date`,args:monthly[1]},
      {sql:`SELECT coalesce(i.free_name,b.name,p.name || ' (nama saat ini)', 'Barang lama') name,sum(i.subtotal) total ${join} LEFT JOIN bill_names b ON b.line_id=i.id LEFT JOIN products p ON p.id=i.product_id
        WHERE ${owner} AND ${selected} GROUP BY coalesce(i.free_name,b.name,p.name || ' (nama saat ini)', 'Barang lama') ORDER BY total DESC,name LIMIT 5`,args:selectedArgs});
  }
  const results=await db.batch(queries,"read");
  if(search) results.splice(2,0,{rows:results[1].rows.filter(row=>row.id!=null).map(({n,...bill})=>bill)});
  const [v,count,records,d,m,trend,top]=results;
  const total=count.rows[0].n,pages=Math.max(1,Math.ceil(total/9));
  if(total && page>pages){params.set("page",pages);return report(db,user,params)}
  return {revision:v.rows[0].value,purchaseRecords:records.rows,purchaseItems:[],
    billing:{total,page:Math.min(page,pages),pages},...(d?{analytics:{day:d.rows,month:m.rows,trend:trend?.rows||[],top:top?.rows||[]}}:{})};
}
module.exports=report;
