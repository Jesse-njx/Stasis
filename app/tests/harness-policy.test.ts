// Layers 1 and 2: what is mounted in the harness and the guard that denies everything else.
// These read the shipped files, so a change that widens the agent's reach fails here first.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import YAML from "yaml";
import { APP } from "./helpers.ts";

const policy = JSON.parse(fs.readFileSync(path.join(APP, "dsh/policy.json"), "utf8"));
const toolsSrc = fs.readFileSync(path.join(APP, "dsh/plugins/stasis-tools/index.js"), "utf8");
const agentSrc = fs.readFileSync(path.join(APP, "server/agent.ts"), "utf8");

describe("policy.json", () => {
  test("every job only uses allowlisted tools", () => {
    for (const [job, tools] of Object.entries(policy.jobs) as [string, string[]][])
      for (const t of tools) assert.ok(policy.allowedTools.includes(t), `${job} uses ${t}, which is not allowlisted`);
  });

  test("the harness plugin defines exactly the allowlisted tools", () => {
    const defined = [...toolsSrc.matchAll(/name:\s*'(stasis_[a-z_]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(defined, [...policy.allowedTools].sort());
  });

  test("every allowlisted tool has a host-side schema and handler", () => {
    for (const t of policy.allowedTools) {
      const short = t.replace(/^stasis_/, "");
      assert.match(agentSrc, new RegExp(`\\b${short}: z\\.object`), `${t} has no schema`);
    }
  });

  test("no tool can approve, delete or declare anything", () => {
    for (const t of policy.allowedTools) assert.doesNotMatch(t, /approve|delete|remove|sign|na$|not_applicable|shell|exec|file|fetch|http/, t);
  });
});

describe("harness composition (stasis.patch.yml)", () => {
  const patchText = fs.readFileSync(path.join(APP, "dsh/stasis.patch.yml"), "utf8");
  // `!!js` tags are evaluated by the harness; here they only need to parse.
  const patch = YAML.parse(patchText, { customTags: [{ tag: "tag:yaml.org,2002:js", resolve: (s: string) => `js:${s}` }] }) as { id?: string; disabled?: boolean; config?: any; insert?: { id: string }[] }[];
  const entry = (id: string) => patch.find((p) => p.id === id);
  test("removes the shell, terminal, job, file and MCP plugins", () => {
    for (const id of ["terminal-bash", "terminal-pwsh", "persistent-bash", "persistent-pwsh", "pty", "jobs", "tool-fs", "tool-working-directory", "mcp-resources"])
      assert.equal(entry(id)?.disabled, true, `${id} must be disabled`);
  });
  test("keeps the sandbox read-only", () => {
    assert.equal(entry("sandbox-policy")?.config?.mode, "read-only");
  });
  test("inserts the guard before the tools", () => {
    const inserted = patch.flatMap((p) => p.insert ?? []).map((p) => p.id);
    assert.ok(inserted.includes("stasis-guard") && inserted.includes("stasis-tools"));
    assert.ok(inserted.indexOf("stasis-guard") < inserted.indexOf("stasis-tools"));
  });
});

describe("stasis-guard plugin", async () => {
  process.env.STASIS_POLICY = path.join(APP, "dsh/policy.json");
  delete process.env.STASIS_AGENT_URL; // reports to the host fail quietly; the guard must still deny
  const guard = await import("../dsh/plugins/stasis-guard/index.js");

  // A stand-in for the harness context: just enough to capture the guard function.
  let check: ((exec: { name: string }) => string | undefined) | null = null;
  const cleanups: (() => void)[] = [];
  guard.apply({
    effect: (fn: () => void | (() => void)) => {
      const c = fn();
      if (typeof c === "function") cleanups.push(c);
    },
    tools: { guard: (fn: typeof check) => ((check = fn), () => {}), definitions: () => [] },
  });
  cleanups.forEach((c) => c());

  test("lets allowlisted tools through", () => {
    for (const t of policy.allowedTools) assert.equal(check!({ name: t }), undefined, t);
  });
  test("denies anything else with a readable reason", () => {
    for (const t of ["bash", "read_file", "write_file", "web_fetch", "stasis_approve_decision", "STASIS_GET_SUBMISSION"]) {
      const out = check!({ name: t });
      assert.equal(typeof out, "string", t);
      assert.match(out!, /not available in Stasis/);
    }
  });
});
