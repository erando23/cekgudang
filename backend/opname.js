const {randomUUID}=require("node:crypto");
const staffSQL="SELECT id,name FROM users WHERE active=1 AND role='STAFF' ORDER BY name";
const locationsSQL="SELECT id,name FROM locations WHERE type='STORAGE' ORDER BY name";
const assigned=(s,user)=>s.staff.some(p=>p.id===user.id);

function check(valid,message="Akses ditolak.",status=403) {
  if (!valid) throw Object.assign(Error(message),{status});
}
function clean(value,max=300) {
  check(typeof value==="string" && value.trim().length<=max,"Teks tidak valid atau terlalu panjang.");
  return value.trim();
}
function select(rows,ids) {
  check(Array.isArray(ids),"Pilihan tidak valid.");
  const selected=rows.filter(r=>ids.includes(r.id));
  check(selected.length===ids.length,"Periksa kembali pilihan lokasi, petugas, atau barang.");
  return selected;
}

async function read(db,{user,session},excel) {
  const admin=user.role==="ADMIN";
  const [result,staff,locations]=await db.batch([
    excel?{sql:"SELECT data FROM opname_sessions WHERE id=?",args:[excel]}:
      "SELECT data FROM opname_sessions ORDER BY rowid DESC",
    ...(admin?[staffSQL,locationsSQL]:[])
  ],"read");
  const all=result.rows.map(row=>JSON.parse(row.data));
  const blind=new Set(all.filter(s=>assigned(s,user) && ["active","review","recount"].includes(s.status))
    .flatMap(s=>s.locations.map(l=>l.id)));
  const sessions=all.filter(s=>{
    if (user.role!=="STAFF") return true;
    if (!assigned(s,user) || s.status==="draft") return false;
    if (["done","cancelled"].includes(s.status) && s.locations.some(l=>blind.has(l.id))) return false;
    const key="staff-"+user.id;
    s.checklists={[key]:s.checklists?.[key]||{}};
    if (s.status!=="done") for (const item of s.items) {
      delete item.stock;
      delete item.previous;
    }
    return true;
  });
  if (excel) {
    check(user.role!=="STAFF" && sessions[0]?.status==="done","Laporan belum tersedia.");
    return report(sessions[0]);
  }
  return {sessions,staff:staff?.rows||[],locations:locations?.rows||[],
    viewer:{userId:user.id,loggedInAt:session.loggedInAt}};
}

async function progress(db,{user,session},id) {
  // Fetch only checklist metadata. Never send inventory or count versions to the poller.
  const result=await db.execute({sql:`SELECT json_extract(data,'$.status') status,
    json_extract(data,'$.roundVersion') round, json_extract(data,'$.checklists') lists
    FROM opname_sessions s WHERE s.id=? AND (? != 'STAFF' OR (
      json_extract(data,'$.status') != 'draft'
      AND EXISTS (SELECT 1 FROM json_each(s.data,'$.staff') p WHERE json_extract(p.value,'$.id')=?)
      AND (json_extract(data,'$.status') NOT IN ('done','cancelled') OR NOT EXISTS (
        SELECT 1 FROM opname_locks l JOIN opname_sessions a ON a.id=l.session_id
        JOIN json_each(a.data,'$.staff') p JOIN json_each(s.data,'$.locations') loc
        WHERE json_extract(p.value,'$.id')=? AND json_extract(loc.value,'$.id')=l.location_id
      ))
    ))`,args:[id,user.role,user.id,user.id]});
  const row=result.rows[0];
  check(row);
  const lists=JSON.parse(row.lists||"{}"),key="staff-"+user.id;
  return {viewer:{userId:user.id,loggedInAt:session.loggedInAt},status:row.status,round:row.round,
    checklists:user.role==="STAFF"?{[key]:lists[key]||{}}:lists};
}

