import "./helpers/no-agent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { defaultConfigText, parseConfig, switchBuiltIn, type Source } from "../src/config.ts";
import { GITHUB_RULES } from "../src/connectors/github-rules.ts";
import type { BuiltInRules, Rule } from "../src/types.ts";
import { hoursAgo } from "./helpers/items.ts";
import { setup, reviewAsk } from "./helpers/desk.ts";
import { run, runSync } from "./helpers/run.ts";

const plain = (rs: readonly Rule[]) => rs.map((r) => [r.when, r.bucket, r.why ?? "", !!r.nocap, !!r.hard, !!r.final]);
const boardOf = (text: string, id: string, sources?: Source[]) => {
  const { loaded, errors } = parseConfig(text, undefined, sources);
  assert.deepEqual(errors, []);
  return loaded!.config.boards.find((b) => b.id === id)!;
};
// A copy of a plugin's rules a test changes, as a release would.
type Editable = Record<string, { name: string; rules: BuiltInRules["rules"][number][] }>;
const errorsOf = (text: string) => parseConfig(text).errors.map((e) => `${e.path}: ${e.message}`);

const BOARD = (extra: string) => `[[spaces]]
id = "w"

[[boards]]
id = "r"
query = "is:pr"
builtin = "review"
${extra}
`;

test("every built-in rule compiles, with an id unique in its set", () => {
  for (const [name, set] of Object.entries(GITHUB_RULES)) {
    assert.equal(new Set(set.rules.map((r) => r.id)).size, set.rules.length, name);
    const b = boardOf(BOARD("").replace(`builtin = "review"`, `builtin = "${name}"`), "r");
    assert.deepEqual(plain(b.rules), plain(set.rules), name);
  }
});

