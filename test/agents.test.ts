import "./helpers/no-agent.ts";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { Cause, Effect, Exit, Fiber } from "effect";
import {
  addMcp,
  checkMcp,
  claudeServers as yourServers,
  connect,
  mcpServers,
  parseMcpList,
  plan,
  refreshSkills,
  removeMcp,
  serverName,
  status,
} from "../src/agents.ts";
import { failure, failureSync, run, runSync } from "./helpers/run.ts";
import { posix } from "./helpers/platform.ts";
import { until } from "./helpers/wait.ts";

const SKILL = readFileSync(join(import.meta.dirname, "..", "skills", "inbox", "SKILL.md"), "utf8");
const MCP = "http://localhost:47961/mcp";
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PATH: process.env.PATH, DESK_PORT: process.env.DESK_PORT };
let home = "";
let bin = "";

// A scratch HOME (USERPROFILE on Windows) and a PATH holding only fake agents, so the real ~/.claude, ~/.claude.json and ~/.codex are never touched.
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "desk-agents-"));
  bin = join(home, "bin");
  mkdirSync(bin);
  Object.assign(process.env, { HOME: home, USERPROFILE: home, PATH: bin });
  delete process.env.DESK_PORT;
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function fake(name: string, script: string) {
  writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$@" > "$HOME/${name}-args"\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
}
const write = (rel: string, text: string) => {
  mkdirSync(join(home, rel, ".."), { recursive: true });
  writeFileSync(join(home, rel), text);
};
const claudeSkill = () => join(home, ".claude", "skills", "inbox", "SKILL.md");

test("Claude Code: nothing connected yet, with the exact commands", () => {
  const s = runSync(status("claude-code", MCP));
  assert.equal(s.driver, "claude-code");
  assert.deepEqual(s.mcp, {
    connected: false,
    name: "inbox",
    command: "claude mcp add --transport http --scope user inbox http://localhost:47961/mcp",
  });
  assert.ok(s.skill);
  assert.equal(s.skill.state, "missing");
  assert.equal(s.skill.path, claudeSkill());
  assert.match(s.skill.command, /^mkdir -p \S*\.claude.skills'? && cp -R \S*skills.inbox'? \S*\.claude.skills'?\/$/);
  assert.equal(s.needs, "connect");
  assert.deepEqual(s.connect, [s.mcp.command, s.skill.command]);
  assert.equal(s.note, null);
});

test("Settings asks you to connect or update only while it's needed, and Connect runs only what's missing", () => {
  const mcp = (connected: boolean) => ({ connected, name: "inbox", command: "claude mcp add inbox" });
  const skill = (state: "installed" | "outdated" | "missing") => ({ state, path: "SKILL.md", command: "cp -R skills.inbox" });
  assert.deepEqual(plan(mcp(true), skill("installed")), { needs: null, connect: [] });
  assert.deepEqual(plan(mcp(true), skill("missing")), { needs: "connect", connect: ["cp -R skills.inbox"] });
  assert.deepEqual(plan(mcp(false), skill("installed")), { needs: "connect", connect: ["claude mcp add inbox"] });
  assert.deepEqual(plan(mcp(false), skill("outdated")), {
    needs: "connect",
    connect: ["claude mcp add inbox", "cp -R skills.inbox"],
  });
  assert.deepEqual(plan(mcp(true), skill("outdated")), { needs: "update", connect: ["cp -R skills.inbox"] });
});

test("Claude Code: registered means user scope in ~/.claude.json", () => {
  write(".claude.json", JSON.stringify({ projects: { "/x": { mcpServers: { inbox: { type: "http", url: MCP } } } } }));
  assert.equal(runSync(status("claude-code", MCP)).mcp?.connected, false);
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: MCP } } }));
  assert.equal(runSync(status("claude-code", MCP)).mcp?.connected, true);
  write(".claude.json", "{ not json");
  assert.equal(runSync(status("claude-code", MCP)).mcp?.connected, false);
});

test("Codex: ~/.codex/config.toml and ~/.agents/skills", () => {
  const s = runSync(status("codex", MCP));
  assert.deepEqual(s.mcp, { connected: false, name: "inbox", command: "codex mcp add inbox --url http://localhost:47961/mcp" });
  assert.equal(s.skill?.path, join(home, ".agents", "skills", "inbox", "SKILL.md"));
  write(join(".codex", "config.toml"), `model = "o3"\n\n[mcp_servers.inbox]\nurl = "${MCP}"\n`);
  assert.equal(runSync(status("codex", MCP)).mcp?.connected, true);
  const cmd = String.raw`C:\Users\me\code\review-desk\bin\inbox.cmd`;
  write(join(".codex", "config.toml"), `[mcp_servers.inbox]\ncommand = '${cmd}'\nargs = ["mcp"]\nenv = { DESK_PORT = "47961" }\n`);
  assert.equal(runSync(status("codex", MCP)).mcp?.connected, true, "inbox.cmd mcp, on Windows");
});

test("OpenCode: ~/.config/opencode/opencode.json and its skills folder", async () => {
  const s = runSync(status("opencode", MCP));
  assert.deepEqual(s.mcp, { connected: false, name: "inbox", command: "opencode mcp add inbox --url http://localhost:47961/mcp" });
  assert.equal(s.skill?.path, join(home, ".config", "opencode", "skills", "inbox", "SKILL.md"));
  write(join(".config", "opencode", "opencode.json"), JSON.stringify({ mcp: { inbox: { type: "remote", url: MCP } } }));
  assert.equal(runSync(status("opencode", MCP)).mcp?.connected, true);
  // OpenCode's command is the whole argv, its variables `environment`.
  const local = { type: "local", command: ["/opt/desk/bin/inbox", "mcp"], environment: { DESK_PORT: "47961" } };
  write(join(".config", "opencode", "opencode.json"), JSON.stringify({ mcp: { inbox: local } }));
  assert.equal(runSync(status("opencode", MCP)).mcp?.connected, true, "inbox mcp over stdio");
  write(join(".config", "opencode", "opencode.json"), JSON.stringify({ mcp: { inbox: { type: "local", command: ["helpdesk", "mcp"] } } }));
  const beside = await run(status("opencode", MCP));
  assert.deepEqual([beside.needs, beside.mcp.name], ["connect", "inbox-desk"]);
  assert.equal(beside.note, "Connects as inbox-desk: your server named inbox (helpdesk mcp) keeps its name");
});