async function snapshot(tx,s) {
  const ids=JSON.stringify(s.locations.map(l=>l.id));
  const [locks,products,staff]=await tx.batch([
    {sql:"SELECT 1 FROM opname_locks WHERE location_id IN (SELECT value FROM json_each(?))",args:[ids]},
    {sql:`SELECT p.id,p.name,p.unit,p.location_id locationId,q.quantity stock
      FROM products p LEFT JOIN product_stocks q ON q.product_id=p.id AND q.location_id=p.location_id
      WHERE p.active=1 AND p.location_id IN (SELECT value FROM json_each(?))
      ORDER BY p.location_id,p.name`,args:[ids]},staffSQL
  ]);
  check(!locks.rows.length,"Gudang sedang dikunci sesi lain.",409);
  s.staff=select(staff.rows,s.staff.map(p=>p.id));
  check(products.rows.length && products.rows.every(p=>Number.isSafeInteger(p.stock)),"Periksa ketersediaan barang dan stok di gudang.");
  s.items=products.rows.map(p=>({...p,physical:null,note:"",reason:"",by:"",recount:false}));
  await tx.execute({sql:"INSERT INTO opname_locks SELECT value,? FROM json_each(?)",args:[s.id,ids]});
}

async function approve(tx,s,reasons,user,productChanges) {
  const rows=await tx.execute({sql:`SELECT p.id,p.unit,p.location_id locationId,q.quantity
    FROM products p JOIN product_stocks q ON q.product_id=p.id AND p.location_id=q.location_id
    JOIN opname_locks l ON l.location_id=p.location_id WHERE p.active=1 AND l.session_id=?`,args:[s.id]});
  const current=new Map(rows.rows.map(p=>[p.id,p]));
  const statements=[];
  for (const item of s.items) {
    const p=current.get(item.id);
    check(current.size===s.items.length && p?.quantity===item.stock && p.unit===item.unit &&
      p.locationId===item.locationId,"Stok berubah. Batalkan dan ulangi opname.",409);
    if (item.stock===item.physical) continue;
    item.reason=clean(reasons?.[item.id]??"");
    check(item.reason,"Alasan wajib untuk setiap selisih.");
    item.transactionId="ADJ-"+s.id+"-"+randomUUID();
    const changes=productChanges({products:[{...p,active:true}],productStocks:[p]},
      {operation:"product-adjust",product:{id:p.id,quantity:item.physical},reason:item.reason},user,item.transactionId);
    statements.push(...changes);
  }
  for (let i=0;i<statements.length;i+=100) await tx.batch(statements.slice(i,i+100));
}

