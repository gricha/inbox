// What's stuck comes to you: an agent that can't run with work waiting, and a PR in Merging ready to merge that nobody merges.
import "./helpers/no-agent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { myPr, setup } from "./helpers/desk.ts";
import { hoursAgo, NOW } from "./helpers/items.ts";
import { run, runSync } from "./helpers/run.ts";
import { coordinated } from "./helpers/coordinator.ts";
import { posix } from "./helpers/platform.ts";
import { until } from "./helpers/wait.ts";

const stuckRows = (t: Awaited<ReturnType<typeof coordinated>>) =>
  runSync(t.desk.queue())
    .notes.urgent.filter((n) => n.stuck)
    .map((n) => [n.text, n.stuck!.error]);

test("an agent that can't run with Merging news leads Urgent until a run succeeds, told once then reminded", posix, async (c) => {
  const t = await coordinated(c, { "notify.quiet": "" });
  t.fake.fail(true);
  runSync(t.desk.act("web#3", "inflight"));
  await until(() => runSync(t.desk.inflight()).coordinator.error === "Not logged in");
  assert.deepEqual(stuckRows(t), [["Merging is stuck: your agent can't run (1 PR waiting)", "Not logged in"]]);
  assert.equal(runSync(t.desk.status()).now, 1, "the tray counts it");
  assert.deepEqual(t.notes, ["Merging is stuck: your agent can't run (1 PR waiting): Not logged in"], "told once");
  t.desk.coordinator.flush();
  await t.desk.coordinator.flushing;
  t.desk.watchStuck();
  assert.equal(t.notes.length, 1, "not again soon after");
  t.setNow(new Date(NOW.getTime() + 3 * 3_600_000));
  t.desk.watchStuck();
  assert.equal(t.notes.at(-1), "Merging is stuck: your agent can't run (1 PR waiting): Not logged in", "reminded hours later");
  assert.equal(t.notes.length, 2);
  t.fake.fail(false);
  t.desk.coordinator.flush();
  await t.desk.coordinator.flushing;
  assert.deepEqual(stuckRows(t), [], "gone once it runs");
});

test("quiet hours hold back the stuck notification", posix, async (c) => {
  const t = await coordinated(c, { "notify.quiet": "00:00-23:59" });
  t.fake.fail(true);
  runSync(t.desk.act("web#3", "inflight"));
  await until(() => runSync(t.desk.inflight()).coordinator.error === "Not logged in");
  assert.equal(stuckRows(t).length, 1);
  assert.deepEqual(t.notes, []);
});

test("a PR in Merging ready to merge past 20 minutes comes back to you with why; a younger one stays", async (c) => {
  const ready = {
    ci: "green" as const,
    mergeable: "clean" as const,
    reviews: [{ author: "marco", author_bot: false, trusted: true, state: "approved" as const, at: hoursAgo(1), commit: "c1" }],
  };
  const t = await setup([myPr(3, ready), myPr(4, ready)]);
  c.after(t.cleanup);
  await run(t.desk.sync());
  runSync(t.desk.act("web#3", "inflight"));
  t.desk.handBackStuckReady();
  t.setNow(new Date(NOW.getTime() + 10 * 60_000));
  runSync(t.desk.act("web#4", "inflight"));
  t.desk.handBackStuckReady();
  t.setNow(new Date(NOW.getTime() + 2 * 3_600_000));
  t.desk.handBackStuckReady();
  const urgent = runSync(t.desk.queue()).inbox.urgent.map((x) => [x.id, x.reason]);
  assert.deepEqual(urgent, [
    ["acme/web#3", "handed back: ready to merge for 2h, the coordinator hasn't merged it"],
    ["acme/web#4", "handed back: ready to merge for 1h, the coordinator hasn't merged it"],
  ]);
  const t2 = await setup([myPr(5, ready)]);
  c.after(t2.cleanup);
  await run(t2.desk.sync());
  runSync(t2.desk.act("web#5", "inflight"));
  t2.desk.handBackStuckReady();
  t2.setNow(new Date(NOW.getTime() + 10 * 60_000));
  t2.desk.handBackStuckReady();
  assert.deepEqual(
    runSync(t2.desk.inflight()).rows.map((r) => [r.card.id, r.waits_on]),
    [["acme/web#5", "ready to merge"]],
    "younger: stays",
  );
  assert.deepEqual(runSync(t2.desk.queue()).inbox.urgent, []);
});