test(
  "connect registers OpenCode through its own CLI and copies the skill to its folder",
  { skip: process.platform === "win32" },
  async () => {
    fake(
      "opencode",
      `/bin/mkdir -p "$HOME/.config/opencode" && printf '{"mcp":{"inbox":{"type":"remote","url":"%s"}}}' "$5" > "$HOME/.config/opencode/opencode.json"`,
    );
    const o = await run(connect("opencode", MCP));
    assert.equal(readFileSync(join(home, "opencode-args"), "utf8"), `mcp\nadd\ninbox\n--url\n${MCP}\n`);
    assert.deepEqual([o.mcp?.connected, o.skill?.state, o.needs], [true, "installed", null]);
    assert.equal(readFileSync(join(home, ".config", "opencode", "skills", "inbox", "SKILL.md"), "utf8"), SKILL);
  },
);

// Already registered, so no agent CLI runs: this part works on every OS.
test("connect copies the skill, and refreshes it when it's out of date", async () => {
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: MCP } } }));
  const s = await run(connect("claude-code", MCP));
  assert.equal(s.skill?.state, "installed");
  assert.equal(readFileSync(claudeSkill(), "utf8"), SKILL);
  writeFileSync(claudeSkill(), SKILL.replace("Inbox", "Old Desk"));
  assert.equal(runSync(status("claude-code", MCP)).skill?.state, "outdated");
  assert.equal((await run(connect("claude-code", MCP))).skill?.state, "installed");
  assert.equal(readFileSync(claudeSkill(), "utf8"), SKILL);
  // One from before the tools were inbox_*, when they were desk_*, is the desk's too.
  writeFileSync(claudeSkill(), SKILL.replaceAll("inbox_", "desk_"));
  assert.equal(runSync(status("claude-code", MCP)).skill?.state, "outdated");
  assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [`refreshed the Inbox skill at ${claudeSkill()}`]);
  assert.equal(readFileSync(claudeSkill(), "utf8"), SKILL);
});

test("connect registers through the agent's own CLI", { skip: process.platform === "win32" }, async () => {
  fake("claude", `printf '{"mcpServers":{"inbox":{"type":"http","url":"%s"}}}' "$8" > "$HOME/.claude.json"`);
  const c = await run(connect("claude-code", MCP));
  assert.equal(readFileSync(join(home, "claude-args"), "utf8"), `mcp\nadd\n--transport\nhttp\n--scope\nuser\ninbox\n${MCP}\n`);
  assert.equal(c.mcp?.connected, true);
  assert.equal(c.skill?.state, "installed");

  fake("codex", `/bin/mkdir -p "$HOME/.codex" && printf '[mcp_servers.inbox]\\nurl = "%s"\\n' "$5" >> "$HOME/.codex/config.toml"`);
  const x = await run(connect("codex", MCP));
  assert.equal(readFileSync(join(home, "codex-args"), "utf8"), `mcp\nadd\ninbox\n--url\n${MCP}\n`);
  assert.equal(x.mcp?.connected, true);
  assert.equal(readFileSync(join(home, ".agents", "skills", "inbox", "SKILL.md"), "utf8"), SKILL);

  // Both in place: nothing runs again.
  fake("claude", "exit 1");
  assert.equal((await run(connect("claude-code", MCP))).mcp?.connected, true);
});

test("connect says what to run when the CLI is missing or fails", { skip: process.platform === "win32" }, async () => {
  const missing = await failure(connect("claude-code", MCP));
  assert.equal(missing._tag, "CommandNotFound");
  assert.equal(missing.message, `claude isn't on PATH. Run it yourself: claude mcp add --transport http --scope user inbox ${MCP}`);
  assert.ok(existsSync(claudeSkill()), "the skill is installed even when registering fails");
  fake("codex", `echo "config.toml: bad TOML" >&2; exit 1`);
  const failed = await failure(connect("codex", MCP));
  assert.equal(failed._tag, "CommandFailed");
  assert.equal(failed.message, `codex failed: config.toml: bad TOML. Run it yourself: codex mcp add inbox --url ${MCP}`);
  assert.deepEqual(failed._tag === "CommandFailed" && [failed.code, failed.stderr], [1, "config.toml: bad TOML\n"]);
  fake("claude", "exec /bin/sleep 30");
  const slow = await failure(connect("claude-code", MCP, { timeout: 200 }));
  const add = `claude mcp add --transport http --scope user inbox ${MCP}`;
  assert.deepEqual([slow._tag, slow.message], ["CommandTimeout", `claude failed: Command failed: ${add}. Run it yourself: ${add}`]);
});

test("an installed skill that can't be read fails with FsError", () => {
  mkdirSync(claudeSkill(), { recursive: true });
  const e = failureSync(status("claude-code", MCP));
  assert.deepEqual([e._tag, e.op, e.path, e.code], ["FsError", "read", claudeSkill(), "EISDIR"]);
});

