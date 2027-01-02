const revisionSQL = "SELECT value FROM app_meta WHERE key='state_revision'";
const productsSQL = "SELECT id,name,unit,min_stock AS minStock,location_id AS locationId,active FROM products";
const stockSQL = "SELECT product_id AS productId,location_id AS locationId,quantity FROM product_stocks";
const locationsSQL = "SELECT id,name,type FROM locations ORDER BY id";
// Use the same predicate for the partial index and the historical-unit lookup.
const conversionSQL = "operation='product-update' AND CASE WHEN json_valid(details) THEN json_extract(details,'$.factor') END IS NOT NULL";

const indexStatements = [
    "CREATE TABLE IF NOT EXISTS opname_sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS opname_locks (location_id INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES opname_sessions(id))",
    "CREATE TABLE IF NOT EXISTS bill_names (line_id INTEGER PRIMARY KEY REFERENCES purchase_items(id) ON DELETE CASCADE, name TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS sync_versions (domain TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS line_snapshots (line_id INTEGER PRIMARY KEY REFERENCES transaction_items(id) ON DELETE CASCADE, product_name TEXT, unit TEXT, location_name TEXT)",
    "CREATE TABLE IF NOT EXISTS stock_reasons (transaction_id TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE, reason TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS product_events (id INTEGER PRIMARY KEY,actor INTEGER,product_id INTEGER,operation TEXT,details TEXT,created_at TEXT)",
    "CREATE INDEX IF NOT EXISTS unit_conversions ON product_events(product_id,created_at,id) WHERE "+conversionSQL,
    "CREATE INDEX IF NOT EXISTS bills_period ON purchase_records(date,created_at,id)",
    "CREATE INDEX IF NOT EXISTS bills_user_period ON purchase_records(user_id,date,created_at,id)",
    "CREATE INDEX IF NOT EXISTS bills_recent ON purchase_records(created_at,id)",
    "CREATE INDEX IF NOT EXISTS bills_product_price ON purchase_items(product_id,id DESC) WHERE unit_price>0",
    `CREATE TRIGGER IF NOT EXISTS remember_line AFTER INSERT ON transaction_items BEGIN
       INSERT INTO line_snapshots(line_id,product_name,unit,location_name)
       SELECT NEW.id,p.name,p.unit,l.name FROM products p LEFT JOIN locations l ON l.id=NEW.location_id WHERE p.id=NEW.product_id;
     END`,
    "CREATE INDEX IF NOT EXISTS tx_kind_date ON transactions(type,created_at,id)",
    "CREATE INDEX IF NOT EXISTS tx_recent ON transactions(created_at,id)",
    "CREATE INDEX IF NOT EXISTS tx_kind ON transactions(type)",
    "CREATE INDEX IF NOT EXISTS lines_tx ON transaction_items(transaction_id)",
    "CREATE INDEX IF NOT EXISTS lines_product ON transaction_items(product_id,transaction_id)",
    "CREATE INDEX IF NOT EXISTS purchases_owner ON purchase_records(user_id)",
    "CREATE INDEX IF NOT EXISTS prices_product ON purchase_items(product_id,id)",
    "CREATE INDEX IF NOT EXISTS purchases_lines ON purchase_items(purchase_id)"
];

async function indexes(db) {
  await db.batch(indexStatements, "write");
}

