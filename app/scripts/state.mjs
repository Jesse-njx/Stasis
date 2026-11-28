// Save or restore every client's data (submissions, stores, vaults) as a named snapshot.
//   npm run state -- save demo        copies data/tenants to data/snapshots/demo
//   npm run state -- restore demo     replaces data/tenants with that snapshot (stop the server first)
//   npm run state -- list
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const data = process.env.STASIS_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
const live = path.join(data, "tenants");
const snaps = path.join(data, "snapshots");
const [cmd, name] = process.argv.slice(2);
const fail = (msg) => (console.error(msg), process.exit(1));

if (cmd === "list") {
  console.log(fs.existsSync(snaps) ? fs.readdirSync(snaps).join("\n") || "No snapshots." : "No snapshots.");
} else if (!/^[\w.-]+$/.test(name ?? "")) {
  fail("Usage: npm run state -- save|restore|list <name>");
} else if (cmd === "save") {
  if (!fs.existsSync(live)) fail("Nothing to save yet.");
  fs.rmSync(path.join(snaps, name), { recursive: true, force: true });
  fs.cpSync(live, path.join(snaps, name), { recursive: true });
  console.log(`Saved snapshot "${name}".`);
} else if (cmd === "restore") {
  const from = path.join(snaps, name);
  if (!fs.existsSync(from)) fail(`No snapshot named "${name}".`);
  // Keep what is being replaced, so a restore can itself be undone.
  if (fs.existsSync(live)) {
    fs.rmSync(path.join(snaps, "before-restore"), { recursive: true, force: true });
    fs.renameSync(live, path.join(snaps, "before-restore"));
  }
  fs.cpSync(from, live, { recursive: true });
  console.log(`Restored "${name}". The previous state is kept as "before-restore". Start the server again.`);
} else fail("Usage: npm run state -- save|restore|list <name>");