async function write(db,{user,session},input,productChanges) {
  const admin=user.role==="ADMIN";
  check(input?.userId===user.id && (admin || user.role==="STAFF"));
  const {action,id,version}=input;
  const tx=await db.transaction("write");
  try {
    const actor=await tx.execute({sql:"SELECT role FROM users WHERE id=? AND active=1 AND session_version=?",args:[user.id,session.version]});
    check(actor.rows[0]?.role===user.role,"Sesi tidak valid.",401);
    const now=new Date().toISOString();
    if (action==="create") {
      check(admin);
      const [locations,staff]=await tx.batch([locationsSQL,staffSQL]);
      const s={id:"SO-"+now.slice(0,10).replaceAll("-","")+"-"+randomUUID().slice(0,8),
        name:clean(input.name,120),note:clean(input.note??""),status:"draft",version:1,
        createdBy:user.name,createdAt:now,items:[],locations:select(locations.rows,input.locationIds),
        staff:select(staff.rows,input.staffIds??[])};
      check(s.name && s.locations.length,"Isi nama dan pilih gudang.");
      await tx.execute({sql:"INSERT INTO opname_sessions VALUES (?,?)",args:[s.id,JSON.stringify(s)]});
      await tx.commit();
      return {ok:true,id:s.id,version:s.version};
    }
    check(typeof id==="string");
    const row=await tx.execute({sql:"SELECT data FROM opname_sessions WHERE id=?",args:[id]});
    check(row.rows.length,"Sesi tidak ditemukan.");
    const s=JSON.parse(row.rows[0].data);
    // Checklist edits share the transaction lock but never advance count versions.
    if (action==="checklist") {
      const {index,checked,revision}=input;
      check(Number.isInteger(index) && index>=0 && index<9 && typeof checked==="boolean");
      check(s.status!=="cancelled" && input.status===s.status && input.round===s.roundVersion,
        "Tahap sesi berubah. Tekan Perbarui.",409);
      if (admin) {
        check(index<2 || (index===2 && s.startedAt) || (index<6 && s.status==="review") || s.status==="done");
      } else {
        check(assigned(s,user) && s.status!=="draft");
        check(index!==7 || ["review","done"].includes(s.status));
      }
      const key=admin?"admin":"staff-"+user.id;
      const list=((s.checklists??={})[key]??={});
      check((list[index]?.revision??0)===revision,"Checklist berubah. Tekan Perbarui.",409);
      list[index]={checked,revision:revision+1,by:user.name,at:now};
      await tx.execute({sql:"UPDATE opname_sessions SET data=? WHERE id=?",args:[JSON.stringify(s),id]});
      await tx.commit();
      return {entry:list[index]};
    }
    check(admin || (assigned(s,user) && ["save","submit"].includes(action)));
    const counting=["active","recount"].includes(s.status);
    const saving=action==="save" && counting;
    const conflict="Sesi berubah. Tekan Perbarui sebelum melanjutkan.";
    check(s.version===version || (saving && Number.isSafeInteger(version) &&
      version>=(s.roundVersion??s.version) && version<s.version),conflict,409);
    const release=action==="approve" || (action==="cancel" && s.status!=="draft");
    if (action==="start" && s.status==="draft") {
      await snapshot(tx,s);
      s.status="active";
      s.roundVersion=s.version+1;
      s.startedAt=now;
    } else if (saving) {
      check(Array.isArray(input.items) && input.items.length,"Tidak ada perubahan.");
      const edits=new Map(input.items.map(i=>[i?.id,i]));
      const selected=select(s.items,[...edits.keys()]);
      check(selected.length===input.items.length,"Barang ganda.");
      for (const item of selected) {
        check(s.status==="active" || item.recount,"Barang ini tidak perlu dihitung ulang.");
        const {physical,note,baseVersion=version}=edits.get(item.id);
        check(Number.isSafeInteger(baseVersion) && baseVersion<=version &&
          baseVersion>=Math.max(s.roundVersion??s.version,item.changedAtVersion??0),
          "Hasil "+item.name+" sudah berubah. Catat masukan Anda dan tekan Perbarui.",409);
        check(physical===null || (Number.isSafeInteger(physical) && physical>=0),"Isi jumlah bulat minimal nol.");
        Object.assign(item,{physical,note:clean(note??""),by:user.name,countedAt:now,changedAtVersion:s.version+1});
      }
    } else if (action==="submit" && counting) {
      check(s.items.every(i=>i.physical!==null),"Hitung seluruh barang terlebih dahulu.");
      s.status="review";
      s.submittedBy=user.name;
      s.submittedAt=now;
    } else if (action==="recount" && s.status==="review") {
      const selected=new Set(select(s.items,input.ids));
      check(selected.size,"Pilih barang yang perlu dihitung ulang.");
      for (const item of s.items) {
        item.recount=selected.has(item);
        if (item.recount) {
          (item.previous??=[]).push({physical:item.physical,note:item.note,by:item.by,countedAt:item.countedAt});
          Object.assign(item,{physical:null,note:"",by:"",countedAt:null});
        }
      }
      // A new round requires fresh confirmation of the review and counting tasks.
      for(const list of Object.values(s.checklists||{}))
        for(let i=3;i<9;i++) delete list[i];
      s.status="recount";
      s.roundVersion=s.version+1;
    } else if (action==="approve" && s.status==="review") {
      await approve(tx,s,input.reasons,user,productChanges);
      s.status="done";
      s.approvedBy=user.name;
      s.finishedAt=now;
    } else if (action==="cancel" && !["done","cancelled"].includes(s.status)) {
      s.status="cancelled";
      s.cancelledBy=user.name;
      s.finishedAt=now;
    } else check(false,"Tindakan tidak tersedia untuk status sesi ini.");
    if (release) await tx.execute({sql:"DELETE FROM opname_locks WHERE session_id=?",args:[id]});
    if (release || action==="start") {
      const domains=action==="approve"?["stock","transaction"]:["stock"];
      // Keep unrelated movements valid across lock changes. Mark all counted products
      // so a cart from before the count cannot be replayed after the unlock.
      await tx.batch([`INSERT OR REPLACE INTO app_meta(key,value)
        SELECT 'movement:base',value FROM app_meta WHERE key='state_revision'
        AND value IS NOT (SELECT value FROM app_meta WHERE key='movement:latest')`,
        "UPDATE app_meta SET value=value+1 WHERE key='state_revision'",
        {sql:`INSERT OR REPLACE INTO app_meta(key,value)
          SELECT 'movement:'||j.value,m.value FROM app_meta m,json_each(?) j WHERE m.key='state_revision'`,
          args:[JSON.stringify(["latest",...s.items.map(i=>i.id)])]},
        ...domains.map(domain=>({sql:"INSERT OR REPLACE INTO sync_versions SELECT ?,value FROM app_meta WHERE key='state_revision'",args:[domain]}))]);
    }
    s.version++;
    await tx.execute({sql:"UPDATE opname_sessions SET data=? WHERE id=?",args:[JSON.stringify(s),id]});
    await tx.commit();
    return {ok:true,id,version:s.version};
  } finally { tx.close(); }
}