test(
  "interrupting connect stops the agent's CLI and what it started, and waits for it to exit",
  { skip: process.platform === "win32", timeout: 10_000 },
  async () => {
    fake("claude", `echo $$ > "$HOME/claude-pid"; /bin/sleep 30 & echo $! > "$HOME/child-pid"; wait`);
    const fiber = Effect.runFork(connect("claude-code", MCP));
    const pidOf = (name: string) => (existsSync(join(home, name)) ? Number(readFileSync(join(home, name), "utf8")) : 0);
    await until(() => pidOf("claude-pid") > 0 && pidOf("child-pid") > 0, "the CLI and its child started");
    await Effect.runPromise(Fiber.interrupt(fiber));
    const exit = await Effect.runPromise(Fiber.await(fiber));
    assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
    assert.throws(() => process.kill(pidOf("claude-pid"), 0), { code: "ESRCH" });
    // Its whole group goes: the sleep it left behind may be a zombie for a moment, until it's reaped.
    const gone = () => {
      try {
        process.kill(pidOf("child-pid"), 0);
        return false;
      } catch {
        return true;
      }
    };
    await until(gone, "what the CLI started is stopped too");
  },
);

test("the owner's desk refreshes an installed skill that's out of date, never installs one, and a scratch desk touches neither", () => {
  const old = SKILL.replace("Inbox", "Old Desk");
  write(join(".claude", "skills", "inbox", "SKILL.md"), old);
  const codexSkill = join(home, ".agents", "skills", "inbox", "SKILL.md");

  assert.deepEqual(runSync(refreshSkills(join(home, "scratch-desk"), MCP)), []);
  assert.deepEqual(runSync(refreshSkills(join(tmpdir(), ".inbox"), MCP)), [], "a .inbox outside HOME isn't the owner's");
  assert.deepEqual(runSync(refreshSkills(join(home, ".review-desk"), MCP)), [], "nor is a folder that isn't the home");
  assert.equal(readFileSync(claudeSkill(), "utf8"), old, "a scratch or test desk leaves it alone");

  assert.deepEqual(runSync(refreshSkills(join(home, ".inbox"), MCP)), [`refreshed the Inbox skill at ${claudeSkill()}`]);
  assert.equal(readFileSync(claudeSkill(), "utf8"), SKILL);
  assert.equal(existsSync(codexSkill), false, "a missing one is Connect's to install");
  assert.deepEqual(runSync(refreshSkills(join(home, ".inbox") + "/", MCP)), [], "current: nothing to do");
});

test("the owner's desk is its home as it is now: ~/.review-desk until it moves, and a link to it", () => {
  const old = SKILL.replace("Inbox", "Old Desk");
  write(join(".claude", "skills", "inbox", "SKILL.md"), old);
  const before = join(home, ".review-desk");
  mkdirSync(before);
  assert.deepEqual(runSync(refreshSkills(join(home, ".inbox"), MCP)), [], "not yet the home");
  assert.deepEqual(runSync(refreshSkills(before, MCP)), [`refreshed the Inbox skill at ${claudeSkill()}`]);
  mkdirSync(join(home, ".inbox"));
  writeFileSync(claudeSkill(), old);
  assert.deepEqual(runSync(refreshSkills(before, MCP)), [], "moved, a folder left beside it isn't the home");
  rmSync(before, { recursive: true });
  symlinkSync(join(home, ".inbox"), before, "junction");
  assert.deepEqual(runSync(refreshSkills(before, MCP)), [`refreshed the Inbox skill at ${claudeSkill()}`], "a desk through the link is");
});

// What Connect installed before the rename to Inbox: the skill as review-desk, and the MCP server named review-desk.
const OLD_SKILL = SKILL.replace(/^---\nname: inbox\n/, "---\nname: review-desk\n").replaceAll("Inbox", "Review Desk");
const DESK = { type: "http", url: MCP };
const before = (old: object = DESK) => {
  write(join(".claude", "skills", "review-desk", "SKILL.md"), OLD_SKILL);
  write(".claude.json", JSON.stringify({ mcpServers: { "review-desk": old, other: {} } }));
  // A Claude Code whose ~/.claude.json gains inbox on `mcp add` and loses review-desk on `mcp remove`; it says what it was asked.
  const after = (add: boolean) =>
    JSON.stringify({ mcpServers: { ...(add && { "review-desk": old }), other: {}, inbox: { type: "http", url: MCP } } });
  fake(
    "claude",
    `printf '%s\\n' "$*" >> "$HOME/claude-calls"
case "$2" in add) printf '%s' '${after(true)}' > "$HOME/.claude.json" ;; remove) printf '%s' '${after(false)}' > "$HOME/.claude.json" ;; esac`,
  );
};
const calls = () => readFileSync(join(home, "claude-calls"), "utf8").trim().split("\n");
const servers = () => Object.keys((JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")) as { mcpServers: object }).mcpServers);

test(
  "the owner's desk moves what Connect installed before the rename: the skill's copy to inbox, the review-desk server to inbox",
  { skip: process.platform === "win32" },
  async () => {
    before();
    // A review-desk skill folder with a file the desk never ships is the owner's own: it stays.
    write(join(".agents", "skills", "review-desk", "SKILL.md"), OLD_SKILL);
    write(join(".agents", "skills", "review-desk", "notes.md"), "mine");
    const old = join(home, ".claude", "skills", "review-desk");
    write(join(".claude", "skills", "review-desk", ".DS_Store"), ""); // Finder's, from opening the folder: still the desk's copy
    assert.deepEqual(await run(refreshSkills(join(home, "scratch-desk"), MCP)), [], "a scratch desk leaves them alone");
    assert.ok(existsSync(old));
    assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [
      `moved the Inbox skill from ${old} to ${join(home, ".claude", "skills", "inbox")}`,
      "renamed claude's MCP server review-desk to inbox",
    ]);
    assert.equal(existsSync(old), false);
    assert.equal(readFileSync(claudeSkill(), "utf8"), SKILL);
    assert.deepEqual(calls(), [`mcp add --transport http --scope user inbox ${MCP}`, "mcp remove --scope user review-desk"]);
    assert.deepEqual(servers(), ["other", "inbox"]);
    assert.equal(readFileSync(join(home, ".agents", "skills", "review-desk", "notes.md"), "utf8"), "mine");
    assert.equal(existsSync(join(home, ".agents", "skills", "inbox")), false, "Codex was never connected here");
    assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [], "done once");
    assert.equal(calls().length, 2);
  },
);

