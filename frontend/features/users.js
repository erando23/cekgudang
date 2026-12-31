function bindUsers(root) {
  const esc = escapeAttribute;
  const actions = {
    create: "Tambah pengguna", edit: "Edit akun", password: "Reset password",
    activate: "Aktifkan", deactivate: "Nonaktifkan", revoke: "Logout semua sesi", login: "Login berhasil",
  };
  const tabs = { accounts: "Akun", login: "Riwayat login", audit: "Audit" };
  let users = [];
  let busy = false;
  let tab = "accounts";
  let cursor;
  const previous = [];
  root.innerHTML = `<h1 class="account-title">${pageSymbol("users")}Pengguna</h1><div class="account-tools">${Object.entries(tabs).map(([key,label]) =>
    `<button class="btn small" data-tab="${key}">${label}</button>`).join("")}</div>
    <p role="alert"></p><div data-list></div>
    <dialog aria-labelledby="account-title"><form></form></dialog>`;
  const list = root.querySelector("[data-list]");
  const alert = root.querySelector("[role=alert]");
  const modal = root.querySelector("dialog");
  const form = root.querySelector("form");

  async function request(path = "", method = "GET", data) {
    const response = await fetch(API_BASE + "/users" + path, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (response.status === 401 || result.signedOut) {
      saveSession(null);
      location.reload();
      return;
    }
    if (!response.ok) throw new Error(result.error || "Permintaan gagal.");
    return result;
  }

  function renderUsers() {
    const active = users.filter(u => u.active).length;
    list.innerHTML = `<div class="account-tools"><strong>${active} aktif · ${users.length-active} nonaktif</strong>
      <button class="btn" data-action="create">+ Tambah pengguna</button></div>
      ${users.map(u => `<article data-id="${u.id}">
        <div class="account-identity"><span aria-hidden="true">${esc(Array.from(u.name.trim())[0] || "?")}</span><strong>${esc(u.name)}</strong> ${u.id === session.userId ? "(Anda)" : ""}
          <div class="muted">@${esc(u.username)} · ${roleLabel(u.role)}</div></div>
        <b class="${u.active ? "enabled" : "disabled"}">${u.active ? "Aktif" : "Nonaktif"}</b>
        <button type="button" class="more-button" popovertarget="person-${u.id}" aria-label="Kelola akun ${esc(u.name)}">•••</button>
        <div popover id="person-${u.id}" class="action-sheet"><strong>${esc(u.name)}</strong>
          ${["edit","password",...(u.active ? ["revoke","deactivate"] : ["activate"])].map(action =>
          `<button class="btn small ${action === "deactivate" ? "danger" : "secondary"}" data-action="${action}" aria-label="${actions[action]}" title="${actions[action]}">${({edit:"Edit akun",password:"Reset sandi",revoke:"Akhiri semua sesi"})[action] || actions[action]}</button>`).join("")}</div>
      </article>`).join("")}`;
  }

  function renderEvents({ events, more }) {
    list.innerHTML = events.map(e => {
      const {before, after, username, actorUsername} = JSON.parse(e.details);
      const changes = before && after ? ["name","username","role"].filter(k => before[k] !== after[k])
        .map(k => `${esc(before[k])} → ${esc(after[k])}`).join(" · ") : after ? roleLabel(after.role) : "";
      return `<article><div><strong>${actions[e.action]} · @${esc(username || after?.username || e.target)}</strong>
        <div class="muted">${new Date(e.created_at).toLocaleString("id-ID")}${tab === "audit" ? " · oleh @" + esc(actorUsername || e.actor) : ""}</div>
        </div><span>${changes}</span></article>`;
    }).join("") || "<p>Belum ada aktivitas.</p>";
    list.insertAdjacentHTML("beforeend", `<div class="account-tools">
      ${previous.length ? '<button class="btn secondary" data-back>Lebih baru</button>' : ""}
      ${more ? `<button class="btn secondary" data-next="${events.at(-1).id}">Lebih lama</button>` : ""}</div>`);
  }

  async function load() {
    busy = true;
    alert.textContent = "";
    root.querySelectorAll("[data-tab]").forEach(button => button.classList.toggle("secondary",button.dataset.tab !== tab));
    list.textContent = "Memuat…";
    try {
      const result = await request(tab === "accounts" ? "" : `/events?type=${tab}&before=${cursor || ""}`);
      if (!result || !root.isConnected) return;
      if (tab === "accounts") {
        users = result.users;
        state.users = users.map(({id,name,username,role}) => ({id,name,username,role}));
        renderUsers();
      } else renderEvents(result);
    } catch (error) {
      list.textContent = "";
      alert.textContent = error.message;
    } finally { busy = false; }
  }

  function openForm(action, user) {
    const editing = action === "create" || action === "edit";
    const password = action === "create" || action === "password";
    form.innerHTML = `<h2 id="account-title">${actions[action]}</h2>
      ${user ? `<div>@${esc(user.username)} · ${esc(user.name)}</div>` : ""}
      ${editing ? `<label>Nama lengkap<input required maxlength="80" name="name" value="${esc(user?.name)}"></label>
        <label>Username<input required maxlength="64" name="username" autocomplete="off" value="${esc(user?.username)}"></label>
        <label>Role<select name="role">${["STAFF","AKUNTAN","ADMIN"].map(role =>
          `<option value="${role}" ${role === user?.role ? "selected" : ""}>${roleLabel(role)}</option>`).join("")}</select></label>` : ""}
      ${password ? '<label>Password baru (10–128 karakter)<input type="password" name="password" required minlength="10" maxlength="128" autocomplete="new-password"></label><label>Ulangi password<input type="password" name="repeat" required autocomplete="new-password"></label>' : ""}
      ${action === "edit" ? "<small>Perubahan username atau role mengakhiri semua sesi akun ini.</small>" :
        ["password","deactivate","revoke"].includes(action) ? "<small>Semua sesi akun ini akan berakhir.</small>" : ""}
      <div role="alert"></div><div class="account-tools"><button type="button" class="btn secondary" data-cancel>Batal</button>
      <button type="submit" class="btn">${editing ? "Simpan" : actions[action]}</button></div>`;
    const initial=JSON.stringify([...new FormData(form)]);
    const cancel=()=>{
      if (!busy && (JSON.stringify([...new FormData(form)])===initial || window.confirm("Buang perubahan yang belum disimpan?"))) modal.close();
    };
    modal.oncancel=e=>{e.preventDefault();cancel()};
    form.querySelector("[data-cancel]").onclick = cancel;
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      const data = Object.fromEntries(new FormData(form));
      const errorBox = form.querySelector("[role=alert]");
      if (password && data.password !== data.repeat) {
        errorBox.textContent = "Konfirmasi password tidak sama.";
        return;
      }
      delete data.repeat;
      busy = true;
      const submit = form.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        const path = user ? "/" + user.id + (editing ? "" : "/" + action) : "";
        const result = await request(path,action === "edit" ? "PATCH" : "POST",data);
        if (!result || !root.isConnected) return;
        modal.close();
        toast("Perubahan pengguna tersimpan.");
        if (user?.id === session.userId && action === "edit") {
          Object.assign(currentUser(),result.user);
          render();
        } else await load();
      } catch (error) { errorBox.textContent = error.message; }
      finally { busy = false; submit.disabled = false; }
    };
    modal.showModal();
    trackDialog(modal,cancel);
  }

  modal.onclose = () => form.replaceChildren();
  root.onclick = event => {
    const button = event.target.closest("button");
    if (!button || busy || modal.open) return;
    const { action, tab: nextTab, next, back } = button.dataset;
    if (action) button.closest("[popover]")?.hidePopover();
    if (action) return openForm(action,users.find(u => u.id === Number(button.closest("article")?.dataset.id)));
    if (nextTab) { tab = nextTab; previous.length = 0; cursor = null; }
    else if (next) { previous.push(cursor); cursor = next; }
    else if (back !== undefined) cursor = previous.pop();
    else return;
    load();
  };
  load();
}
