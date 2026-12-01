// The coordinator's GitHub writes on a PR in Merging: a label on or off, a check run again. Through the desk, never gh.
import "./helpers/no-agent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { createApp } from "../src/server.ts";
import type { GitHubWriter } from "../src/github/write.ts";
import { DENY, OPENCODE_RULES, CODEX_RULES } from "../src/coordinator.ts";
import { myPr, reviewAsk, setup } from "./helpers/desk.ts";
import { refuseWrites } from "./helpers/writer.ts";
import { run, runSync } from "./helpers/run.ts";

function fakeWriter() {
  const calls: (string | number)[][] = [];
  const writer: GitHubWriter = {
    ...refuseWrites(),
    addLabel: (repo, n, name) => Effect.sync(() => void calls.push(["add", repo, n, name])),
    removeLabel: (repo, n, name) => Effect.sync(() => void calls.push(["remove", repo, n, name])),
    rerunJob: (repo, job) => Effect.sync(() => void calls.push(["job", repo, job])),
    rerequestCheck: (repo, check) => Effect.sync(() => void calls.push(["check", repo, check])),
  };
  return { writer, calls };
}

const post = (t: Awaited<ReturnType<typeof setup>>) => {
  const app = createApp(t.desk, 47823);
  return (p: string, body: unknown) =>
    app.request(`http://127.0.0.1:47823${p}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
};

test("inbox_label and inbox_rerun write to GitHub on a PR in Merging only, each logged", async (c) => {
  const w = fakeWriter();
  const t = await setup([reviewAsk(1), myPr(3, { ci: "red" }), myPr(4, { ci: "red" })], { desk: { writer: w.writer } });
  c.after(t.cleanup);
  await run(t.desk.sync());
  runSync(t.desk.act("web#3", "inflight"));
  const node = t.desk.snapshot().entries.get("acme/web#3")!.item.node_id;
  t.gh.checkLists.set(node, [
    { name: "backend", state: "failing", optional: false, url: "https://github.com/acme/web/actions/runs/7/job/42" },
    { name: "getsentry", state: "cancelled", optional: false, url: "https://github.com/acme/web/runs/99" },
    { name: "deploy", state: "failing", optional: false, url: "https://ci.example.com/x" },
    { name: "lint", state: "running", optional: false, url: "https://github.com/acme/web/actions/runs/7/job/43" },
  ]);
  const p = post(t);
  const at = (id: string, what: string) => `/api/inflight/${encodeURIComponent(id)}/${what}`;
  assert.equal((await p(at("acme/web#3", "label"), { name: "Trigger: getsentry tests" })).status, 200);
  assert.equal((await p(at("acme/web#3", "label"), { name: "wip", remove: true })).status, 200);
  assert.equal((await p(at("acme/web#3", "rerun"), { check: "backend" })).status, 200);
  assert.equal((await p(at("acme/web#3", "rerun"), { check: "getsentry" })).status, 200);
  assert.deepEqual(w.calls, [
    ["add", "acme/web", 3, "Trigger: getsentry tests"],
    ["remove", "acme/web", 3, "wip"],
    ["job", "acme/web", 42],
    ["check", "acme/web", 99],
  ]);
  const logged = t.desk.store.db.prepare("SELECT action FROM events WHERE item_id = ? AND undone = 1").all("acme/web#3");
  assert.deepEqual(
    logged.map((r) => r.action),
    ["add_label", "remove_label", "rerun", "rerun"],
    "each logged as a write",
  );
  // A status pointing elsewhere, a running check, a name it hasn't: refused, nothing sent.
  for (const check of ["deploy", "lint", "nope"]) assert.equal((await p(at("acme/web#3", "rerun"), { check })).status, 409, check);
  // Not in Merging: refused.
  assert.equal((await p(at("acme/web#4", "label"), { name: "x" })).status, 409);
  assert.equal((await p(at("acme/web#4", "rerun"), { check: "backend" })).status, 409);
  assert.equal(w.calls.length, 4);
});

test("every harness still denies the coordinator editing a PR's title or body, commenting and gh api", () => {
  for (const r of ["Bash(gh pr edit:*)", "Bash(gh pr comment:*)", "Bash(gh api:*)", "Bash(gh pr review:*)"]) assert.ok(DENY.includes(r), r);
  for (const r of ['["gh","pr","edit"]', '["gh","pr","comment"]', '["gh","api"]'])
    assert.ok(CODEX_RULES.includes(`prefix_rule(pattern = ${r}, decision = "forbidden")`), r);
  for (const r of ["gh pr edit *", "gh pr comment *", "gh api *"]) assert.equal(OPENCODE_RULES[r], "deny", r);
});

test("no harness's coordinator fence takes inbox_label or inbox_rerun away", () => {
  assert.ok(!DENY.some((r) => /inbox_(label|rerun)/.test(r)));
  assert.ok(!CODEX_RULES.includes("inbox_") && !Object.keys(OPENCODE_RULES).some((r) => r.includes("inbox_")));
});