test("Connect does the same: it installs the new names, then removes the old", { skip: process.platform === "win32" }, async () => {
  before();
  const was = runSync(status("claude-code", MCP));
  assert.deepEqual([was.mcp.connected, was.skill.state], [true, "missing"], "its tools work under the old name until it's renamed");
  const said: string[] = [];
  const s = await run(
    connect("claude-code", MCP, {
      log: (line) => {
        said.push(line);
      },
    }),
  );
  assert.deepEqual([s.mcp.connected, s.skill.state, s.needs], [true, "installed", null]);
  assert.deepEqual(said, [
    `moved the Inbox skill from ${join(home, ".claude", "skills", "review-desk")} to ${join(home, ".claude", "skills", "inbox")}`,
    "renamed claude's MCP server review-desk to inbox",
  ]);
  assert.deepEqual(calls(), [`mcp add --transport http --scope user inbox ${MCP}`, "mcp remove --scope user review-desk"]);
  assert.deepEqual(servers(), ["other", "inbox"]);
  assert.equal(existsSync(join(home, ".claude", "skills", "review-desk")), false);
  fake("claude", "exit 1");
  assert.equal((await run(connect("claude-code", MCP))).mcp.connected, true, "nothing left to do: nothing runs");
});

test(
  "a review-desk that isn't this desk's, another tool's or a desk's on another port, is never renamed: not by the refresh, nor by Connect",
  { skip: process.platform === "win32" },
  async () => {
    for (const old of [
      { type: "stdio", command: "npx", args: ["-y", "@acme/review-desk-mcp"] },
      { type: "http", url: "http://localhost:47905/mcp" }, // a desk started on another port against this home renames its own
    ]) {
      before(old);
      rmSync(join(home, "claude-calls"), { force: true });
      const said = await run(refreshSkills(join(home, ".inbox"), MCP));
      assert.ok(!said.some((l) => l.includes("MCP server")), JSON.stringify(said));
      assert.equal(existsSync(join(home, "claude-calls")), false, JSON.stringify(old));
      assert.equal(runSync(status("claude-code", MCP)).mcp.connected, false);
      await run(connect("claude-code", MCP));
      assert.deepEqual(calls(), [`mcp add --transport http --scope user inbox ${MCP}`], "only the add");
      assert.deepEqual(servers(), ["review-desk", "other", "inbox"]);
    }
  },
);

// An email skill of the owner's, say: inbox is a common name, and the desk never writes over a skill that isn't its own.
const MAIL = "---\nname: inbox\ndescription: Triage my email inbox with the gmail MCP\n---\nArchive newsletters.\n";
// A support inbox whose tools end in desk_ (zendesk_search) isn't the desk's either.
const SUPPORT =
  "---\nname: inbox\ndescription: Work my support inbox\n---\nFind the ticket with zendesk_search, then helpdesk_escalate it.\n";
const ALT_SKILL = SKILL.replace(/^---\nname: inbox\n/, "---\nname: inbox-desk\n");
const altSkill = () => join(home, ".claude", "skills", "inbox-desk", "SKILL.md");

test("another skill named inbox is the owner's: the desk's goes in inbox-desk, named so, and theirs stays as it is", async () => {
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: MCP } } }));
  write(join(".claude", "skills", "inbox", "SKILL.md"), SUPPORT);
  const s = runSync(status("claude-code", MCP));
  assert.deepEqual([s.skill.state, s.skill.path, s.needs], ["missing", altSkill(), "connect"]);
  assert.equal(s.note, "The skill is inbox-desk: your skill named inbox keeps its name");
  assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [], "the refresh never installs one");
  const c = await run(connect("claude-code", MCP));
  assert.deepEqual([c.mcp.connected, c.skill.state, c.needs], [true, "installed", null]);
  assert.equal(readFileSync(altSkill(), "utf8"), ALT_SKILL);
  assert.equal(readFileSync(claudeSkill(), "utf8"), SUPPORT);
  // Out of date there, it's refreshed there.
  writeFileSync(altSkill(), ALT_SKILL.replace("Inbox", "Old Desk"));
  assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [`refreshed the Inbox skill at ${altSkill()}`]);
  assert.equal(readFileSync(altSkill(), "utf8"), ALT_SKILL);
  // inbox-desk taken too: inbox-desk-2.
  write(join(".claude", "skills", "inbox", "SKILL.md"), MAIL);
  write(join(".claude", "skills", "inbox-desk", "SKILL.md"), MAIL.replace("name: inbox", "name: inbox-desk"));
  assert.equal(runSync(status("claude-code", MCP)).skill.path, join(home, ".claude", "skills", "inbox-desk-2", "SKILL.md"));
  // The copy from before the rename moves beside the owner's, so the agent keeps the desk's skill.
  rmSync(join(home, ".claude", "skills", "inbox-desk"), { recursive: true });
  write(join(".claude", "skills", "review-desk", "SKILL.md"), OLD_SKILL);
  const old = join(home, ".claude", "skills", "review-desk");
  assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [
    `moved the Inbox skill from ${old} to ${join(home, ".claude", "skills", "inbox-desk")}`,
  ]);
  assert.equal(readFileSync(claudeSkill(), "utf8"), MAIL);
  assert.equal(readFileSync(altSkill(), "utf8"), ALT_SKILL);
});

