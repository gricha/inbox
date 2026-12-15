import "./helpers/no-agent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import type { ReviewDeps } from "../src/desk.ts";
import type { AiReview, Card, Item, ReviewFile } from "../src/types.ts";
import { parseReview } from "../src/review.ts";
import { QUIET, reviewAsk, setup } from "./helpers/desk.ts";
import { run, runSync } from "./helpers/run.ts";
import { until } from "./helpers/wait.ts";

const API = "acme/api#1";
const WEB = "acme/web#2";
const FILES: Record<string, ReviewFile[]> = {
  [API]: [
    {
      path: "src/model.ts",
      previous_path: null,
      status: "modified",
      additions: 1,
      deletions: 0,
      patch: "@@\n+export const model = pick();",
    },
  ],
  [WEB]: [{ path: "src/chat.ts", previous_path: null, status: "modified", additions: 1, deletions: 0, patch: "@@\n+send({ model });" }],
};
const DESIGN = {
  title: "Pick the chat model",
  problem: "Every chat uses one model.",
  approach: "The API picks it and the web sends it.",
  decisions: [],
  contracts: [
    {
      name: "model",
      kind: "schema",
      defined_in: "api#1",
      used_in: ["web#2"],
      path: "src/model.ts",
      quote: "export const model = pick();",
      holds: true,
      concern: "",
    },
  ],
  rollout: [{ refs: ["api#1", "web#2"], why: "both at once" }],
  parts: [{ ref: "api#1", role: "core", does: "Picks the model" }],
  review_order: ["api#1", "web#2"],
  concerns: [],
  questions: [{ ask: "Which default?", checked: "neither PR's description nor its config says" }],
  diagrams: [],
};

// `fixed`: what the agent answers when the desk sends its first answer back (`said`), as the same conversation would.
async function projectDesk(design: () => Effect.Effect<unknown>, more: Item[] = [], fixed?: unknown) {
  const asked: string[] = [];
  const said: string[] = [];
  const review: ReviewDeps = {
    fetchPr: (item) => Effect.succeed({ body: item.body ?? "", files: FILES[item.id] ?? [] }),
    generate: () => Effect.die("no AI review in these tests"),
    design: (prompt, _dir, _schema, _agent, _runs, again) =>
      design().pipe(
        Effect.map((answer) => {
          asked.push(prompt);
          const back = fixed === undefined ? null : (again?.(answer) ?? null);
          if (back === null) return { answer, model: "claude-opus-5-5", usage: [] };
          said.push(back);
          return { answer: fixed, model: "claude-opus-5-5", usage: [], again: { said: back, failed: null } };
        }),
      ),
  };
  const t = await setup(
    [
      reviewAsk(1, { links: [WEB], requires: [WEB], body: "Needs acme/web#2", created_at: "2026-10-20T00:00:00Z" }),
      reviewAsk(2, { repo: "acme/web", links: [], created_at: "2026-10-21T00:00:00Z" }),
      ...more,
    ],
    { settings: QUIET, desk: { review } },
  );
  await run(t.desk.sync());
  return { ...t, asked, said };
}
const cards = (t: Awaited<ReturnType<typeof projectDesk>>): Card[] => Object.values(runSync(t.desk.queue()).sections).flat();