// Remote deployments may extend an existing schema, never seed or rewrite records.
async function upgradeExisting(db) {
  const required = ["user_events","user_events_action","receipts",
    ...indexStatements.map(sql=>sql.split(" ")[5])];
  const schema = await db.execute("SELECT name FROM sqlite_master WHERE type IN ('table','index','trigger')");
  const names = new Set(schema.rows.map(row=>row.name));
  if (required.every(name=>names.has(name))) return;
  const tx = await db.transaction("write");
  try {
    const snapshot = async () => {
      const tables = ["users","locations","products","product_stocks","transactions",
        "transaction_items","purchase_records","purchase_items","app_meta"];
      const counts = tables.map(name=>"(SELECT count(*) FROM "+name+") AS "+name);
      const result = await tx.execute("SELECT "+counts.join(",")+
        ", (SELECT value FROM app_meta WHERE key='state_revision') AS revision"+
        ", (SELECT count(*) FROM transaction_items WHERE location_id IS NULL) AS missingLocations"+
        ", (SELECT count(*) FROM users WHERE role='ADMIN') AS admins");
      return result.rows[0];
    };
    const before = await snapshot();
    if (!before.admins || before.revision == null) throw Error("Database produksi belum siap.");
    await require("./users").addAccountSchema(tx);
    await tx.execute("CREATE TABLE IF NOT EXISTS receipts (actor INTEGER NOT NULL, token TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(actor, token))");
    await tx.batch(indexStatements);
    const after = await snapshot();
    if (JSON.stringify(before)!==JSON.stringify(after)) throw Error("Verifikasi migrasi gagal.");
    await tx.commit();
    console.info("Schema upgrade verified", JSON.stringify(after));
  } finally { tx.close(); }
}

function purchaseFilter(user) {
  return user.role==="ADMIN" ? "1" : user.role==="AKUNTAN" ? "r.user_id="+Number(user.id) : "0";
}

const versionSQL="SELECT domain,version FROM sync_versions";
const versions=result=>Object.fromEntries(result.rows.map(row=>[row.domain,row.version]));
const revisionQuery="SELECT value,domain,version FROM app_meta LEFT JOIN sync_versions ON 1 WHERE key='state_revision'";
function revision(result) {
  return {revision:result.rows[0].value,versions:versions({rows:result.rows.filter(r=>r.domain)})};
}
function priceSQL(user){
  return "SELECT i.product_id productId,i.unit_price unitPrice,r.date,"+
    "max(r.created_at||printf('%020d',i.id)) stamp FROM purchase_items i "+
    "JOIN purchase_records r ON r.id=i.purchase_id JOIN products p ON p.id=i.product_id AND p.unit=i.unit "+
    "WHERE i.product_id IS NOT NULL AND i.unit_price>0 AND r.type='PURCHASE' AND "+purchaseFilter(user)+" GROUP BY i.product_id";
}
function priceMap(result){
  return Object.fromEntries((result?.rows||[]).map(p=>[p.productId,{item:{unitPrice:p.unitPrice},record:{date:p.date}}]));
}
async function prices(db,user){
  const [rev,result]=await db.batch([revisionSQL,priceSQL(user)],"read");
  return {revision:rev.rows[0].value,prices:priceMap(result)};
}
async function stocks(db,user,skipPrices=false) {
  const queries = [revisionSQL,versionSQL,"SELECT id,name,username,role FROM users ORDER BY id",locationsSQL,
    productsSQL+" ORDER BY id",stockSQL+" ORDER BY product_id,location_id"];
  const restricted=user.role!=="ADMIN";
  if (restricted) queries.push("SELECT location_id FROM opname_locks");
  if (!skipPrices && user.role!=="STAFF") queries.push(priceSQL(user));
  const [rev,domains,users,locations,products,quantities,...extra] = await db.batch(queries,"read");
  const blindLocationIds=restricted?extra.shift().rows.map(r=>r.location_id):[];
  const staff=user.role==="STAFF";
  const catalog=staff?products.rows.filter(p=>p.active && !blindLocationIds.includes(p.locationId))
    .map(({id,name,locationId,unit})=>({id,name,locationId,unit,active:true})):
    products.rows.map(p=>({...p,active:Boolean(p.active)}));
  const allowed=staff?new Set(catalog.map(p=>p.id)):null;
  return {versions:versions(domains),revision:rev.rows[0].value,purchaseRecords:[],purchaseItems:[],users:users.rows,locations:locations.rows,
    products:catalog,blindLocationIds,
    productStocks:quantities.rows.filter(r=>!blindLocationIds.includes(r.locationId) && (!allowed || allowed.has(r.productId))),
    prices:priceMap(extra[0])};
}