// A desk answering /health, as another desk does, on a port of its own; and a port nobody's on, as a gone desk's.
async function liveDesk(t: { after: (fn: () => void) => void }) {
  const s = createServer((req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, version: "0.0.0" }));
  });
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  t.after(() => {
    s.close();
  });
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/mcp`;
}
async function goneDesk() {
  const s = createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const port = (s.address() as AddressInfo).port;
  s.close();
  await once(s, "close");
  return `http://127.0.0.1:${port}/mcp`;
}
// A Claude Code that adds and removes user-scope servers in ~/.claude.json, saying each call.
function fakeClaude() {
  writeFileSync(
    join(bin, "claude"),
    `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const file = path.join(process.env.HOME, ".claude.json");
const [, sub, ...rest] = process.argv.slice(2);
fs.appendFileSync(path.join(process.env.HOME, "claude-calls"), process.argv.slice(2).join(" ") + "\\n");
const cfg = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
cfg.mcpServers ??= {};
if (sub === "add") cfg.mcpServers[rest.at(-2)] = { type: "http", url: rest.at(-1) };
if (sub === "remove") delete cfg.mcpServers[rest.at(-1)];
fs.writeFileSync(file, JSON.stringify(cfg));
`,
  );
  chmodSync(join(bin, "claude"), 0o755);
}
const claudeServers = () =>
  (JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")) as { mcpServers: Record<string, unknown> }).mcpServers;

test("a desk's inbox that no longer answers is left from a gone desk: Connect replaces it with this desk", posix, async () => {
  fakeClaude();
  const gone = await goneDesk();
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: gone }, other: {} } }));
  const s = await run(status("claude-code", MCP));
  const add = `claude mcp add --transport http --scope user inbox ${MCP}`;
  assert.deepEqual([s.mcp.connected, s.mcp.name, s.mcp.command], [false, "inbox", `claude mcp remove --scope user inbox && ${add}`]);
  assert.equal(s.note, `Connect replaces inbox (${gone}), left by a desk that isn't running`);
  const said: string[] = [];
  const c = await run(
    connect("claude-code", MCP, {
      log: (l) => {
        said.push(l);
      },
    }),
  );
  assert.deepEqual([c.mcp.connected, c.mcp.name, c.needs, c.note], [true, "inbox", null, null]);
  assert.deepEqual(calls(), ["mcp remove --scope user inbox", add.slice("claude ".length)]);
  assert.deepEqual(claudeServers(), { other: {}, inbox: { type: "http", url: MCP } });
  assert.deepEqual(said, [`replaced claude's MCP server inbox (${gone}), left by a desk that isn't running`]);
  // A gone desk's `inbox mcp` over stdio too.
  rmSync(join(home, "claude-calls"));
  const port = new URL(gone).port;
  write(
    ".claude.json",
    JSON.stringify({ mcpServers: { inbox: { command: "/opt/desk/bin/inbox", args: ["mcp"], env: { DESK_PORT: port } } } }),
  );
  await run(connect("claude-code", MCP));
  assert.deepEqual(calls(), ["mcp remove --scope user inbox", add.slice("claude ".length)]);
});

test("another desk that's running keeps inbox: this one is added as inbox-<port>, and counts as connected", posix, async (t) => {
  fakeClaude();
  const live = await liveDesk(t);
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: live } } }));
  const s = await run(status("claude-code", MCP));
  assert.deepEqual([s.mcp.connected, s.mcp.name, s.needs], [false, "inbox-47961", "connect"]);
  assert.equal(s.note, "Connects as inbox-47961: your other desk keeps inbox");
  const said: string[] = [];
  const c = await run(
    connect("claude-code", MCP, {
      log: (l) => {
        said.push(l);
      },
    }),
  );
  assert.deepEqual([c.mcp.connected, c.mcp.name, c.skill.state, c.needs], [true, "inbox-47961", "installed", null]);
  assert.equal(c.note, "Connected as inbox-47961: your other desk keeps inbox");
  assert.deepEqual(calls(), [`mcp add --transport http --scope user inbox-47961 ${MCP}`]);
  assert.deepEqual(claudeServers(), { inbox: { type: "http", url: live }, "inbox-47961": { type: "http", url: MCP } });
  assert.deepEqual(said, ["connected claude as inbox-47961: your other desk keeps inbox"]);
  // A second press, or a restart: nothing runs again.
  assert.deepEqual((await run(connect("claude-code", MCP))).mcp, c.mcp);
  assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), []);
  assert.equal(calls().length, 1);
  // inbox-47961 someone else's too: the next free name.
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: live }, "inbox-47961": { command: "x" } } }));
  assert.equal((await run(status("claude-code", MCP))).mcp.name, "inbox-47961-2");
});

test("a server of yours named inbox that isn't a desk stays: this desk is added as inbox-desk", posix, async () => {
  fakeClaude();
  const mail = { type: "stdio", command: "npx", args: ["-y", "gmail-mcp"] };
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: mail } }));
  const s = runSync(status("claude-code", MCP));
  assert.deepEqual([s.mcp.connected, s.mcp.name, s.needs], [false, "inbox-desk", "connect"]);
  assert.equal(s.note, "Connects as inbox-desk: your server named inbox (npx -y gmail-mcp) keeps its name");
  const c = await run(connect("claude-code", MCP));
  assert.deepEqual([c.mcp.connected, c.mcp.name, c.needs], [true, "inbox-desk", null]);
  assert.deepEqual(claudeServers(), { inbox: mail, "inbox-desk": { type: "http", url: MCP } });
  await run(connect("claude-code", MCP));
  assert.deepEqual(calls(), [`mcp add --transport http --scope user inbox-desk ${MCP}`], "a repeat connect runs nothing");
  // inbox-desk taken as well: inbox-<port>.
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: mail, "inbox-desk": mail } }));
  assert.equal(runSync(status("claude-code", MCP)).mcp.name, "inbox-47961");
  // Nothing says to rename or remove anything of yours.
  assert.ok(!JSON.stringify(runSync(status("claude-code", MCP))).includes("rename or remove"));
});

