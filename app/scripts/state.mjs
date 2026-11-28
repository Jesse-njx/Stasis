// Save or restore everything Stasis holds (the database, uploaded files, vaults) as a named snapshot.
//   npm run state -- save demo        copies the database and data/tenants to data/snapshots/demo (safe while the server runs)
//   npm run state -- restore demo     replaces the live data with that snapshot (stop the server first)
//   npm run state -- list
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const data = process.env.STASIS_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
const files = path.join(data, "tenants");
const dbFile = path.join(data, "stasis.db");
const snaps = path.join(data, "snapshots");
const [cmd, name] = process.argv.slice(2);
const fail = (msg) => (console.error(msg), process.exit(1));
const dbFiles = (dir) => ["stasis.db", "stasis.db-wal", "stasis.db-shm"].map((f) => path.join(dir, f));

function copyOut(to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  if (fs.existsSync(files)) fs.cpSync(files, path.join(to, "tenants"), { recursive: true });
  if (fs.existsSync(dbFile)) {
    // VACUUM INTO writes one consistent file even while the server has the database open.
    const db = new DatabaseSync(dbFile);
    db.prepare("VACUUM INTO ?").run(path.join(to, "stasis.db"));
    db.close();
  }
}

if (cmd === "list") {
  console.log(fs.existsSync(snaps) ? fs.readdirSync(snaps).join("\n") || "No snapshots." : "No snapshots.");
} else if (!/^[\w.-]+$/.test(name ?? "")) {
  fail("Usage: npm run state -- save|restore|list <name>");
} else if (cmd === "save") {
  if (!fs.existsSync(dbFile) && !fs.existsSync(files)) fail("Nothing to save yet.");
  copyOut(path.join(snaps, name));
  console.log(`Saved snapshot "${name}".`);
} else if (cmd === "restore") {
  const from = path.join(snaps, name);
  if (!fs.existsSync(from)) fail(`No snapshot named "${name}".`);
  if (name !== "before-restore") copyOut(path.join(snaps, "before-restore")); // so a restore can itself be undone
  fs.rmSync(files, { recursive: true, force: true });
  for (const f of dbFiles(data)) fs.rmSync(f, { force: true });
  if (fs.existsSync(path.join(from, "stasis.db"))) {
    fs.copyFileSync(path.join(from, "stasis.db"), dbFile);
    if (fs.existsSync(path.join(from, "tenants"))) fs.cpSync(path.join(from, "tenants"), files, { recursive: true });
  } else {
    // A snapshot from before the database: per-client JSON stores, which the server imports on its next start.
    fs.cpSync(from, files, { recursive: true });
  }
  console.log(`Restored "${name}". The previous state is kept as "before-restore". Start the server again.`);
} else fail("Usage: npm run state -- save|restore|list <name>");
