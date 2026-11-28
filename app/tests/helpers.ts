// Shared helpers for the test suite. Each test file runs in its own process (node --test), so each
// gets its own throwaway data directory and its own database.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEMO = path.join(APP, "demo-data");

export const tempDir = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `stasis-${tag}-`));

/** Points the store at a fresh data directory, then loads the server modules (the store boots on import). */
export async function loadModules() {
  process.env.STASIS_DATA_DIR = tempDir("unit");
  process.env.STASIS_AI = "0";
  const store = await import("../server/store.ts");
  const domain = await import("../server/domain.ts");
  const clauses = await import("../server/clauses.ts");
  return { store, domain, clauses };
}

export const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });

/** A real Stasis server in a child process, offline, with demo sign-in on. */
export class Server {
  proc: ChildProcess | null = null;
  port = 0;
  log = "";
  dataDir: string;
  env: Record<string, string>;
  constructor(dataDir = tempDir("http"), env: Record<string, string> = {}) {
    this.dataDir = dataDir;
    this.env = env;
  }

  async start() {
    this.port = await freePort();
    this.log = "";
    this.proc = spawn(process.execPath, ["server/index.ts"], {
      cwd: APP,
      env: { ...process.env, STASIS_DATA_DIR: this.dataDir, STASIS_AI: "0", LLM_API_KEY: "", STASIS_DEMO_LOGIN: "1", PORT: String(this.port), NODE_NO_WARNINGS: "1", ...this.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.proc.stdout!.on("data", (d) => (this.log += d));
    this.proc.stderr!.on("data", (d) => (this.log += d));
    for (let i = 0; i < 100; i++) {
      if (this.log.includes("Stasis running")) return this;
      if (this.proc.exitCode !== null) break;
      await sleep(100);
    }
    throw new Error(`Server did not start:\n${this.log}`);
  }

  /** Stops the server. SIGKILL simulates a crash: nothing gets a chance to flush. */
  async stop(signal: NodeJS.Signals = "SIGTERM") {
    const p = this.proc;
    if (!p || p.exitCode !== null) return;
    const done = new Promise((r) => p.once("exit", r));
    p.kill(signal);
    await done;
    this.proc = null;
  }

  client() {
    return new Client(`http://127.0.0.1:${this.port}`);
  }
}

/** A browser stand-in: keeps the session cookie between calls. */
export class Client {
  cookie = "";
  lastSetCookie = "";
  base: string;
  constructor(base: string) {
    this.base = base;
  }

  async req(method: string, url: string, body?: unknown) {
    const res = await fetch(this.base + url, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) {
      this.lastSetCookie = set;
      this.cookie = set.split(";")[0];
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, json, text, headers: res.headers };
  }
  get = (url: string) => this.req("GET", url);
  post = (url: string, body: unknown = {}) => this.req("POST", url, body);

  demo(person: string) {
    return this.post("/api/auth/demo", { person });
  }
  state(tenant = "riverside") {
    return this.get(`/api/t/${tenant}/state`).then((r) => r.json);
  }
  /** Waits until the tenant has no queued or running jobs. */
  async idle(tenant = "riverside", timeoutMs = 20_000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const s = await this.state(tenant);
      if (s && !s.busy.jobs.length) return s;
      if (Date.now() > until) throw new Error("Jobs did not finish in time.");
      await sleep(150);
    }
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A minimal, valid PDF with real text on each page (Helvetica, one line per entry). An empty page has no text layer, like a scan. */
export function makePdf(pages: string[][]): Uint8Array {
  const objs: string[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((lines, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`).join(" ")} ET`;
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objs.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** Uploads files the way the browser's dump form does (multipart), with optional extra fields. */
export async function uploadFiles(c: Client, url: string, files: { name: string; type: string; bytes: Uint8Array }[], fields: Record<string, string> = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const f of files) fd.append("files", new Blob([f.bytes], { type: f.type }), f.name);
  const res = await fetch(c.base + url, { method: "POST", headers: { cookie: c.cookie }, body: fd });
  return { status: res.status, json: await res.json().catch(() => null) };
}