test("Codex beside another running desk, and OpenCode over a gone desk's inbox", posix, async (t) => {
  const live = await liveDesk(t);
  write(join(".codex", "config.toml"), `[mcp_servers.inbox]\nurl = "${live}"\n`);
  fake("codex", `printf '[mcp_servers.%s]\\nurl = "%s"\\n' "$3" "$5" >> "$HOME/.codex/config.toml"`);
  const x = await run(connect("codex", MCP));
  assert.equal(readFileSync(join(home, "codex-args"), "utf8"), `mcp\nadd\ninbox-47961\n--url\n${MCP}\n`);
  assert.deepEqual([x.mcp.connected, x.mcp.name, x.note], [true, "inbox-47961", "Connected as inbox-47961: your other desk keeps inbox"]);
  assert.match(readFileSync(join(home, ".codex", "config.toml"), "utf8"), new RegExp(`^\\[mcp_servers.inbox\\]\nurl = "${live}"\n`));

  const gone = await goneDesk();
  write(join(".config", "opencode", "opencode.json"), JSON.stringify({ mcp: { inbox: { type: "remote", url: gone } } }));
  // OpenCode's add replaces one of that name: nothing to remove first.
  fake("opencode", `printf '{"mcp":{"%s":{"type":"remote","url":"%s"}}}' "$3" "$5" > "$HOME/.config/opencode/opencode.json"`);
  const o = await run(connect("opencode", MCP));
  assert.equal(readFileSync(join(home, "opencode-args"), "utf8"), `mcp\nadd\ninbox\n--url\n${MCP}\n`);
  assert.deepEqual([o.mcp.connected, o.mcp.name, o.note], [true, "inbox", null]);
});

test(
  "another MCP server named inbox: the desk's stays review-desk, and the rename leaves theirs alone",
  { skip: process.platform === "win32" },
  async () => {
    before();
    const mail = { type: "stdio", command: "npx", args: ["-y", "gmail-mcp"] };
    write(".claude.json", JSON.stringify({ mcpServers: { "review-desk": { type: "http", url: MCP }, inbox: mail } }));
    assert.equal(runSync(status("claude-code", MCP)).mcp.connected, true, "its tools are there as review-desk");
    assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [
      `moved the Inbox skill from ${join(home, ".claude", "skills", "review-desk")} to ${join(home, ".claude", "skills", "inbox")}`,
      "kept claude's MCP server review-desk: inbox is another server's name there",
    ]);
    assert.equal(existsSync(join(home, "claude-calls")), false, "nothing was added or removed");
    assert.deepEqual(servers(), ["review-desk", "inbox"]);
    // A command that only ends in inbox mcp isn't the desk's: the desk's review-desk isn't removed for it.
    const helpdesk = { type: "stdio", command: "npx", args: ["-y", "@acme/helpdesk", "mcp"] };
    write(".claude.json", JSON.stringify({ mcpServers: { "review-desk": { type: "http", url: MCP }, inbox: helpdesk } }));
    assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [
      "kept claude's MCP server review-desk: inbox is another server's name there",
    ]);
    assert.equal(existsSync(join(home, "claude-calls")), false);
    assert.deepEqual(servers(), ["review-desk", "inbox"]);

    // The desk's own, by its URL on any loopback name, or as `inbox mcp` over stdio (bin/inbox, bin/inbox.cmd, or node on this
    // desk's src/cli.ts) aimed at its port; another port, or another program's mcp, isn't this desk.
    const cli = join(import.meta.dirname, "..", "src", "cli.ts");
    const at = { DESK_PORT: "47961" };
    const connected = (inbox: object) => {
      write(".claude.json", JSON.stringify({ mcpServers: { inbox } }));
      return serverName("claude-code", MCP) === "inbox";
    };
    for (const inbox of [
      { type: "http", url: "http://127.0.0.1:47961/mcp" },
      { type: "stdio", command: "/usr/local/bin/inbox", args: ["mcp"], env: at },
      { type: "stdio", command: String.raw`C:\Users\me\code\review-desk\bin\inbox.cmd`, args: ["mcp"], env: at },
      { type: "stdio", command: "/opt/homebrew/bin/node", args: ["--disable-warning=ExperimentalWarning", cli, "mcp"], env: at },
    ])
      assert.equal(connected(inbox), true, JSON.stringify(inbox));
    for (const inbox of [
      { type: "http", url: "http://localhost:47962/mcp" },
      { type: "stdio", command: "/usr/local/bin/inbox", args: ["mcp"], env: { DESK_PORT: "47962" } },
      { type: "stdio", command: "/usr/local/bin/inbox", args: ["mcp"] },
      { type: "stdio", command: "npx", args: ["-y", "@acme/helpdesk", "mcp"], env: at },
      { type: "stdio", command: "node", args: ["/elsewhere/src/cli.ts", "mcp"], env: at },
    ])
      assert.equal(connected(inbox), false, JSON.stringify(inbox));
    process.env.DESK_PORT = "47961";
    assert.equal(connected({ type: "stdio", command: "desk", args: ["mcp"] }), true, "no DESK_PORT of its own: the desk's");
  },
);

