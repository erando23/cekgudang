const opnameLabels={
  draft:"Draft",active:"Berlangsung",review:"Menunggu pemeriksaan",
  recount:"Hitung ulang",done:"Selesai",cancelled:"Dibatalkan"
};

function opnameCreate({locations,staff}) {
  const choices=(rows,name)=>rows.map(r=>`<label><input type="checkbox" name="${name}" value="${r.id}"> ${escapeAttribute(r.name)}</label>`).join("");
  return `<form id="opname-create">
    <label>Nama kegiatan<input name="name" required maxlength="120" placeholder="Opname akhir bulan"></label>
    <fieldset><legend>Gudang</legend>
      <label><input type="checkbox" data-all> Pilih semua</label>${choices(locations,"locationIds")}
    </fieldset>
    <fieldset><legend>Petugas</legend><small>Admin juga dapat menghitung. Kosongkan jika hanya Admin.</small>
      ${choices(staff,"staffIds")}
    </fieldset>
    <label>Catatan<input name="note" maxlength="300"></label>
    <p>Semua barang aktif, termasuk stok nol, akan masuk saat opname dimulai. Staff menghitung tanpa melihat stok sistem.</p>
    <button class="btn">Simpan sesi</button>
  </form>`;
}

function opnameSummary(s) {
  const equal=s.items.filter(i=>i.stock===i.physical).length;
  const less=s.items.filter(i=>i.physical<i.stock).length;
  return `${s.items.length} barang · ${equal} sesuai · ${less} kurang · ${s.items.length-equal-less} lebih · Akurasi ${(100*equal/s.items.length).toLocaleString("id-ID",{maximumFractionDigits:2})}%`;
}

const opnameTasks=[
  [
    [
      "Sebelum mulai",
      "Semua transaksi sebelumnya sudah dicatat.",
      "Gudang, petugas dan pembagian area sudah dikonfirmasi.",
      "Pergerakan fisik barang dihentikan dan sesi sudah dimulai."
    ],
    [
      "Saat memeriksa",
      "Semua barang sudah dihitung dan konflik diselesaikan.",
      "Hasil nol dan selisih besar sudah diperiksa ulang bila perlu.",
      "Alasan setiap selisih sudah lengkap dan terverifikasi."
    ],
    [
      "Setelah persetujuan",
      "Status Selesai dan saldo akhir sudah diperiksa.",
      "Gudang sudah terbuka dan petugas sudah diberi tahu.",
      "Laporan Excel sudah diunduh dan diarsipkan."
    ]
  ],
  [
    [
      "Sebelum menghitung",
      "Saya masuk dengan akun sendiri dan membuka sesi yang benar.",
      "Saya memahami area tugas dan pembagian rak.",
      "Saya sudah memeriksa satuan dan lokasi barang."
    ],
    [
      "Saat menghitung",
      "Saya menghitung jumlah fisik setiap barang di area saya.",
      "Angka nol hanya diisi untuk barang yang sudah diperiksa dan kosong.",
      "Catatan dan hasil hitung sudah tersimpan."
    ],
    [
      "Sebelum meninggalkan sesi",
      "Saya sudah memeriksa hasil bersama petugas lain dan menangani konflik.",
      "Petugas yang disepakati sudah menyerahkan hasil lengkap.",
      "Saya sudah menyelesaikan permintaan hitung ulang jika ada."
    ]
  ]
];

function opnameChecklist(s,key,title) {
  const admin=key==="admin",list=s.checklists?.[key]||{};
  const own=admin?isAdmin():userRole()==="STAFF" && key==="staff-"+session.userId;
  const count=Object.values(list).filter(entry=>entry.checked).length;
  return `<details class="op-checks" data-list="${key}">
    <summary>${escapeAttribute(title)} · <span>${count}/9</span></summary>
    ${opnameTasks[admin?0:1].map(([heading,...tasks],group)=>`
      <strong>${heading}</strong>
      ${tasks.map((task,n)=>{
        const index=group*3+n,entry=list[index];
        const available=admin ? index<2 || (index===2 && s.startedAt) || (index<6 && s.status==="review") || s.status==="done"
          : index!==7 || ["review","done"].includes(s.status);
        return `<label><input type="checkbox" data-task-index="${index}" ${entry?.checked?"checked":""}
          ${own && available && s.status!=="cancelled"?"":"disabled"}>
          <span>${task}<small>${entry?.checked?escapeAttribute(entry.by)+" · "+formatDate(entry.at)+" WIB":""}</small></span></label>`;
      }).join("")}`).join("")}
  </details>`;
}