test("a project across repos is one row, its view starts its design, and your mark on it lasts until a PR joins", async (tc) => {
  const t = await projectDesk(() => Effect.succeed(DESIGN));
  tc.after(t.cleanup);

  const [row, ...rest] = cards(t).filter((c) => c.id === API || c.id === WEB);
  assert.equal(rest.length, 0, "one row for both");
  const { rows, ...ref } = row!.project!;
  assert.deepEqual(
    rows?.map((c) => [c.id, c.project?.id]),
    [[row!.id === API ? WEB : API, API]],
    "its row carries the PR it stands for, to open under it",
  );
  assert.deepEqual(ref, {
    id: API,
    title: "Change 1",
    open: 2,
    size: 2,
    repos: 2,
    folded: [row!.id === API ? WEB : API],
  });
  const signals = (await run(t.desk.item(WEB))).signals.pr;
  assert.deepEqual([signals.project, signals.project_prs, signals.project_repos], [API, 2, 2]);

  const first = await run(t.desk.projectView(WEB));
  assert.equal(first.design_running !== null || first.design !== null, true, "opening it starts its design");
  await until(async () => (await run(t.desk.projectView(`inbox://project/acme/api/1`))).design !== null);
  const v = await run(t.desk.projectView(API));
  assert.equal(v.title, "Pick the chat model");
  assert.deepEqual(
    v.members.map((m) => [m.id, m.role ?? null, m.step]),
    [
      [WEB, null, 1],
      [API, "core", 2],
    ],
    "in the order they go out: one deploy apart, as its description says it needs the other",
  );
  assert.deepEqual(v.review, [API, WEB], "to review: the order the design suggests, not the rollout's");
  assert.deepEqual(
    t.desk.projectSide(WEB, t.desk.snapshot())?.members.map((m) => m.id),
    [API, WEB],
    "a PR's review lists its project in that order too",
  );
  assert.deepEqual(
    v.design?.contracts.map((c) => [c.defined_in, c.used_in]),
    [[API, [WEB]]],
  );
  assert.match(t.asked[0]!, /## api#1 \(open[^\n]*, needs web#2 first,[\s\S]*Needs acme\/web#2[\s\S]*\+export const model = pick\(\);/);
  assert.equal(v.lead, API, "the PR that names the other gets the comments");

  // A third PR naming the API one makes it a new set of PRs: its design is stale.
  t.gh.items.set("acme/api#3", reviewAsk(3, { links: [API], created_at: "2026-10-22T00:00:00Z" }));
  await run(t.desk.sync());
  const grown = await run(t.desk.projectView(API));
  assert.equal(grown.members.length, 3);
  await until(async () => Object.keys((await run(t.desk.projectView(API))).design?.heads ?? {}).length === 3);
  assert.equal(t.asked.length, 2, "written again for the three");
});

test("a design is outdated once an open project's PR has new commits: its view names the PR, and your agent waits for you to ask", async (tc) => {
  const t = await projectDesk(() => Effect.succeed(DESIGN));
  tc.after(t.cleanup);
  const view = () => run(t.desk.projectView(API));
  const put = async (id: string, change: Partial<Item>) => {
    const was = t.gh.items.get(id)!;
    t.gh.items.set(id, { ...was, updated_at: new Date(Date.parse(was.updated_at) + 60_000).toISOString(), ...change });
    await run(t.desk.sync());
  };
  await view();
  await until(async () => (await view()).design !== null);
  const fresh = await view();
  assert.deepEqual([fresh.design_stale, fresh.design_moved], [false, []], "nothing pushed since");

  await put(WEB, { ci: "red" });
  assert.equal((await view()).design_stale, false, "news that isn't a commit doesn't count");

  await put(WEB, { head_oid: "pushed" });
  const pushed = await view();
  assert.deepEqual([pushed.design_stale, pushed.design_moved], [true, [WEB]]);
  assert.equal(pushed.design_running, null, "a stack's review is long, so a push doesn't start one");
  assert.equal(t.asked.length, 1);

  await run(t.desk.writeDesign(API));
  await until(async () => !(await view()).design_stale);
  assert.deepEqual([t.asked.length, (await view()).design_moved], [2, []], "written again, it has read them");

  await put(WEB, { head_oid: "pushed again", state: "closed" });
  assert.equal((await view()).design_stale, false, "a closed PR is out of the change");
});

test("a rollout that breaks what a PR needs goes back to the agent once, and its fixed answer is the design", async (tc) => {
  const fixed = {
    ...DESIGN,
    rollout: [
      { refs: ["web#2"], why: "The field first" },
      { refs: ["api#1"], why: "Then what reads it" },
    ],
  };
  const t = await projectDesk(() => Effect.succeed(DESIGN), [], fixed);
  tc.after(t.cleanup);
  await run(t.desk.projectView(API));
  await until(async () => (await run(t.desk.projectView(API))).design !== null);
  const v = await run(t.desk.projectView(API));
  assert.equal(t.said.length, 1);
  assert.match(
    t.said[0]!,
    /\n- api#1 needs web#2, in another repo, deployed first, so it goes in a later group than it: both are in group 1\.\n/,
  );
  assert.deepEqual(
    v.design?.rollout.map((r) => [r.id, r.group, r.why]),
    [
      [WEB, 1, "The field first"],
      [API, 2, "Then what reads it"],
    ],
  );
});

test("a design that fails says why on its view, for these PRs, and isn't tried again until you ask", async (tc) => {
  let calls = 0;
  const t = await projectDesk(() => {
    calls++;
    return Effect.succeed({ title: "", approach: "" });
  });
  tc.after(t.cleanup);
  await run(t.desk.projectView(API));
  await until(async () => (await run(t.desk.projectView(API))).design_error !== null);
  const v = await run(t.desk.projectView(API));
  assert.equal(v.design_error, "the agent returned no title or approach");
  assert.equal(calls, 1, "opening it again doesn't retry");
  await run(t.desk.writeDesign(API));
  await until(() => calls === 2);
});

test("a PR on its own isn't in a project, and a closed one doesn't keep a pair together", async (tc) => {
  const t = await projectDesk(() => Effect.succeed(DESIGN), [reviewAsk(9)]);
  tc.after(t.cleanup);
  const lone = await Effect.runPromise(Effect.flip(t.desk.projectView("acme/api#9")));
  assert.match(lone.message, /isn't in a project/);
  t.gh.items.set(WEB, { ...t.gh.items.get(WEB)!, state: "closed" });
  await run(t.desk.sync());
  assert.equal(cards(t).find((c) => c.id === API)?.project, undefined, "one open PR left: no project on its row");
});

test("done, a snooze or a mute on a project's row takes every PR it stands for off the queue, and one undo brings them all back", async (tc) => {
  const t = await projectDesk(() => Effect.succeed(DESIGN));
  tc.after(t.cleanup);
  const row = "inbox://project/acme/api/1";
  const rows = () => cards(t).flatMap((c) => (c.id === API || c.id === WEB ? [c.id] : []));
  const status = () => [API, WEB].map((id) => t.desk.snapshot().entries.get(id)!.status);
  assert.equal(rows().length, 1);

  const done = await run(t.desk.act(row, "done"));
  assert.deepEqual([rows(), status()], [[], ["done", "done"]], "neither PR stands for it");
  const twice = await Effect.runPromise(Effect.flip(t.desk.act(row, "done")));
  assert.match(twice.message, /none of its PRs is on your Inbox/);
  await run(t.desk.undo(done.undo_seq));
  assert.deepEqual(status(), ["active", "active"], "one undo takes back both");

  await run(t.desk.act(row, "snooze", "tomorrow"));
  assert.deepEqual(status(), ["snoozed", "snoozed"]);
  await run(t.desk.undo());
  assert.deepEqual(status(), ["active", "active"], "the last action is the row's, whichever PR's came last");

  await run(t.desk.act(row, "mute"));
  await run(t.desk.act(WEB, "undo"));
  assert.deepEqual(status(), ["active", "active"], "undo on either PR takes back the row's");

  const [lead] = rows();
  await run(t.desk.act(lead!, "done"));
  assert.deepEqual(rows(), [lead === API ? WEB : API], "a PR's own Done, as from its review, leaves the other to stand for it");
});

test("a project's row waits only on what each of its PRs can wait on, and a snooze until anything else is refused", async (tc) => {
  const t = await projectDesk(() => Effect.succeed(DESIGN));
  tc.after(t.cleanup);
  const api = t.gh.items.get(API)!;
  t.gh.items.set(API, { ...api, ci: "red", updated_at: new Date(Date.parse(api.updated_at) + 60_000).toISOString() });
  await run(t.desk.sync());
  const row = "inbox://project/acme/api/1";
  const status = () => [API, WEB].map((id) => t.desk.snapshot().entries.get(id)!.status);
  assert.deepEqual(cards(t).find((c) => c.project)?.wake_on, ["push"], "web#2's CI passes already");
  const refused = await Effect.runPromise(Effect.flip(t.desk.act(row, "snooze", "ci")));
  assert.match(refused.message, /acme\/web#2 can't wait until CI passes/);
  assert.deepEqual(status(), ["active", "active"], "nothing written");
  await run(t.desk.act(row, "snooze", "push"));
  assert.deepEqual(status(), ["snoozed", "snoozed"]);
});

test("a move or a drag of a project's row holds for the project, whichever of its PRs stands for it, and one undo takes it back", async (tc) => {
  const t = await projectDesk(() => Effect.succeed(DESIGN));
  tc.after(t.cleanup);
  const row = "inbox://project/acme/api/1";
  const where = () =>
    Object.entries(runSync(t.desk.queue()).inbox).flatMap(([s, cs]) =>
      cs.flatMap((c) => (c.id === API || c.id === WEB ? [[s, c.id] as const] : [])),
    );
  const [start, lead] = where()[0]!;
  const other = lead === API ? WEB : API;

  const moved = await run(t.desk.act(row, "fyi"));
  assert.deepEqual(where(), [["fyi", lead]]);
  const done = await run(t.desk.act(lead, "done"));
  assert.deepEqual(where(), [["fyi", other]], "the other PR stands for it in FYI");
  await run(t.desk.undo(done.undo_seq));
  await run(t.desk.undo(moved.undo_seq));
  assert.deepEqual(where(), [[start, lead]], "one undo takes the move back from both");

  await run(t.desk.place(lead, "standard", {}));
  await run(t.desk.act(lead, "done"));
  assert.deepEqual(where(), [["standard", other]], "a drag to another section is the project's too");
});

test("a stack's PRs are reviewed after the stack, the quick way, each grounded in the stack's verdict and risks", async (tc) => {
  const order: string[] = [];
  const context = new Map<string, string[]>();
  const review: ReviewDeps = {
    fetchPr: (item) => Effect.succeed({ body: item.body ?? "", files: FILES[item.id] ?? [] }),
    generate: (item, _s, _why, pr) =>
      Effect.andThen(
        Effect.sleep("5 millis"),
        Effect.sync((): AiReview => {
          order.push(item.id);
          context.set(item.id, pr.project ?? []);
          return {
            ...parseReview({ verdict: "skim", risk: "low", summary: "ok", notes: [] }, pr.files),
            head_oid: item.head_oid,
            model: "claude-opus-5-5",
            at: "2026-12-09T12:00:00Z",
          };
        }),
      ),
    checkout: () => Effect.succeed({ dir: ".", done: Effect.void }),
    deep: () => Effect.die("a stack's PR gets no deep review of its own"),
    design: () =>
      Effect.sync(() => {
        order.push("stack");
        const answer = {
          ...DESIGN,
          lean: "fix first",
          lean_why: "web#2 sends no model to an API that needs one",
          concerns: [{ refs: ["web#2"], body: "Old clients send no model." }],
        };
        return { answer, model: "claude-opus-5-5", usage: [] };
      }),
  };
  const t = await setup(
    [
      reviewAsk(1, { links: [WEB], created_at: "2026-10-20T00:00:00Z" }),
      reviewAsk(2, { repo: "acme/web", links: [], created_at: "2026-10-21T00:00:00Z" }),
    ],
    { settings: { ...QUIET, "review.auto_ai": true }, desk: { review } },
  );
  tc.after(t.cleanup);
  await run(t.desk.sync());
  await until(() => order.length >= 3);
  await new Promise((r) => {
    setTimeout(r, 300);
  });
  assert.equal(order[0], "stack", "the stack's review first");
  assert.deepEqual(order.slice(1).sort(), [API, WEB], "then each of its PRs once, the quick review");
  for (const id of [API, WEB]) {
    const lines = context.get(id)!;
    assert.ok(lines.includes("the stack's review: fix first: web#2 sends no model to an API that needs one"), lines.join("\n"));
    assert.ok(lines.includes("stack risk (acme/web#2): Old clients send no model."), lines.join("\n"));
  }
  assert.equal(runSync(t.desk.projectView(API)).design?.lean, "fix first");
});
