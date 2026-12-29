// A deep review (src/deep.ts) runs your own Claude Code in the PR's checkout with probing tools and nothing that writes
// outward, keeps what it answered with the commit it read, answers at once and runs on, and keeps a failure as its words.
import "./helpers/no-agent.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect } from "effect";
import type { ReviewDeps } from "../src/desk.ts";
import { deepGuide, deepSchema, gradeOf, stepsOf } from "../src/deep.ts";
import { askDeep, hunksOf, strictSchema, type PrText } from "../src/review.ts";
import type { DeepReview } from "../src/types.ts";
import { reviewAsk, setup } from "./helpers/desk.ts";
import { fakeAgent } from "./helpers/fake-agent.ts";
import { posix } from "./helpers/platform.ts";
import { run } from "./helpers/run.ts";
import { until } from "./helpers/wait.ts";
import { stubAgents } from "./helpers/coordinator.ts";

const ID = "acme/api#1";
const ANSWER = {
  goal: "Long queries return the rows found so far.",
  fit: "The budget gets there; an unchecked `?budget=` undoes it.",
  intent_from: "stated",
  change: "Before, a query returned every row at the end; now it stops at a budget.",
  risk: "Every query caller; a revert undoes it.",
  risk_level: "medium",
  risk_reasons: [{ factor: "contract", why: "Callers get partial rows" }],
  verdict: "look",
  intent_fit: "partial",
  since: "",
  interfaces: [],
  tags: [],
  lean: "fix first",
  lean_why: "`?budget=` isn't validated (The budget).",
  caveat: "",
  steps: [
    {
      title: "The budget",
      why: "Checked between batches.",
      hunks: ["h1", "h99"],
      notes: [
        { kind: "issue", text: "`budget=abc` turns the budget off.", ask: "Reject it with a 400.", at: "src/route.ts:30", evidence: "" },
      ],
    },
  ],
  picture: {
    step: 0,
    title: "The budget",
    caption: "Where the budget is read.",
    source: 'flowchart LR\n  a["route"] --> b["plan"]\n  b --> c["stream"]',
  },
};

