const query = `SELECT value AS revision,
  (SELECT json_group_array(location_id) FROM opname_locks) AS ids
  FROM app_meta WHERE key='state_revision'`;

module.exports = function lockEvents(db) {
  const clients = new Set();
  let timer, pending;

  async function snapshot() {
    const {rows:[row]} = await db.execute(query);
    return {revision:row.revision, ids:JSON.parse(row.ids).sort((a,b)=>a-b)};
  }

  // One shared read per instance catches commits made by other instances.
  // Local commits bypass the timer, including when a prior read is still in flight.
  async function publish() {
    if (!clients.size) return;
    try {
      const data = await snapshot();
      const key = data.ids.join(",");
      for (const client of clients) {
        if (client.revision > data.revision) continue;
        client.revision = data.revision;
        if (client.key === key && Date.now()-client.sentAt<5000) continue;
        client.sentAt = Date.now();
        client.key = key;
        client.response.write("data: "+JSON.stringify(data)+"\n\n");
      }
    } catch {
      // Do not turn an already committed stock operation into a failed request.
      for (const {response} of clients) response.end();
    }
  }

  function subscribe(response) {
    if (response.destroyed) return;
    response.writeHead(200, {
      "Content-Type":"text/event-stream",
      "Cache-Control":"no-store, no-transform",
      "X-Accel-Buffering":"no"
    });
    response.write("retry: 500\n\n");
    const client = {response,revision:-1};
    clients.add(client);
    if (!timer) timer = setInterval(()=>{
      pending ||= publish().finally(()=>{pending=null});
    },1000);
    // Renew periodically so the next request rechecks the session and role.
    return new Promise(resolve=>{
      const expiry = setTimeout(()=>response.end(),24000);
      response.once("close",()=>{
        clearTimeout(expiry);
        clients.delete(client);
        if (!clients.size) {
          clearInterval(timer);
          timer=null;
        }
        resolve();
      });
      void publish();
    });
  }
  return {publish,subscribe,snapshot};
};