function opnameDetail(s) {
  const esc=escapeAttribute,admin=isAdmin(),staff=userRole()==="STAFF";
  const counting=["active","recount"].includes(s.status);
  const edit=counting && userRole()!=="AKUNTAN";
  const review=s.status==="review" && admin;
  const report=s.status==="done" || review;
  const names=new Map(s.locations.map(l=>[l.id,l.name]));
  const rows=s.items.map(i=>{
    const change=i.physical-i.stock;
    const status=report?(change<0?"Kurang":change>0?"Lebih":"Sesuai"):"";
    const editable=edit && (s.status==="active" || i.recount);
    return `<article data-item="${i.id}" data-version="${s.version}" data-status="${status}" data-location="${i.locationId}">
      <div><strong>${esc(i.name)}</strong><small>${esc(names.get(i.locationId))} · ${esc(i.unit)}${i.by?" · "+esc(i.by):""}</small></div>
      ${editable?`<label>Jumlah fisik<input name="physical" type="number" inputmode="numeric" min="0" step="1" value="${i.physical??""}"></label>
        <label>Catatan<input name="note" maxlength="300" value="${esc(i.note)}"></label>`:
        `<div>Fisik <b>${i.physical??"—"}</b><small>${esc(i.note)}</small></div>`}
      ${report?`<div>Sistem <b>${i.stock}</b><small class="${change?"text-danger":"text-success"}">${status} ${change>0?"+":""}${change}</small></div>`:""}
      ${review?`<div>${change?`<label>Alasan selisih<input name="reason" maxlength="300" value="${esc(i.reason||i.note)}"></label>`:""}
        <label><input type="checkbox" name="recount"> Hitung ulang</label></div>`:report?esc(i.reason):""}
    </article>`;
  }).join("");
  return `<section>
    <span class="badge">${opnameLabels[s.status]}</span>
    <h3>${esc(s.name)}</h3>
    <small>${esc(s.id)} · ${esc(s.createdBy)} · ${formatDate(s.createdAt)} WIB</small>
    <p>Gudang: ${esc(s.locations.map(l=>l.name).join(", "))}<br>Petugas: ${esc(s.staff.map(u=>u.name).join(", ")||"Admin")}</p>
    ${s.note?`<p>${esc(s.note)}</p>`:""}
    ${s.startedAt?`<small>Mulai ${formatDate(s.startedAt)} WIB</small>`:""}
    ${s.finishedAt?`<small>${opnameLabels[s.status]} ${formatDate(s.finishedAt)} WIB · ${esc(s.approvedBy||s.cancelledBy)}</small>`:""}
    ${counting||s.status==="review"?"<p>Stok di gudang ini terkunci hingga sesi selesai atau dibatalkan.</p>":""}
    ${report?`<strong>${opnameSummary(s)}</strong>`:""}
    ${s.status==="done"&&!staff?`<a class="btn secondary" download href="${API_BASE}/opname?excel=${encodeURIComponent(s.id)}">Unduh Excel</a>`:""}
    <small>Centang sesuai tahap sesi. Progres checklist diperbarui otomatis. Saat hitung ulang, dua bagian terakhir perlu diperiksa kembali.</small>
    <small data-sync-checks role="note" hidden></small>
    ${staff?"":opnameChecklist(s,"admin","Checklist Admin")}
    ${s.staff.filter(p=>!staff || p.id===session.userId).map(p=>opnameChecklist(s,"staff-"+p.id,"Checklist Staff · "+p.name)).join("")}
    ${edit?`<p>Isi 0 jika kosong. Kosongkan kolom untuk barang yang belum dihitung. Perubahan tersimpan otomatis.</p>`:""}
    ${rows?`<div class="op-tools">
      <input type="search" aria-label="Cari barang" placeholder="Cari barang atau ID">
      <select aria-label="Gudang"><option value="">Semua gudang</option>${optionHtml(s.locations)}</select>
      <select aria-label="Hasil"><option value="">Semua barang</option>
        ${(report?["Kurang","Lebih","Sesuai"]:edit?["Belum dihitung","Dapat diisi"]:[]).map(v=>`<option>${v}</option>`).join("")}
      </select>
      <small data-progress></small>
    </div>${rows}<p data-none hidden>Tidak ada barang yang cocok.</p>`:""}
    <footer>
      ${admin&&s.status==="draft"?'<button class="btn" data-op="start">Mulai opname</button>':""}
      ${edit?'<button class="btn secondary" data-op="save">Simpan draft</button><button class="btn" data-op="submit">Serahkan hasil</button>':""}
      ${review?'<button class="btn secondary" data-op="recount">Hitung ulang</button><button class="btn" data-op="approve">Setujui &amp; perbarui stok</button>':""}
      ${admin&&!["done","cancelled"].includes(s.status)?'<button class="btn ghost" data-op="cancel">Batalkan sesi</button>':""}
    </footer>
  </section>`;
}