test("one agent's CLI failing doesn't hold up the other's renaming", { skip: process.platform === "win32" }, async () => {
  before();
  rmSync(join(bin, "claude"));
  write(join(".agents", "skills", "review-desk", "SKILL.md"), OLD_SKILL);
  write(join(".codex", "config.toml"), `[mcp_servers.review-desk]\nurl = "${MCP}"\n`);
  // A Codex whose config gains inbox on `mcp add` and loses review-desk on `mcp remove`.
  const toml = (...names: string[]) => names.map((n) => `[mcp_servers.${n}]\nurl = "${MCP}"\n`).join("");
  write("codex-add.toml", toml("review-desk", "inbox"));
  write("codex-remove.toml", toml("inbox"));
  fake("codex", `/bin/cp "$HOME/codex-$2.toml" "$HOME/.codex/config.toml"`);
  const skills = (agent: string) => join(home, agent, "skills");
  assert.deepEqual(await run(refreshSkills(join(home, ".inbox"), MCP)), [
    `moved the Inbox skill from ${join(skills(".claude"), "review-desk")} to ${join(skills(".claude"), "inbox")}`,
    `couldn't bring claude's Inbox skill and MCP server up to date: claude isn't on PATH. Run it yourself: claude mcp add --transport http --scope user inbox ${MCP}`,
    `moved the Inbox skill from ${join(skills(".agents"), "review-desk")} to ${join(skills(".agents"), "inbox")}`,
    "renamed codex's MCP server review-desk to inbox",
  ]);
  const codex = runSync(status("codex", MCP));
  assert.deepEqual([codex.mcp.connected, codex.skill.state], [true, "installed"]);
  assert.equal(readFileSync(join(home, ".codex", "config.toml"), "utf8"), toml("inbox"));
  assert.equal(runSync(status("claude-code", MCP)).mcp.connected, true, "claude keeps the old name's tools until the next try");
});

test(
  "MCP servers: what your Claude Code's config has, never a header's value; a check adds states and your connectors",
  posix,
  async () => {
    write(
      ".claude.json",
      JSON.stringify({
        mcpServers: {
          inbox: { type: "http", url: MCP },
          linear: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer s3cret" } },
          xcode: { command: "npx", args: ["-y", "xcodebuildmcp", "mcp"] },
        },
      }),
    );
    const v = mcpServers("claude-code", MCP);
    assert.equal(v.config, join(home, ".claude.json"));
    assert.deepEqual(
      v.servers.map((s) => [s.name, s.kind, s.target, s.headers, s.desk]),
      [
        ["inbox", "http", MCP, false, true],
        ["linear", "http", "https://mcp.linear.app/mcp", true, false],
        ["xcode", "stdio", "npx -y xcodebuildmcp mcp", false, false],
      ],
    );
    assert.ok(!JSON.stringify(v).includes("s3cret"));
    fake(
      "claude",
      `/bin/cat <<'EOF'
Checking MCP server health…

linear: https://mcp.linear.app/mcp (HTTP) - ✔ Connected
xcode: npx -y xcodebuildmcp mcp - ✘ Failed to connect — spawn npx ENOENT
claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ! Needs authentication
EOF`,
    );
    const c = await run(checkMcp("claude-code", MCP));
    assert.equal(c.checked, true);
    assert.deepEqual(
      c.servers.map((s) => [s.name, s.kind, s.status?.state ?? null]),
      [
        ["inbox", "http", null],
        ["linear", "http", "connected"],
        ["xcode", "stdio", "failed"],
        ["claude.ai Gmail", "connector", "needs-auth"],
      ],
    );
    assert.equal(c.servers[2]!.status!.detail, "Failed to connect — spawn npx ENOENT");
    assert.deepEqual(readFileSync(join(home, "claude-args"), "utf8").trim().split("\n"), ["mcp", "list"]);
    assert.deepEqual(parseMcpList("noise\nname: x - ? odd"), []);
  },
);

test("MCP servers: added and removed through your agent's CLI at user level; the desk's own and bad input are refused", posix, async () => {
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: MCP } } }));
  fake("claude", "");
  await run(addMcp("claude-code", MCP, { name: "gmail", url: "https://gmail.example/mcp", header: "Authorization: Bearer t" }));
  assert.deepEqual(readFileSync(join(home, "claude-args"), "utf8").trim().split("\n"), [
    "mcp",
    "add",
    "--transport",
    "http",
    "--scope",
    "user",
    "gmail",
    "https://gmail.example/mcp",
    "--header",
    "Authorization: Bearer t",
  ]);
  await run(addMcp("claude-code", MCP, { name: "xcode", command: ["npx", "-y", "xcodebuildmcp", "mcp"] }));
  assert.deepEqual(readFileSync(join(home, "claude-args"), "utf8").trim().split("\n"), [
    "mcp",
    "add",
    "--scope",
    "user",
    "xcode",
    "--",
    "npx",
    "-y",
    "xcodebuildmcp",
    "mcp",
  ]);
  const refused = async (e: Effect.Effect<unknown, { message: string }>) => (await failure(e)).message;
  assert.match(await refused(addMcp("claude-code", MCP, { name: "inbox", url: "https://x.example" })), /you have a server named inbox/);
  assert.match(await refused(addMcp("claude-code", MCP, { name: "a b", url: "https://x.example" })), /letters, digits/);
  assert.match(await refused(addMcp("claude-code", MCP, { name: "x", url: "ftp://x" })), /starts with https/);
  assert.match(await refused(addMcp("claude-code", MCP, { name: "x" })), /a URL or a command/);
  assert.match(await refused(addMcp("codex", MCP, { name: "x", url: "https://x.example", header: "A: b" })), /Codex keeps no header/);
  assert.match(await refused(removeMcp("claude-code", MCP, "inbox")), /this desk's own/);
  assert.match(await refused(removeMcp("claude-code", MCP, "nope")), /no server named nope/);
  write(".claude.json", JSON.stringify({ mcpServers: { inbox: { type: "http", url: MCP }, gmail: { type: "http", url: "https://g" } } }));
  await run(removeMcp("claude-code", MCP, "gmail"));
  assert.deepEqual(readFileSync(join(home, "claude-args"), "utf8").trim().split("\n"), ["mcp", "remove", "--scope", "user", "gmail"]);
  // A failing CLI says what to run yourself, never the header's value.
  fake("claude", "echo boom >&2; exit 1");
  const why = await refused(addMcp("claude-code", MCP, { name: "k", url: "https://k.example", header: "Authorization: Bearer t0p" }));
  assert.match(why, /Run it yourself: claude mcp add .* '<header>'/);
  assert.ok(!why.includes("t0p"));
  // OpenCode's CLI takes it as Name=value: still never in what it says.
  fake("opencode", "echo boom >&2; exit 1");
  const oc = await refused(addMcp("opencode", MCP, { name: "k", url: "https://k.example", header: "Authorization: Bearer t0p" }));
  assert.match(oc, /Run it yourself: opencode mcp add .* '?<header>'?/);
  assert.ok(!oc.includes("t0p"), oc);
});