test("the first-run config names GitHub's rules instead of copying them, and places as the copy did", () => {
  for (const orgs of [["acme"], []]) {
    const named = defaultConfigText({ workOrgs: orgs });
    assert.doesNotMatch(named, /rules = \[/);
    const copied = parseConfig(defaultConfigText({ workOrgs: orgs, expanded: true })).loaded!.config.boards;
    const boards = parseConfig(named).loaded!.config.boards;
    assert.deepEqual(
      boards.map((b) => [b.id, b.builtin, plain(b.rules)]),
      copied.map((b, i) => [b.id, boards[i]!.builtin, plain(b.rules)]),
    );
  }
});

test("a built-in rule the plugin changes takes effect without touching config.toml", () => {
  const text = defaultConfigText({ workOrgs: ["acme"] });
  const better = structuredClone(GITHUB_RULES) as unknown as Editable;
  better.review!.rules.find((r) => r.id === "bot-pr")!.bucket = "fyi";
  const rule = (sources?: Source[]) => boardOf(text, "acme-review", sources).rules.find((r) => r.id === "bot-pr")!;
  assert.equal(rule().bucket, "hide");
  assert.equal(rule([{ id: "github", rules: better }]).bucket, "fyi");
});

test("a release's change to a built-in rule reaches a desk whose config.toml names it", async () => {
  const t = await setup([reviewAsk(1)]);
  await run(t.desk.sync());
  const file = path.join(t.home, "config.toml");
  const before = fs.readFileSync(file, "utf8");
  assert.deepEqual(
    runSync(t.desk.board("acme-review")).sections.now.map((c) => [c.id, c.why]),
    [["acme/api#1", "carol asked you directly"]],
  );
  const gh = t.desk.gh as unknown as { rules: Record<string, BuiltInRules> };
  const next = structuredClone(gh.rules ?? {}) as unknown as Editable;
  const asked = next.review?.rules.find((r) => r.id === "asked-directly");
  if (asked) asked.why = "{me.requested_by} asks you";
  gh.rules = next;
  await run(t.desk.reloadConfig());
  assert.equal(fs.readFileSync(file, "utf8"), before, "config.toml is as it was");
  assert.deepEqual(
    runSync(t.desk.board("acme-review")).sections.now.map((c) => [c.id, c.why]),
    [["acme/api#1", "carol asks you"]],
  );
  await t.cleanup();
});

test("switching a built-in rule off writes the board's off, and on again takes it out", async () => {
  const t = await setup([reviewAsk(1)]);
  await run(t.desk.sync());
  const file = path.join(t.home, "config.toml");
  const before = fs.readFileSync(file, "utf8");
  const r = runSync(t.desk.switchRule("acme-review", "asked-directly", false, t.desk.getConfig().hash));
  assert.deepEqual(r, { ok: true, errors: [] });
  assert.match(fs.readFileSync(file, "utf8"), /^builtin = "review"\noff = \["asked-directly"\]\n/m);
  // No other rule of GitHub's matches a person's ask: the board's default, Later.
  assert.deepEqual(
    runSync(t.desk.board("acme-review")).sections.later.map((c) => [c.id, c.why]),
    [["acme/api#1", "review requested"]],
  );
  const view = t.desk.getConfig().builtins.find((b) => b.board === "acme-review")!;
  assert.equal(view.rules.find((x) => x.id === "asked-directly")!.on, false);
  assert.equal(view.rules.filter((x) => !x.on).length, 1);
  runSync(t.desk.switchRule("acme-review", "asked-directly", true));
  assert.equal(fs.readFileSync(file, "utf8"), before);
  await t.cleanup();
});

test("switchBuiltIn edits only the board's off line", () => {
  const two = `${BOARD("")}\n[[boards]]\nid = "s"\nquery = "x"\nbuiltin = "mine"\noff = ["stacked"]   # mine\n`;
  assert.match(switchBuiltIn(two, "s", "quiet", false)!, /^off = \["stacked", "quiet"\] # mine$/m);
  assert.doesNotMatch(switchBuiltIn(two, "s", "stacked", true)!, /off =/);
  assert.equal(switchBuiltIn(two, "s", "stacked", false), two, "already off");
  assert.match(switchBuiltIn(two, "r", "bot-pr", false)!, /^builtin = "review"\noff = \["bot-pr"\]\n/m);
  assert.equal(switchBuiltIn(two, "nope", "bot-pr", false), null);
  assert.equal(switchBuiltIn(BOARD(`off = [\n  "bot-pr",\n]`), "r", "codeowners", false), null, "an off over lines is the file's to edit");
});

test("a rule of yours with a built-in's id stands in its place", () => {
  const b = boardOf(BOARD(`rules = [{ id = "bot-pr", when = "author.bot", bucket = "fyi", why = "bot" }]`), "r");
  const at = GITHUB_RULES.review!.rules.findIndex((r) => r.id === "bot-pr");
  assert.deepEqual(b.rules[at], {
    id: "bot-pr",
    when: "author.bot",
    bucket: "fyi",
    why: "bot",
    nocap: false,
    hard: false,
    final: false,
    own: 0,
  });
  assert.equal(b.rules.length, GITHUB_RULES.review!.rules.length);
});

test("yours come first, then GitHub's in order, yours after the one each names", () => {
  const b = boardOf(
    BOARD(`off = ["your-repo"]
rules = [
  { after = "bot-pr", when = "item.number == 1", bucket = "fyi" },
  { when = "item.number == 2", bucket = "now" },
  { id = "new-commits", when = "item.number == 3", bucket = "today" },
  { after = "bot-pr", when = "item.number == 4", bucket = "fyi" },
  { when = "item.number == 5", bucket = "now" },
  { after = "your-repo", when = "item.number == 6", bucket = "later" },
]`),
    "r",
  );
  assert.deepEqual(
    b.rules.map((r) => r.id ?? r.when.slice(-1)),
    [
      "2",
      "5",
      "old",
      "asked-directly",
      "asked-by-bot",
      "yours-via-bot",
      "after-changes-requested",
      "new-commits",
      "team-taken",
      "team-waited",
      "6",
      "bot-pr",
      "1",
      "4",
      "added-by-bot",
      "codeowners-your-area",
      "codeowners",
      "team-your-area",
      "team",
    ],
  );
  assert.equal(b.rules.find((r) => r.id === "new-commits")!.when, "item.number == 3");
  assert.ok(b.rules.every((r) => !("after" in r)));
});

test("config.toml says what's wrong with a built-in reference", () => {
  assert.deepEqual(errorsOf(BOARD("").replace(`"review"`, `"reviews"`)), [
    "boards[0].builtin: must be one of review, mine, mentions, issues, collaborators",
  ]);
  assert.deepEqual(errorsOf(BOARD(`off = ["nope"]`)), [`boards[0].off[0]: review has no rule "nope"`]);
  assert.deepEqual(errorsOf(BOARD(`rules = [{ id = "nope", when = "true" }, { after = "nah", when = "true" }]`)), [
    `boards[0].rules[0].id: review has no rule "nope"`,
    `boards[0].rules[1].after: review has no rule "nah"`,
  ]);
  assert.deepEqual(errorsOf(BOARD(`off = ["bot-pr"]\nrules = [{ id = "bot-pr", when = "true" }]`)), [
    `boards[0].rules[0].id: "bot-pr" is switched off in off; drop one of them`,
  ]);
  assert.deepEqual(
    errorsOf(BOARD(`rules = [{ id = "bot-pr", when = "item.number == 1" }, { id = "bot-pr", when = "item.number == 2" }]`)),
    [`boards[0].rules[1].id: another rule of yours replaces "bot-pr"`],
  );
  assert.deepEqual(errorsOf(BOARD(`rules = [{ id = "bot-pr", after = "codeowners", when = "item.number == 1" }]`)), [
    "boards[0].rules[0].after: a rule with an id stands in that rule's place; drop after",
  ]);
  const plainBoard = BOARD(`off = ["bot-pr"]\nrules = [{ id = "codeowners", when = "item.number == 1" }]`).replace(
    `builtin = "review"\n`,
    "",
  );
  assert.deepEqual(errorsOf(plainBoard), [
    "boards[0].off: switches off built-in rules: name them with builtin",
    "boards[0].rules[0].id: names a built-in rule: name the board's with builtin",
  ]);
  assert.match(errorsOf(BOARD(`rules = [{ when = "(" }]`))[0]!, /^boards\[0\]\.rules\[0\]\.when: /, "a compile error points at yours");
});

test("a PR opened over a month ago stays off the Inbox, even asked of you by name", async () => {
  const t = await setup([reviewAsk(1, { created_at: hoursAgo(31 * 24) }), reviewAsk(2, { created_at: hoursAgo(29 * 24) })]);
  await run(t.desk.sync());
  const board = runSync(t.desk.board("acme-review"));
  assert.deepEqual(
    board.sections.now.map((c) => c.id),
    ["acme/api#2"],
  );
  assert.deepEqual(
    board.hidden.map((c) => [c.id, c.why]),
    [["acme/api#1", "opened over a month ago"]],
  );
  const inbox = Object.values(runSync(t.desk.queue()).inbox).flat();
  assert.deepEqual(
    inbox.map((c) => c.id),
    ["acme/api#2"],
  );
  await t.cleanup();
});
