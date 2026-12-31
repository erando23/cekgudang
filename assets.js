// Assemble classic scripts once per server instance, retaining the public asset URLs.
const fs=require("node:fs");
const path=require("node:path");
const join=files=>files.map(file=>fs.readFileSync(path.join(__dirname,file),"utf8")).join("\n");
module.exports={
  "app.js":join([
    "frontend/core/state.js",
    "frontend/components/visuals.js",
    "frontend/core/drafts.js",
    "frontend/core/sync.js",
    "frontend/core/session.js",
    "frontend/core/api.js",
    "frontend/features/inventory.js",
    "frontend/features/opname.js",
    "frontend/features/purchase.js",
    "frontend/components/search.js",
    "frontend/components/notification.js",
    "frontend/core/router.js",
    "frontend/components/modal.js",
    "frontend/features/dashboard.js",
    "frontend/features/inbound.js",
    "frontend/features/outbound.js",
    "frontend/features/history.js",
    "app.js"
  ]),
  "styles.css":join(["frontend/theme.css","frontend/components.css","frontend/responsive.css","styles.css","frontend/bright.css"])
};