// Claude Code keeps .claude.json in CLAUDE_CONFIG_DIR when it's set, so a scratch desk's runs read their own servers there.
test("your Claude Code's servers are read where CLAUDE_CONFIG_DIR keeps them", (c) => {
  const dir = join(home, "elsewhere");
  mkdirSync(dir);
  write(".claude.json", JSON.stringify({ mcpServers: { home: { type: "http", url: "https://home.example/mcp" } } }));
  writeFileSync(join(dir, ".claude.json"), JSON.stringify({ mcpServers: { tracker: { command: "node", args: ["tracker.ts"] } } }));
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  c.after(() => {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = was;
  });
  assert.deepEqual(yourServers(), { tracker: { command: "node", args: ["tracker.ts"] } });
  const view = mcpServers("claude-code", MCP);
  assert.deepEqual([view.config, view.servers.map((s) => s.name)], [join(dir, ".claude.json"), ["tracker"]]);
});

// Codex keeps config.toml in CODEX_HOME when it's set, as the coordinator's trust and the login check already read it.
test("your Codex's servers are read where CODEX_HOME keeps them", (c) => {
  const dir = join(home, "codex-elsewhere");
  mkdirSync(dir);
  write(join(".codex", "config.toml"), `[mcp_servers.home]\nurl = "https://home.example/mcp"\n`);
  writeFileSync(join(dir, "config.toml"), `[mcp_servers.tracker]\nurl = "https://tracker.example/mcp"\n`);
  const was = process.env.CODEX_HOME;
  process.env.CODEX_HOME = dir;
  c.after(() => {
    if (was === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = was;
  });
  const view = mcpServers("codex", MCP);
  assert.deepEqual([view.config, view.servers.map((s) => s.name)], [join(dir, "config.toml"), ["tracker"]]);
});

// Every harness has a check: Codex's `mcp list --json` sign-in states, OpenCode's `mcp list` with its colors and box lines.
test("MCP servers: Check connections runs Codex's and OpenCode's own lists too", posix, async () => {
  write(
    ".codex/config.toml",
    `[mcp_servers.linear]\nurl = "https://mcp.linear.app/mcp"\n[mcp_servers.sentry]\nurl = "https://mcp.sentry.dev/mcp"\n`,
  );
  write(
    "codex-list.json",
    JSON.stringify([
      {
        name: "linear",
        enabled: true,
        transport: { type: "streamable_http", url: "https://mcp.linear.app/mcp" },
        auth_status: "not_logged_in",
      },
      {
        name: "sentry",
        enabled: true,
        transport: { type: "streamable_http", url: "https://mcp.sentry.dev/mcp" },
        auth_status: "o_auth",
      },
    ]),
  );
  fake("codex", `/bin/cat "$HOME/codex-list.json"`);
  const c = await run(checkMcp("codex", MCP));
  assert.deepEqual(readFileSync(join(home, "codex-args"), "utf8").trim().split("\n"), ["mcp", "list", "--json"]);
  assert.deepEqual(
    c.servers.map((s) => [s.name, s.status?.state, s.status?.sign_in ?? null]),
    [
      ["linear", "needs-auth", "run `codex mcp login linear`"],
      ["sentry", "connected", null],
    ],
  );
  assert.equal(c.checked, true);
  write(
    ".config/opencode/opencode.json",
    JSON.stringify({
      mcp: {
        notion: { type: "remote", url: "https://mcp.notion.com/mcp" },
        x: { type: "remote", url: "https://x.test/mcp" },
      },
    }),
  );
  write(
    "oc-list.txt",
    "\x1b[0m\n┌  MCP Servers\n│\n●  ⚠ notion \x1b[90mneeds authentication\n│      \x1b[90mhttps://mcp.notion.com/mcp\n│\n●  ✗ x \x1b[90mfailed\n│      SSE error: 405\n│      \x1b[90mhttps://x.test/mcp\n│\n└  2 server(s)\n",
  );
  fake("opencode", `/bin/cat "$HOME/oc-list.txt"`);
  const o = await run(checkMcp("opencode", MCP));
  assert.deepEqual(readFileSync(join(home, "opencode-args"), "utf8").trim().split("\n"), ["mcp", "list"]);
  assert.deepEqual(
    o.servers.map((s) => [s.name, s.status?.state, s.status?.detail, s.status?.sign_in ?? null]),
    [
      ["notion", "needs-auth", "needs authentication", "run `opencode mcp auth notion`"],
      ["x", "failed", "SSE error: 405", null],
    ],
  );
  assert.deepEqual([mcpServers("codex", MCP).add, mcpServers("codex", MCP).header], ["codex mcp add", false]);
  assert.deepEqual([mcpServers("opencode", MCP).add, mcpServers("opencode", MCP).header], ["opencode mcp add", true]);
  assert.match(
    (await failure(addMcp("opencode", MCP, { name: "y", command: ["srv"] }))).message,
    /OpenCode adds a local server only in its config/,
  );
});