async function purchases(db,user) {
  const limit=100;
  const recent="SELECT id FROM purchase_records r WHERE "+purchaseFilter(user)+" ORDER BY date DESC,created_at DESC,id DESC LIMIT "+limit;
  const filter="r.id IN ("+recent+")";
  const [rev,records,items]=await db.batch([revisionSQL,
    "SELECT id,outlet_location_id outletLocationId,user_id userId,date,note,type,created_at createdAt FROM purchase_records r WHERE "+filter+" ORDER BY date,created_at,id",
    "SELECT i.id,purchase_id purchaseId,product_id productId,free_name freeName,(SELECT name FROM bill_names WHERE line_id=i.id) productName,quantity,unit,unit_price unitPrice,subtotal FROM purchase_items i JOIN purchase_records r ON r.id=i.purchase_id WHERE "+filter+" ORDER BY i.id"
  ],"read");
  return {revision:rev.rows[0].value,limit,purchaseRecords:records.rows,purchaseItems:items.rows};
}

// Reuse exact totals only when the read transaction sees the same revision.
const historyTotals=new WeakMap();
function countQuery(db,from,args,rolling=false,alternate=null){
  const sql=alternate?.sql || "SELECT count(*) n"+from;
  const bindings=alternate?.args || args;
  const key=JSON.stringify([sql,rolling?[args[0],null,...args.slice(2)]:args]);
  const cached=historyTotals.get(db)?.get(key);
  const cutoff=rolling?args[1]:null;
  // A rolling window can lose rows even when the revision stays unchanged.
  const guard=rolling?" AND NOT EXISTS(SELECT 1 FROM transactions WHERE created_at>=? AND created_at<?)":"";
  return {key,cutoff,query:cached && (!rolling || cached.cutoff<=cutoff) ? {
    sql:"SELECT CASE WHEN ("+revisionSQL+")=?"+guard+" THEN ? ELSE ("+sql+") END n",
    args:[cached.revision,...(rolling?[cached.cutoff,cutoff]:[]),cached.n,...bindings]
  } : {sql,args:bindings}};
}

// For a broad date range count the covering product index and subtract the
// small tails. Never scan both tails just to decide which plan to use.
function datedProductCount(product,start,end,sliced,from){
  const outside=op=>"SELECT 1 FROM transactions WHERE created_at"+op+"? LIMIT 1 OFFSET 128";
  const tail=op=>"SELECT count(*)"+sliced.replace("t.created_at>=? AND t.created_at<?","t.created_at"+op+"?");
  return {
    sql:`SELECT CASE
      WHEN NOT EXISTS(SELECT 1 FROM transaction_items WHERE product_id=? LIMIT 1 OFFSET 256)
        THEN (SELECT count(*) ${from})
      WHEN EXISTS(${outside("<")}) OR EXISTS(${outside(">=")})
        THEN (SELECT count(*) ${sliced})
      ELSE (SELECT count(*) FROM transaction_items WHERE product_id=?)
        - (${tail("<")}) - (${tail(">=")}) END n`,
    args:[product,product,start,end,start,end,product,start,end,product,product,start,product,end]
  };
}

