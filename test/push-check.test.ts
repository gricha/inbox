// How much a push changed, by the light model, logged beside what the full review found.
import "./helpers/no-agent.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import type { ReviewDeps } from "../src/desk.ts";
import { CommandNotFound } from "../src/errors.ts";
import { pushPrompt, sizeOf } from "../src/push-check.ts";
import { changedFrom, parseReview } from "../src/review.ts";
import type { AiReview, ReviewFile } from "../src/types.ts";
import { myPr, reviewAsk, setup } from "./helpers/desk.ts";
import { fakeAgent } from "./helpers/fake-agent.ts";
import { makeItem, NOW } from "./helpers/items.ts";
import { posix } from "./helpers/platform.ts";
import { run } from "./helpers/run.ts";
import { until } from "./helpers/wait.ts";

const file = (patch: string | null, o: Partial<ReviewFile> = {}): ReviewFile => ({
  path: "src/a.ts",
  previous_path: null,
  status: "modified",
  additions: 1,
  deletions: 1,
  patch,
  sha: "s1",
  ...o,
});
const ONE = "@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 1;\n+const b = 2;";
const MOVED = "@@ -41,2 +41,2 @@\n const z = 1;\n-const b = 1;\n+const b = 2;";
const TWO = "@@ -90 +90 @@\n-limit(10);\n+limit(1000);";

test("only the hunks whose changed lines differ count: a merge of main or a rebase leaves none", () => {
  assert.deepEqual(changedFrom([file(MOVED, { sha: "s2" })], [file(ONE)]), []);
  assert.deepEqual(changedFrom([file(`${MOVED}\n${TWO}`)], [file(ONE)]), [file(TWO)]);
  assert.deepEqual(changedFrom([file(ONE)], [file(`${ONE}\n${TWO}`)]), []);
  assert.deepEqual(changedFrom([file(ONE)], []), [file(ONE)], "a file it didn't have");
  assert.deepEqual(changedFrom([file(null)], [file(null)]), []);
  assert.equal(changedFrom([file(null, { sha: "s2" })], [file(null)]).length, 1, "a binary file changed");
});

const review = (o: Partial<AiReview> = {}): AiReview => ({
  ...parseReview({ verdict: "skim", risk: "low", summary: "Caps the rows.", notes: [] }, []),
  head_oid: "abc",
  model: "claude-opus-5",
  at: NOW.toISOString(),
  ...o,
});

test("the prompt fences the PR's text and shows what left the diff and what joined it", () => {
  const p = pushPrompt(makeItem({ title: "Say small" }), review({ concerns: ["No upper bound"] }), [file(ONE)], [file(TWO)], "t1");
  const [head, fenced] = p.split("\n<pr-t1>\n");
  assert.ok(!head!.includes("Say small"));
  assert.match(
    fenced!,
    /title: Say small[\s\S]*concern: No upper bound[\s\S]*and not now:[\s\S]*const b = 2;[\s\S]*and not then:[\s\S]*limit\(1000\);[\s\S]*<\/pr-t1>$/,
  );
});

test("an answer outside the three words is unsure", () => {
  assert.equal(sizeOf({ change: "small" }), "small");
  for (const a of [{ change: "tiny" }, {}, null, "small"]) assert.equal(sizeOf(a), "unsure");
});

// A desk whose PRs' diffs are `diffs` by head commit, and whose light model answers `answer`.
async function desk(c: TestContext, diffs: Record<string, ReviewFile[]>, answer: unknown) {
  const fake = fakeAgent(
    c,
    "claude",
    `cat > "$d/stdin"\nprintf '{"type":"result","is_error":false,"structured_output":%s}' '${JSON.stringify(answer)}'`,
  );
  const logs: string[] = [];
  const reviewed: string[] = [];
  const deps: ReviewDeps = {
    fetchPr: (item) => Effect.succeed({ body: "", files: diffs[item.head_oid] ?? [] }),
    diffAt: (_item, commit) => {
      const files = diffs[commit];
      return files ? Effect.succeed(files) : Effect.fail(new CommandNotFound({ command: "gh", hint: "no such commit" }));
    },
    generate: (item) =>
      Effect.sync(() => {
        reviewed.push(`${item.id}@${item.head_oid}`);
        return review({ head_oid: item.head_oid, risk: item.head_oid === "abc" ? "low" : "high" });
      }).pipe(Effect.delay("50 millis")),
  };
  const settings = { "policy.judge": false, "notify.quiet": "" };
  const pr = reviewAsk(1);
  const own = myPr(2);
  const t = await setup([pr, own], {
    settings,
    desk: {
      review: deps,
      log: (m) => {
        logs.push(m);
      },
    },
  });
  c.after(t.cleanup);
  await run(t.desk.sync());
  await until(() => reviewed.length === 2 && !t.desk.generating.size);
  const push = async (head_oid: string) => {
    const was = reviewed.length;
    const updated_at = new Date(NOW.getTime() + was * 60_000).toISOString();
    for (const it of [pr, own]) t.gh.items.set(it.id, { ...it, head_oid, updated_at });
    await run(t.desk.sync());
    await until(() => reviewed.length === was + 2 && !t.desk.generating.size);
  };
  return { fake, push, reviewed, checks: () => logs.filter((l) => l.startsWith("push check")) };
}

test(
  "a push to someone else's PR is reviewed as before, and the light model's word on it is logged beside both reviews",
  posix,
  async (c) => {
    const t = await desk(c, { abc: [file(ONE)], def5678: [file(`${ONE}\n${TWO}`)] }, { change: "small" });
    assert.deepEqual(t.checks(), [], "a first review has no push to check");
    await t.push("def5678");
    await until(() => t.checks().length > 0);
    assert.deepEqual(t.checks(), [
      "push check of acme/api#1: small (abc to def5678, reviewed 0 min apart); was low risk, skim, 0 concerns; now high risk, skim, 0 concerns",
    ]);
    assert.match(t.fake.read("stdin"), /limit\(1000\)/);
    assert.ok(!t.fake.read("stdin").includes("high risk"), "it isn't told what the new review found");
  },
);

test("a merge of main asks no model, and an earlier commit GitHub no longer has only fails its check", posix, async (c) => {
  const t = await desk(c, { abc: [file(ONE)], def5678: [file(MOVED)], "0123456": [file(TWO)] }, { change: "big" });
  await t.push("def5678");
  await until(() => t.checks().length === 1);
  assert.match(t.checks()[0]!, /^push check of acme\/api#1: none /);
  assert.equal(t.fake.read("stdin"), "");
  await t.push("9999999");
  await until(() => t.checks().length === 2);
  await t.push("0123456"); // from 9999999, which GitHub hasn't
  await until(() => t.checks().length === 3);
  assert.match(t.checks()[2]!, /^push check of acme\/api#1 failed: /);
  assert.equal(t.reviewed.length, 8, "each push is reviewed all the same");
});