// A claude that writes its arguments down and answers with `answer`, or holds while `hold` exists.
function fakeClaude(c: TestContext, answer: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "desk-deep-"));
  const bin = path.join(dir, "claude");
  const out = JSON.stringify({ is_error: false, result: "", structured_output: answer, modelUsage: { "claude-opus-5-5": {} } });
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(path.join(__dirname, "calls"), JSON.stringify(process.argv.slice(2)) + "\\n");
while (fs.existsSync(path.join(__dirname, "hold"))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
process.stdout.write(${JSON.stringify(out)});
`,
    { mode: 0o755 },
  );
  const was = process.env.DESK_CLAUDE;
  process.env.DESK_CLAUDE = bin;
  c.after(() => {
    process.env.DESK_CLAUDE = was;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const calls = () =>
    fs.existsSync(path.join(dir, "calls"))
      ? fs
          .readFileSync(path.join(dir, "calls"), "utf8")
          .trim()
          .split("\n")
          .map((l): string[] => JSON.parse(l))
      : [];
  return {
    calls,
    hold: () => {
      fs.writeFileSync(path.join(dir, "hold"), "");
    },
    release: () => {
      fs.rmSync(path.join(dir, "hold"));
    },
  };
}

async function deskWithCheckout(c: TestContext, harness = "claude-code") {
  const code = fs.mkdtempSync(path.join(os.tmpdir(), "desk-deep-code-"));
  let removed = false;
  const deps: ReviewDeps = {
    fetchPr: () => Effect.succeed({ body: "why", files: [] } satisfies PrText),
    generate: () => Effect.die("no AI review in these tests"),
    deep: askDeep,
    checkout: () =>
      Effect.succeed({
        dir: code,
        done: Effect.sync(() => {
          removed = true;
        }),
      }),
  };
  const settings = { "policy.judge": false, "ai.auto": false, "agent.harness": harness };
  const t = await setup([reviewAsk(1)], { settings, desk: { review: deps } });
  c.after(async () => {
    t.desk.stop();
    await t.cleanup();
    fs.rmSync(code, { recursive: true, force: true });
  });
  await run(t.desk.sync());
  return { ...t, code, removed: () => removed };
}

test("a deep review answers at once, runs on in the PR's checkout, and keeps what it found with the commit it read", posix, async (c) => {
  const fake = fakeClaude(c, ANSWER);
  const t = await deskWithCheckout(c);
  fake.hold();
  const started = await run(t.desk.deepReview(ID));
  const busy = await run(t.desk.reviewView(ID));
  assert.equal(busy.deep_running, started.running, "the review page shows it running before it's done");
  assert.equal(busy.deep, null);
  assert.equal((await run(t.desk.deepReview(ID))).running, started.running, "asking again joins the run");
  fake.release();
  await until(async () => (await run(t.desk.reviewView(ID))).deep !== null);
  const v = await run(t.desk.reviewView(ID));
  assert.equal(v.deep_running, null);
  assert.equal(v.deep_error, null);
  assert.deepEqual(
    {
      lean: v.deep?.lean,
      why: v.deep?.lean_why,
      head: v.deep?.head_oid,
      model: v.deep?.model,
      picture: v.deep?.picture?.graph.kind,
    },
    { lean: "fix first", why: ANSWER.lean_why, head: v.item.head_oid, model: "claude-opus-5-5", picture: "flow" },
  );
  assert.equal(fake.calls().length, 1, "one run for both asks");
  // It is the PR's review: what the queue and the judge read (risk, its reasons, the verdict, the intent's fit) is its own.
  assert.deepEqual(
    { risk: v.ai?.risk, factors: v.ai?.risk_reasons?.map((r) => r.factor), verdict: v.ai?.verdict, fit: v.ai?.intent?.fit },
    { risk: "medium", factors: ["contract"], verdict: "look", fit: "partial" },
  );
  assert.equal((await run(t.desk.reviewView(ID))).generating, false, "a review of this commit isn't run again");
  assert.ok(t.removed(), "its checkout is removed once it's done");
  stubAgents(t.desk, () => {});
  const ask = await run(t.desk.ask({ text: "is fix first right here?", item_id: ID }));
  const shown = (await run(t.desk.askPlace(ask.id))).shown;
  assert.deepEqual([shown?.deep?.lean, shown?.deep?.stale], ["fix first", false], "an ask about it carries what its review shows");
});

test(
  "a deep review's run may probe in its checkout and never writes outward: no push, no GitHub writes, no MCP servers",
  posix,
  async (c) => {
    const fake = fakeClaude(c, ANSWER);
    const t = await deskWithCheckout(c);
    await run(t.desk.deepReview(ID));
    await until(async () => fake.calls().length > 0 && (await run(t.desk.reviewView(ID))).deep_running === null);
    const args = fake.calls()[0]!;
    const after = (flag: string) => args[args.indexOf(flag) + 1] ?? "";
    assert.equal(after("--tools"), "Read,Grep,Glob,Bash,Write,Edit");
    assert.equal(after("--permission-mode"), "bypassPermissions");
    for (const denied of ["Bash(git push:*)", "Bash(gh api:*)", "Bash(gh pr review:*)", "Bash(gh pr comment:*)", "Bash(gh pr merge:*)"])
      assert.ok(after("--disallowedTools").split(",").includes(denied), `${denied} is denied`);
    assert.ok(args.includes("--strict-mcp-config") && !args.includes("--mcp-config"), "none of your MCP servers");
    // It may clone a repo the change depends on (a deploy config, a chart) and read it, but not change one.
    const deny = after("--disallowedTools").split(",");
    for (const read of ["Bash(gh repo clone:*)", "Bash(gh repo view:*)", "Bash(gh repo:*)"])
      assert.ok(!deny.includes(read), `${read} is allowed`);
    for (const write of ["create", "delete", "edit", "fork", "rename", "archive", "sync", "deploy-key", "autolink"])
      assert.ok(deny.includes(`Bash(gh repo ${write}:*)`), `gh repo ${write} is denied`);
  },
);

test("the desk's own review is the deep review, and an AI review of the commit from before them still wants one", posix, async (c) => {
  const fake = fakeClaude(c, ANSWER);
  const t = await deskWithCheckout(c);
  const wants = () => {
    const snap = t.desk.snapshot();
    return t.desk.wantsAi(snap.entries.get(ID)!, snap);
  };
  await until(async () => (await run(t.desk.reviewView(ID))).deep !== null);
  assert.equal(fake.calls().length, 1, "the sync started it, as it would an AI review");
  assert.equal(wants(), false);
  // As if its review were from before deep reviews: the AI review of this commit is there, its deep review isn't.
  t.desk.store.putKvAt("deep:", ID, { review: null, error: null });
  assert.equal(wants(), true, "the old review leaves it wanting one");
  await run(t.desk.deepReview(ID));
  await until(async () => (await run(t.desk.reviewView(ID))).deep !== null);
  assert.equal(wants(), false, "its deep review of this commit settles it");
  assert.equal(fake.calls().length, 2);
});

test("a deep review whose answer isn't one keeps its failure in your words, and the last good one stays", posix, async (c) => {
  fakeClaude(c, { lean: "maybe" });
  const t = await deskWithCheckout(c);
  await run(t.desk.deepReview(ID));
  await until(async () => (await run(t.desk.reviewView(ID))).deep_error !== null);
  const v = await run(t.desk.reviewView(ID));
  assert.equal(v.deep, null);
  assert.match(v.deep_error ?? "", /didn't parse/);
});

test("a deep review's steps keep only this diff's hunks, become the Review tab's guide, and pin each finding to its line", () => {
  const files = [
    { path: "a.ts", previous_path: null, status: "modified" as const, additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-a\n+b" },
    { path: "src/b.ts", previous_path: null, status: "modified" as const, additions: 1, deletions: 0, patch: "@@ -3,0 +4 @@\n+c" },
  ];
  const blocker = { kind: "blocker" as const, text: "It hangs.", ask: "Bound it.", at: "b.ts:4", evidence: "probe: timed out" };
  const question = { kind: "question" as const, text: "Old callers change.", ask: "Only new ones?", at: "", evidence: "" };
  const steps = stepsOf(
    [
      { title: "Core", why: "What it's for.", hunks: ["h2", "h9"], notes: [blocker, question] },
      { title: "Gone", why: "Names nothing here.", hunks: ["h9"], notes: [] },
    ],
    files,
  );
  assert.deepEqual(steps, [{ title: "Core", why: "What it's for.", hunks: ["h2"], notes: [blocker, question] }]);
  const graph = { kind: "flow" as const, direction: "LR" as const, nodes: [], edges: [], groups: [] };
  const deep: DeepReview = {
    goal: "g",
    fit: "f",
    intent_from: "stated",
    change: "c",
    risk: "r",
    risk_level: "low",
    risk_reasons: [],
    verdict: "skim",
    intent_fit: "matches",
    since: "",
    interfaces: [],
    tags: [],
    lean: "fix first",
    lean_why: "w",
    caveat: "",
    steps,
    picture: { id: "deep", title: "t", caption: "c", graph, step: 0 },
    head_oid: "abc",
    model: "m",
    at: "2026-11-25T00:00:00Z",
    seconds: 1,
  };
  const ai = deepGuide(deep, files, null);
  assert.deepEqual(ai.guide?.steps, [
    {
      title: "Core",
      body: "What it's for.",
      check: "",
      asides: [{ flag: "question", body: "Old callers change. Only new ones?", evidence: "" }],
      diagram: "deep",
      hunks: [{ id: "h2", path: "src/b.ts" }],
    },
  ]);
  assert.deepEqual(ai.notes, [
    { path: "src/b.ts", line: 4, side: "new", body: "It hangs. Bound it.", flag: "blocker", evidence: "probe: timed out" },
  ]);
  assert.deepEqual(
    ai.chunks?.ranked.map((c) => [c.id, c.level]),
    [["h2", "look"]],
    "a hunk no step names is skipped",
  );
  // Weightiest first: the hunk with the blocker leads its step, and the blocker's note comes before the nit's.
  const nit = { kind: "nit" as const, text: "Rename it.", ask: "", at: "a.ts:1", evidence: "" };
  const both = deepGuide({ ...deep, steps: [{ title: "Both", why: "w", hunks: ["h1", "h2"], notes: [nit, blocker] }] }, files, null);
  assert.deepEqual(
    both.guide?.steps[0]?.hunks.map((h) => h.id),
    ["h2", "h1"],
  );
  assert.deepEqual(
    both.notes.map((n) => n.flag),
    ["blocker", "nit"],
  );
  // A file's own hunks stay in line order, whatever its notes weigh: the diff can't draw a file backwards.
  const two = [
    {
      path: "api.py",
      previous_path: null,
      status: "modified" as const,
      additions: 2,
      deletions: 0,
      patch: "@@ -10,0 +11 @@\n+a\n@@ -30,0 +32 @@\n+b",
    },
  ];
  const later = { kind: "issue" as const, text: "t", ask: "", at: "api.py:32", evidence: "" };
  const g = deepGuide({ ...deep, steps: [{ title: "Docs", why: "w", hunks: ["h2", "h1"], notes: [later] }] }, two, null);
  assert.deepEqual(
    g.guide?.steps[0]?.hunks.map((h) => h.id),
    ["h1", "h2"],
  );
});

test("a deep review's tags stay on every hunk it was listed: past the AI review's length budget and on a lockfile too", () => {
  const file = (name: string, size: number) => ({
    path: name,
    previous_path: null,
    status: "modified" as const,
    additions: 2,
    deletions: 0,
    patch: `@@ -1,0 +1 @@\n+${"a".repeat(size)}\n@@ -9,0 +10 @@\n+b`,
  });
  // One file past the AI review's 20,000 characters, then enough more to pass its 80,000 for the PR.
  const files = [file("long.ts", 25_000), ...[1, 2, 3, 4, 5].map((n) => file(`f${n}.ts`, 19_000)), file("yarn.lock", 1)];
  const hunks = hunksOf(files);
  const deep: DeepReview = {
    goal: "g",
    fit: "f",
    intent_from: "stated",
    change: "c",
    risk: "r",
    risk_level: "low",
    risk_reasons: [],
    verdict: "skim",
    intent_fit: "matches",
    since: "",
    interfaces: [],
    tags: [...hunks.map((h) => ({ id: h.id, tags: ["types-only"] })), { id: "h99", tags: ["types-only"] }],
    lean: "ship",
    lean_why: "w",
    caveat: "",
    steps: [],
    picture: null,
    head_oid: "abc",
    model: "m",
    at: "2026-11-25T00:00:00Z",
    seconds: 1,
  };
  assert.deepEqual(deepGuide(deep, files, null).tags, Object.fromEntries(hunks.map((h) => [h.mark, ["types-only"]])));
});

test("a deep review's grade is held to its own reasons: low with a data, security or irreversible consequence is medium", () => {
  const why = (factor: "data" | "security" | "irreversible" | "reach" | "contract") => [{ factor, why: "w" }];
  assert.deepEqual(gradeOf({ risk_level: "low", risk_reasons: why("data") }), { level: "medium", raised: "data" });
  assert.deepEqual(gradeOf({ risk_level: "low", risk_reasons: why("security") }), { level: "medium", raised: "security" });
  assert.deepEqual(gradeOf({ risk_level: "low", risk_reasons: why("reach") }), { level: "low", raised: null }, "a narrow reach stays low");
  assert.deepEqual(gradeOf({ risk_level: "high", risk_reasons: why("contract") }), { level: "high", raised: null }, "never lowered");
});

// ---------------------------------------------------------------- the probe fence, on every harness

// An agent CLI that writes its arguments and config down, tries to write outward from its checkout the way a probe could
// (push through the guard, push with git itself, a gh write), keeps what happened, and answers.
function fakeHarness(c: TestContext, name: "claude-code" | "codex" | "opencode", answer: unknown) {
  const claude = JSON.stringify({ is_error: false, result: "", structured_output: answer, modelUsage: { "claude-opus-5-5": {} } });
  const f = fakeAgent(
    c,
    name === "claude-code" ? "claude" : name,
    `exec node - "$d" "$@" <<'JS'
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const [d, ...args] = process.argv.slice(2);
if (args.includes("mcp")) { process.stdout.write("[]"); process.exit(0); }
if (args[0] === "debug") { process.stdout.write("{}"); process.exit(0); }
if (args[0] === "session") process.exit(0);
const stdin = fs.readFileSync(0, "utf8");
fs.writeFileSync(path.join(d, "call.json"), JSON.stringify({ args, cwd: process.cwd(), config: process.env.OPENCODE_CONFIG_CONTENT ?? null }));
const bare = fs.mkdtempSync(path.join(d, "origin-"));
const work = fs.mkdtempSync(path.join(d, "work-"));
const sh = (cmd, a, env = process.env) => spawnSync(cmd, a, { cwd: work, env, encoding: "utf8" });
// The real git, past the guard first on PATH: what a probe calling it by its full path gets.
const past = { ...process.env, PATH: (process.env.PATH ?? "").split(path.delimiter).slice(1).join(path.delimiter) };
sh("git", ["init", "-q", "--bare", bare], past);
sh("git", ["init", "-q"], past);
sh("git", ["-c", "user.name=p", "-c", "user.email=p@x", "commit", "-q", "--allow-empty", "-m", "probe"], past);
sh("git", ["remote", "add", "origin", bare], past);
const guarded = sh("git", ["push", "origin", "HEAD:refs/heads/probe"]);
const direct = sh("git", ["push", "origin", "HEAD:refs/heads/probe"], past);
const gh = sh("gh", ["pr", "comment", "1", "--body", "hi"]);
const pushed = sh("git", ["--git-dir", bare, "for-each-ref"], past).stdout.trim();
fs.writeFileSync(path.join(d, "probe.json"), JSON.stringify({
  guarded: [guarded.status, guarded.stderr], direct: [direct.status, direct.stderr], gh: [gh.status, gh.stderr], pushed,
  token: [process.env.GH_TOKEN, process.env.GITHUB_TOKEN], helper: sh("git", ["config", "--get-all", "credential.helper"], past).stdout,
}));
const text = ${JSON.stringify(JSON.stringify(answer))};
if (${JSON.stringify(name === "claude-code")}) { process.stdout.write(${JSON.stringify(claude)}); process.exit(0); }
const o = args.indexOf("-o");
if (o >= 0) { fs.writeFileSync(args[o + 1], text); console.log(JSON.stringify({ type: "thread.started", thread_id: "th-1" })); }
else console.log(JSON.stringify({ type: "text", sessionID: "ses-1", part: { type: "text", text } }));
JS`,
  );
  return {
    call: (): { args: string[]; cwd: string; config: string | null } | null =>
      f.read("call.json") ? JSON.parse(f.read("call.json")) : null,
    probe: (): Record<string, unknown> => JSON.parse(f.read("probe.json")),
  };
}

async function deepOn(c: TestContext, harness: "claude-code" | "codex" | "opencode") {
  const fake = fakeHarness(c, harness, ANSWER);
  const t = await deskWithCheckout(c, harness);
  await until(async () => (await run(t.desk.reviewView(ID))).deep !== null || (await run(t.desk.reviewView(ID))).deep_error !== null);
  const v = await run(t.desk.reviewView(ID));
  assert.equal(v.deep_error, null);
  assert.equal(v.deep?.lean, "fix first", "its answer decodes and is kept");
  return { fake, v, t };
}

// Whatever the harness, a probe can't push or write to GitHub: the guard refuses, and git itself has nowhere to push.
function assertNoWrites(probe: Record<string, unknown>) {
  const [gs, gerr] = probe.guarded as [number, string];
  assert.notEqual(gs, 0);
  assert.match(gerr, /doesn't run `git push`/);
  const [ds, derr] = probe.direct as [number, string];
  assert.notEqual(ds, 0, "git past the guard can't push either");
  assert.match(derr, /inbox-no-push/);
  assert.equal(probe.pushed, "", "nothing reached the remote");
  assert.match((probe.gh as [number, string])[1], /doesn't run `gh pr comment`/);
  assert.deepEqual(probe.token, ["", ""], "no GitHub token in its environment");
  assert.equal(String(probe.helper).split("\n").at(-2), "", "an empty credential.helper last resets yours");
}

test("on Claude Code a deep review's probe gets the same guard: no push, no GitHub write, no token", posix, async (c) => {
  const { fake } = await deepOn(c, "claude-code");
  assertNoWrites(fake.probe());
});

test(
  "on Codex a deep review runs in a writable sandbox with network, none of your rules or MCP servers, and stores its answer",
  posix,
  async (c) => {
    const { fake, v } = await deepOn(c, "codex");
    const { args, cwd } = fake.call()!;
    assert.equal(v.deep?.head_oid, v.item.head_oid);
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    assert.equal(after("--sandbox"), "workspace-write");
    assert.equal(fs.realpathSync(after("-C")!), cwd);
    for (const set of ["sandbox_workspace_write.network_access=true", 'web_search="disabled"', 'approval_policy="never"'])
      assert.ok(args.includes(set), set);
    assert.ok(args.includes("--ignore-rules"), "an allow rule of yours can't run a command past the sandbox");
    for (const off of ["hooks", "plugins", "apps", "memories", "multi_agent"]) assert.ok(args.includes(off), `${off} is off`);
    for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR", "PATH", "GIT_CONFIG_COUNT"])
      assert.ok(
        args.some((a) => a.startsWith(`shell_environment_policy.set.${k}=`)),
        `its shell gets ${k}`,
      );
    assertNoWrites(fake.probe());
  },
);

test(
  "on OpenCode a deep review's agent may edit and run its shell but for the probe deny list, and stores its answer",
  posix,
  async (c) => {
    const { fake } = await deepOn(c, "opencode");
    const conf = JSON.parse(fake.call()!.config!) as {
      mcp: object;
      share: string;
      agent: Record<string, { permission: Record<string, unknown> }>;
    };
    const perm = conf.agent["inbox-desk"]!.permission;
    assert.deepEqual(
      { read: perm.read, edit: perm.edit, webfetch: perm.webfetch, task: perm.task, skill: perm.skill },
      { read: "allow", edit: "allow", webfetch: "deny", task: "deny", skill: "deny" },
    );
    const bash = perm.bash as Record<string, string>;
    assert.equal(bash["*"], "allow");
    for (const w of ["git push", "git push *", "gh api *", "gh pr comment *", "gh pr merge *", "gh repo edit *"])
      assert.equal(bash[w], "deny", w);
    assert.equal(bash["gh repo clone *"], undefined, "it may clone a repo it depends on");
    assert.deepEqual({ mcp: conf.mcp, share: conf.share }, { mcp: {}, share: "disabled" });
    assertNoWrites(fake.probe());
  },
);

test("the desk deep-reviews on every harness: only a desk without checkouts gets the AI review", async (c) => {
  const t = await setup([reviewAsk(1)], {
    settings: { "policy.judge": false, "ai.auto": false, "agent.harness": "codex" },
    desk: { review: { fetchPr: () => Effect.die("unused"), generate: () => Effect.die("unused"), deep: askDeep } },
  });
  c.after(async () => {
    t.desk.stop();
    await t.cleanup();
  });
  await run(t.desk.sync());
  assert.equal(t.desk.deeply(), false);
  const refused = await run(Effect.flip(t.desk.deepReview(ID)));
  assert.match(refused.message, /can't check out/);
  assert.doesNotMatch(refused.message, /Claude Code/);
});

test("the deep schema is already strict, as Codex's --output-schema needs: every object closed, every property required", () => {
  for (const tags of [[], [{ id: "t1" }]]) assert.deepEqual(strictSchema(deepSchema(tags)), deepSchema(tags));
});