function openMassOpname() {
  const dialog=document.createElement("dialog");
  dialog.id="mass-opname";
  dialog.setAttribute("aria-labelledby","mass-title");
  dialog.innerHTML=`<header><h2 id="mass-title">Stok Opname</h2>
    <button class="btn secondary" data-op="list">Daftar sesi</button>
    <button class="btn secondary" data-op="refresh">Perbarui</button>
    <button class="icon-btn" aria-label="Tutup" data-op="close">×</button>
    <small role="status"></small></header><div data-body></div>`;
  app.append(dialog);
  const body=dialog.querySelector("[data-body]"),notice=dialog.querySelector("[role=status]");
  const owner=session.userId,generation=stateGeneration;
  const live=()=>dialog.open && dialog.isConnected && generation===stateGeneration;
  const dirty=new Set();
  let current,timer,writing,busy=false,edited=false;
  const message=(text,error=false)=>{
    notice.textContent=text;
    notice.classList.toggle("text-danger",error);
  };
  const reportError=e=>{
    if(!live()) return;
    if(e.status===401) return expireSession();
    message(e instanceof TypeError || e.name==="TimeoutError"?"Koneksi terganggu. Periksa data dan coba lagi.":e.message,true);
  };
  async function post(action,fields={}) {
    const response=await networkFetch(API_BASE+"/opname",{
      method:"POST",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(15000),
      body:JSON.stringify({action,userId:owner,id:current?.id,version:current?.version,...fields})
    });
    const data=await response.json();
    if(!response.ok) throw Object.assign(Error(data.error||"Gagal menyimpan."),{status:response.status});
    return data;
  }
  function progress() {
    const label=body.querySelector("[data-progress]");
    if(!label) return;
    const left=[...body.querySelectorAll("[name=physical]")].filter(el=>!el.value).length;
    label.textContent=body.querySelector("[name=physical]")?`${current.items.length-left} dari ${current.items.length} dihitung`:"";
  }
  function filter() {
    const query=body.querySelector("[type=search]").value.trim().toLowerCase();
    const [warehouse,status]=body.querySelectorAll("select");
    let count=0;
    for(const row of body.querySelectorAll("article")){
      const field=row.querySelector("[name=physical]");
      row.hidden=Boolean((warehouse.value && warehouse.value!==row.dataset.location) ||
        !(row.querySelector("strong").textContent+" "+row.dataset.item).toLowerCase().includes(query) ||
        (status.value==="Belum dihitung"?(!field||field.value):status.value==="Dapat diisi"?!field:status.value&&status.value!==row.dataset.status));
      if(!row.hidden) count++;
    }
    body.querySelector("[data-none]").hidden=count>0;
  }
  let polling=false;
  async function syncChecks() {
    if(!live()) return clearInterval(poll);
    if(document.hidden || busy || polling || !current || (current.status==="cancelled" && isAdmin())) return;
    const target=current,hint=body.querySelector("[data-sync-checks]");
    if(!hint) return;
    polling=true;
    try {
      const data=await getData("opname?progress="+encodeURIComponent(target.id));
      if(!live() || busy || current!==target) return;
      if(data.viewer.userId!==owner) return expireSession();
      const changed=data.status!==target.status || data.round!==(target.roundVersion??null);
      hint.hidden=!changed;
      hint.textContent=changed?"Tahap sesi berubah. Amankan masukan Anda sebelum menekan Perbarui.":"";
      // Patch only changed ticks. Keep focus, dirty rows and count conflict markers intact.
      for(const panel of body.querySelectorAll("[data-list]")){
        const key=panel.dataset.list;
        const local=((target.checklists??={})[key]??={});
        const remote=data.checklists[key]||{};
        for(const box of panel.querySelectorAll("[data-task-index]")){
          const i=box.dataset.taskIndex,entry=remote[i];
          if(changed) box.disabled=true;
          if(!changed && (entry?.revision??0)<=(local[i]?.revision??0)) continue;
          if(entry) local[i]=entry;
          else delete local[i];
          box.checked=!!entry?.checked;
          box.nextElementSibling.querySelector("small").textContent=box.checked?entry.by+" · "+formatDate(entry.at)+" WIB":"";
        }
        const count=Object.values(local).filter(e=>e.checked).length+"/9";
        const label=panel.querySelector("summary span");
        if(label.textContent!==count) label.textContent=count;
      }
    } catch(e) {
      if(!live() || current!==target) return;
      if(e.status===401) return expireSession();
      if(e.status===403 && ["done","cancelled"].includes(target.status)){
        body.innerHTML="<p>Laporan sementara tidak tersedia selama opname gudang berlangsung.</p>";
        current=null;
        return;
      }
      hint.hidden=false;
      hint.textContent="Progres checklist belum tersinkron. Mencoba kembali…";
    } finally {polling=false}
  }
  const poll=setInterval(syncChecks,3000);
  dialog.addEventListener("close",()=>clearInterval(poll),{once:true});
  function hideLockedReport() {
    if(!current || !["done","cancelled"].includes(current.status) ||
        !current.locations.some(l=>state.blindLocationIds?.includes(l.id))) return;
    body.innerHTML="<p>Laporan sementara tidak tersedia selama opname gudang berlangsung.</p>";
    current=null;
  }
  dialog.addEventListener("warehouse-lock",hideLockedReport);
  async function load(id) {
    message("Memuat…");
    const data=await getData("opname");
    if(!live()) return;
    if(data.viewer.userId!==owner) return expireSession();
    current=data.sessions.find(s=>s.id===id);
    dirty.clear();
    edited=false;
    body.innerHTML=current?opnameDetail(current):`
      ${isAdmin()?'<button class="btn" data-op="create">Buat opname</button>':""}
      ${data.sessions.map(s=>`<button class="op-session" data-session="${escapeAttribute(s.id)}">
        <span class="badge">${opnameLabels[s.status]}</span> <strong>${escapeAttribute(s.name)}</strong>
        <small>${escapeAttribute(s.id)} · ${formatShortDate(s.createdAt)} · ${escapeAttribute(s.locations.map(l=>l.name).join(", "))}</small>
      </button>`).join("")||"<p>Belum ada sesi opname.</p>"}`;
    hideLockedReport();
    const create=body.querySelector("[data-op=create]");
    if(create) create.onclick=()=>{body.innerHTML=opnameCreate(data);};
    progress();
    dialog.scrollTop=0;
    message("");
  }
  async function flush() {
    clearTimeout(timer);
    if(writing) return writing;
    writing=(async()=>{
      while(dirty.size && live()){
        const rows=[...dirty];
        const items=rows.map(row=>{
          const input=row.querySelector("[name=physical]");
          if(!input.validity.valid || (input.value && !Number.isSafeInteger(input.valueAsNumber)))
            throw Error("Jumlah fisik harus berupa bilangan bulat mulai dari 0.");
          return {id:Number(row.dataset.item),baseVersion:Number(row.dataset.version),
            physical:input.value===""?null:input.valueAsNumber,note:row.querySelector("[name=note]").value};
        });
        dirty.clear();
        message("Menyimpan…");
        try {
          const result=await post("save",{items});
          if(result.version!==current.version+1) current.needsReview=true;
          for(const row of rows) row.dataset.version=result.version;
          current.version=result.version;
          message(current.needsReview?"Draft tersimpan. Tekan Perbarui untuk melihat hasil petugas lain.":"Draft tersimpan.");
        } catch(e) {
          for(const row of rows) dirty.add(row);
          throw e;
        }
      }
    })();
    try {await writing} finally {writing=null}
  }
  async function run(task) {
    if(busy || !live()) return;
    busy=true;
    body.inert=true;
    try {await task()} catch(e){reportError(e)} finally {busy=false;body.inert=false}
  }
  function discard() {
    if((edited||dirty.size) && !window.confirm("Buang perubahan yang belum tersimpan?")) return false;
    clearTimeout(timer);
    return true;
  }
  function close() {
    if(busy||writing||!discard()) return;
    dialog.close();
    dialog.remove();
    syncStock();
  }
  dialog.oncancel=e=>{e.preventDefault();close()};
  dialog.oninput=e=>{
    const input=e.target;
    if(input.hasAttribute("data-task-index")){
      const panel=input.closest("[data-list]"),key=panel.dataset.list;
      const index=Number(input.dataset.taskIndex),checked=input.checked;
      const list=((current.checklists??={})[key]??={});
      run(async()=>{
        try {
          await flush();
          const {entry}=await post("checklist",{index,checked,revision:list[index]?.revision??0,
            status:current.status,round:current.roundVersion});
          list[index]=entry;
          input.nextElementSibling.querySelector("small").textContent=checked?entry.by+" · "+formatDate(entry.at)+" WIB":"";
          panel.querySelector("summary span").textContent=Object.values(list).filter(e=>e.checked).length+"/9";
          message("Checklist tersimpan.");
        } catch(e) {
          input.checked=!checked;
          throw e;
        }
      });
      return;
    }
    if(input.closest(".op-tools")) return filter();
    if(input.hasAttribute("data-all")) for(const box of body.querySelectorAll("[name=locationIds]")) box.checked=input.checked;
    if(input.name==="locationIds") body.querySelector("[data-all]").checked=!body.querySelector("[name=locationIds]:not(:checked)");
    if(!["physical","note"].includes(input.name)||!input.closest("article")) {edited=true;return}
    dirty.add(input.closest("article"));
    progress();
    message("Belum tersimpan");
    clearTimeout(timer);
    timer=setTimeout(()=>flush().catch(reportError),550);
  };
  dialog.onsubmit=e=>{
    e.preventDefault();
    const fields=new FormData(e.target);
    run(async()=>{
      const data=await post("create",{name:fields.get("name"),note:fields.get("note"),
        locationIds:fields.getAll("locationIds").map(Number),staffIds:fields.getAll("staffIds").map(Number)});
      if(live()) await load(data.id);
    });
  };
  dialog.onclick=e=>{
    const button=e.target.closest("button");
    if(!button || busy) return;
    const {op,session:id}=button.dataset;
    if(op==="close") return close();
    if(!op&&!id || op==="create") return;
    run(async()=>{
      if(writing) await writing;
      if(!live()) return;
      if(id || op==="list" || op==="refresh"){
        if(discard()) await load(id || (op==="refresh"?current?.id:null));
        return;
      }
      if(op==="save"||op==="submit") await flush();
      if(op==="submit" && current.needsReview){
        await load(current.id);
        return message("Hasil petugas lain sudah dimuat. Periksa kembali sebelum menyerahkan.");
      }
      if(op==="save") return message("Draft tersimpan.");
      const fields={};
      if(op==="recount"){
        fields.ids=[...body.querySelectorAll("[name=recount]:checked")].map(el=>Number(el.closest("article").dataset.item));
        if(!fields.ids.length) throw Error("Pilih barang untuk dihitung ulang.");
      }
      if(op==="approve"){
        if(body.querySelector("[name=recount]:checked")) throw Error("Kirim permintaan hitung ulang atau hapus pilihan terlebih dahulu.");
        fields.reasons=Object.fromEntries([...body.querySelectorAll("[name=reason]")].map(el=>[el.closest("article").dataset.item,el.value.trim()]));
        if(Object.values(fields.reasons).some(reason=>!reason)) throw Error("Lengkapi alasan setiap selisih.");
      }
      const prompts={
        start:"Mulai pemeriksaan dan kunci stok gudang yang dipilih?",
        submit:"Serahkan hasil untuk diperiksa? Hasil tidak dapat diedit setelah dikirim.",
        recount:"Minta hitung ulang untuk barang yang dipilih?",
        cancel:"Batalkan sesi dan lepas kunci gudang tanpa mengubah stok?",
        approve:op==="approve"?opnameSummary(current)+"\nSetujui dan perbarui stok? Hasil akan dikunci.":""
      };
      if(!window.confirm(prompts[op])) return;
      clearTimeout(timer);
      await post(op,fields);
      if(live()) await load(current.id);
    });
  };
  dialog.showModal();
  trackDialog(dialog,close);
  run(()=>load());
}
