// Word that what you left to your agent or the desk is done: a PR you handed off for merge merging is a notification, and the
// test notification goes the same way.
import "./helpers/no-agent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { myPr, setup } from "./helpers/desk.ts";
import { NOW } from "./helpers/items.ts";
import { run, runSync } from "./helpers/run.ts";

const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

test("a PR you handed off for merge merging is a notification; one you didn't hand off isn't", async (c) => {
  const t = await setup([myPr(1), myPr(2)], { settings: { "policy.judge": false, "notify.quiet": "" } });
  c.after(t.cleanup);
  await run(t.desk.sync());
  runSync(t.desk.act("acme/web#1", "inflight"));
  t.notes.length = 0;
  for (const n of [1, 2]) {
    const it = t.gh.items.get(`acme/web#${n}`)!;
    t.gh.items.set(it.id, { ...it, state: "merged", merged_by: "me", closed_at: later(1), updated_at: later(1) });
  }
  t.setNow(new Date(later(2)));
  await run(t.desk.sync());
  assert.deepEqual(
    t.notes.filter((b) => b.includes("web#")),
    [`web#1 · ${t.gh.items.get("acme/web#1")!.title}`],
  );
});

test("a test notification goes now, quiet hours or not, and says how many apps show it", async (c) => {
  const t = await setup([], { settings: { "notify.quiet": "00:00-23:59" } });
  c.after(t.cleanup);
  assert.deepEqual(t.desk.testNotify(), { apps: 0 }, "no app follows it: the desk's own notifier shows it");
  const got: string[] = [];
  const off = t.desk.onNotify((_title, body) => {
    got.push(body);
  });
  assert.deepEqual(t.desk.testNotify(), { apps: 1 });
  off();
  assert.deepEqual(got, ["Notifications from your desk show here."]);
  assert.deepEqual(t.notes, ["Notifications from your desk show here."], "the first went to the desk's own notifier");
});