// Limit by transaction before joining its lines, so multi-location records stay together.
async function history(db,params,dashboard=false,user) {
  const page = dashboard ? 1 : Number(params.get("page")||1);
  const product = dashboard ? 0 : Number(params.get("productId")||0);
  if (!Number.isSafeInteger(page)||page<1||page>10000000||!Number.isSafeInteger(product)||product<0) return null;
  const size = dashboard ? 5 : 9;
  const args = product ? [product] : [];
  let from = " FROM transactions t";
  if (product) {
    from += " JOIN transaction_items line ON line.transaction_id=t.id WHERE line.product_id=?";
    if (params.get("period")==="month") {
      from+=" AND t.created_at>=?";
      args.push(new Date(Date.now()-30*86400000).toISOString());
    }
  }
  // Local calendar boundaries supplied as UTC instants. Keep the index usable.
  const start=params.get("start"), end=params.get("end");
  const bounded=start!==null || end!==null;
  if (bounded) {
    if (![start,end].every(value=>value && Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString()===value) || start>=end) return null;
    if (!dashboard) {
      from+=(product?" AND":" WHERE")+" t.created_at>=? AND t.created_at<?";
      args.push(start,end);
    }
  }
  const kind=params.get("kind");
  if (!dashboard && kind) {
    if (!["INBOUND","OUTBOUND"].includes(kind)) return null;
    from+=(product||bounded?" AND":" WHERE")+" t.type=?";
    args.push(kind);
  }
  // For a date slice start with the covering time index, then probe matching lines.
  const sliced=from.replace(" JOIN transaction_items"," CROSS JOIN transaction_items");
  const countFrom=product && !bounded && !kind && params.get("period")!=="month" ?
    " FROM transaction_items WHERE product_id=?":product && bounded?sliced:from;
  const selectPage=source=>"SELECT t.id"+(product?",line.id lineId":"")+source+
    " ORDER BY t.created_at DESC,t.id DESC"+(product?",line.id DESC":"")+" LIMIT ? OFFSET ?";
  let selection=selectPage(from),pageArgs=[...args,size,(page-1)*size];
  if(product && page<=10) {
    // Probe a bounded prefix of the product index. Only one branch runs.
    const busy=sliced;
    selection="WITH busy AS MATERIALIZED (SELECT 1 FROM transaction_items WHERE product_id=? LIMIT 1 OFFSET 2047) "+
      "SELECT * FROM ("+selectPage(busy+" AND EXISTS(SELECT 1 FROM busy)")+") UNION ALL "+
      "SELECT * FROM ("+selectPage(from+" AND NOT EXISTS(SELECT 1 FROM busy)")+")";
    pageArgs=[product,...pageArgs,...pageArgs];
  }
  const totalsToRead=dashboard
    ? ["INBOUND","OUTBOUND"].map(type=>countQuery(db," FROM transactions WHERE type=?",[type]))
    : [countQuery(db,countFrom,args,Boolean(product && params.get("period")==="month"),
        product && bounded && !kind && params.get("period")!=="month"
          ? datedProductCount(product,start,end,sliced,from) : null)];
  if(dashboard && bounded) {
    for(const type of ["INBOUND","OUTBOUND"])
      totalsToRead.push(countQuery(db," FROM transactions WHERE type=? AND created_at>=? AND created_at<?",[type,start,end]));
  }
  const pair=(a,b)=>({
    sql:"SELECT 'INBOUND' type,n FROM ("+a.query.sql+") UNION ALL SELECT 'OUTBOUND',n FROM ("+b.query.sql+")",
    args:[...a.query.args,...b.query.args]
  });
  const [first,second,dayIn,dayOut]=totalsToRead;
  const [rev,count,rows,daily]=await db.batch([revisionSQL,
    dashboard
      ? pair(first,second)
      : first.query,
    {sql:"WITH selected AS MATERIALIZED ("+selection+") SELECT t.id,t.type,t.user_id userId,t.source_location_id sourceLocationId,"+
      "t.dest_location_id destLocationId,t.created_at createdAt,i.id itemId,i.product_id productId,i.location_id locationId,i.quantity,h.product_name productName,h.unit historicalUnit,h.location_name historicalLocation,sr.reason,"+
      `CASE WHEN nullif(trim(h.unit),'') IS NULL THEN (
        SELECT json_extract(e.details,'$.before.unit') FROM product_events e
        WHERE e.product_id=i.product_id AND e.created_at>=t.created_at AND ${conversionSQL}
        ORDER BY e.created_at,e.id LIMIT 1
      ) END priorUnit `+
      "FROM selected s CROSS JOIN transactions t ON t.id=s.id LEFT JOIN transaction_items i ON "+
      (product?"i.id=s.lineId":"i.transaction_id=t.id")+" LEFT JOIN line_snapshots h ON h.line_id=i.id LEFT JOIN stock_reasons sr ON sr.transaction_id=t.id "+
      (user?.role==="ADMIN"?"":"WHERE i.location_id NOT IN (SELECT location_id FROM opname_locks) ")+
      "ORDER BY t.created_at,t.id,i.id",args:pageArgs},
    ...(dashboard && bounded ? [pair(dayIn,dayOut)] : [])
  ],"read");
  const totals=historyTotals.get(db) || new Map();
  totalsToRead.forEach(({key,cutoff},index)=>{
    if(totals.size>=64 && !totals.has(key)) totals.delete(totals.keys().next().value);
    totals.set(key,{revision:rev.rows[0].value,n:index<2?count.rows[index].n:daily.rows[index-2].n,cutoff});
  });
  historyTotals.set(db,totals);
  if (!dashboard && page>1 && !rows.rows.length) {
    const last=Math.max(1,Math.ceil(count.rows[0].n/size));
    if (last<page) {
      const corrected=new URLSearchParams(params);
      corrected.set("page",last);
      return history(db,corrected,false,user);
    }
  }
  const counts=Object.fromEntries(count.rows.map(r=>[r.type,r.n]));
  const transactions=new Map(),transactionItems=[];
  for(const {itemId,productId,locationId,quantity,productName,historicalUnit,historicalLocation,priorUnit,...tx} of rows.rows){
    transactions.set(tx.id,tx);
    if(itemId!=null) transactionItems.push({id:itemId,transactionId:tx.id,productId,locationId,quantity,productName,historicalUnit,historicalLocation,...(priorUnit?{priorUnit}:{})});
  }
  const inboundCount=counts.INBOUND||0,outboundCount=counts.OUTBOUND||0;
  const dayCounts=Object.fromEntries((daily?.rows||[]).map(r=>[r.type,r.n]));
  return {revision:rev.rows[0].value,...(dashboard?{inboundCount,outboundCount}:{}),page,
    ...(daily?{todayInbound:dayCounts.INBOUND||0,todayOutbound:dayCounts.OUTBOUND||0}:{}),
    pageCount:Math.max(1,Math.ceil((dashboard?inboundCount+outboundCount:count.rows[0].n)/size)),
    transactions:[...transactions.values()],transactionItems};
}