async function report(s) {
  const book=new (require("exceljs").Workbook)();
  const summary=book.addWorksheet("Ringkasan");
  const same=s.items.filter(i=>i.physical===i.stock).length;
  const less=s.items.filter(i=>i.physical<i.stock).length;
  summary.addRows([["Stok opname",s.id],["Nama",s.name],["Gudang",s.locations.map(l=>l.name).join(", ")],
    ["Dibuat oleh",s.createdBy],["Petugas",s.staff.map(p=>p.name).join(", ")],["Mulai",s.startedAt],
    ["Selesai",s.finishedAt],["Disetujui oleh",s.approvedBy],["Catatan",s.note],["Jenis barang",s.items.length],
    ["Sesuai",same],["Kurang",less],["Lebih",s.items.length-same-less],["Akurasi",same/s.items.length]]);
  summary.getCell("B14").numFmt="0.00%";
  summary.getColumn(1).width=24;
  summary.getColumn(2).width=60;
  const sheet=book.addWorksheet("Hasil",{views:[{state:"frozen",ySplit:1}]});
  sheet.addRow(["Gudang","Barang","Satuan","Sistem","Fisik","Selisih","Status","Catatan","Alasan","Petugas","Waktu hitung","Transaksi"]);
  const names=new Map(s.locations.map(l=>[l.id,l.name]));
  for (const i of s.items) {
    const delta=i.physical-i.stock;
    sheet.addRow([names.get(i.locationId),i.name,i.unit,i.stock,i.physical,delta,
      delta===0?"Sesuai":delta<0?"Kurang":"Lebih",i.note,i.reason,i.by,i.countedAt,i.transactionId]);
  }
  sheet.autoFilter="A1:L1";
  [22,34,12,12,12,12,14,32,32,22,28,44].forEach((width,i)=>sheet.getColumn(i+1).width=width);
  for (const ws of book.worksheets) {
    ws.getRow(1).font={bold:true,color:{argb:"FFFFFFFF"}};
    ws.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF16564A"}};
    ws.columns.forEach(c=>c.alignment={vertical:"top",wrapText:true});
  }
  return book.xlsx.writeBuffer();
}
module.exports={read,write,progress};