// Only load rows needed to validate the command, inside the same write transaction.
async function context(tx,input,checks=[]) {
  const movement=input.operation==="transactions";
  const purchase=input.operation==="purchase";
  const ids=Array.isArray(input.items)?[...new Set(input.items.map(i=>i?.productId).filter(Number.isSafeInteger))]:[];
  const filter=" IN (SELECT value FROM json_each(?))";
  const args=[JSON.stringify(ids)];
  const queries=[revisionSQL,locationsSQL];
  if (movement || purchase) {
    queries.push({sql:productsSQL+" WHERE id"+filter,args},
      {sql:movement?stockSQL+" WHERE product_id"+filter:"SELECT 0 WHERE 0",args:movement?args:[]},
      {sql:"SELECT id FROM "+(movement?"transactions":"purchase_records")+" WHERE id=?",args:[String(input.transaction?.id??input.record?.id??"")]});
  } else {
    queries.push(productsSQL);
    if (Number.isSafeInteger(input.product?.id)) queries.push({sql:stockSQL+" WHERE product_id=?",args:[input.product.id]});
  }
  if(movement) queries.push({sql:`SELECT
    (SELECT value FROM app_meta WHERE key='movement:latest') AS latest,
    (SELECT value FROM app_meta WHERE key='movement:base') AS base,
    (SELECT max(value) FROM app_meta WHERE key IN
      (SELECT 'movement:'||value FROM json_each(?))) AS touched`,args});
  const results=await tx.batch([...queries,...checks]);
  const [rev,locations,products,stock,existing,guard]=results.slice(0,queries.length);
  const marker=movement ? guard.rows[0] : null;
  const revision=rev.rows[0].value;
  // A legacy write, import, product edit or adjustment breaks the chain.
  const movementBase=marker?.latest===revision && Number.isSafeInteger(marker.base) ? marker.base : revision;
  return {checks:results.slice(queries.length),movementBase,
    disjoint:movement && input.revision>=movementBase && (marker.touched??0)<=input.revision,
    revision:rev.rows[0].value,locations:locations.rows,products:products.rows.map(p=>({...p,active:Boolean(p.active)})),
    productStocks:stock?.rows||[],transactions:existing?.rows||[],purchaseRecords:existing?.rows||[]};
}

module.exports={prices,revisionQuery,revision,indexes,upgradeExisting,stocks,history,purchases,context};
