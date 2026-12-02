import "./helpers/no-agent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { catchAllOf, defaultConfigText, parseConfig, spaceOf } from "../src/config.ts";
import { DEFAULTS } from "../src/settings.ts";

test("default configs parse cleanly", () => {
  for (const orgs of [["acme"], ["acme", "globex"], []]) {
    const { loaded, errors } = parseConfig(defaultConfigText({ workOrgs: orgs }));
    assert.deepEqual(errors, []);
    assert.ok(loaded!.config.boards.length >= 3);
    for (const b of loaded!.config.boards) assert.ok(loaded!.config.spaces.some((s) => s.id === b.space));
    // Caps apply after the judge, so a board without them would let the judge fill Now.
    for (const b of loaded!.config.boards) assert.equal(b.caps?.now, 3, b.id);
  }
  const cfg = parseConfig(defaultConfigText({ workOrgs: ["acme"] })).loaded!.config;
  assert.equal(cfg.spaces.find((s) => s.id === "personal")!.scope, "-org:acme");
  assert.ok(cfg.handoff.prompt.includes("Do not post"));
});

test("an org lands in the space that names it, else the catch-all that doesn't leave it out, whatever it's called", () => {
  const spaces = [
    { name: "Work", scope: "org:acme org:getsentry" },
    { name: "Ops", scope: "user:sentry-ops" },
    { name: "Home", scope: "-org:acme -org:getsentry -org:excluded" },
  ];
  assert.equal(spaceOf("acme", spaces), "Work");
  assert.equal(spaceOf("GetSentry", spaces), "Work");
  assert.equal(spaceOf("sentry-ops", spaces), "Ops");
  assert.equal(spaceOf("me", spaces), "Home");
  assert.equal(spaceOf("excluded", spaces), null);
  assert.equal(catchAllOf(spaces), "Home");
  assert.equal(catchAllOf(spaces.slice(0, 2)), null);
  assert.equal(spaceOf("me", spaces.slice(0, 2)), null);
  assert.equal(spaceOf("me", [{ name: "All", scope: "" }]), "All");
  assert.equal(spaceOf("acme", [{ name: "One repo", scope: "repo:acme/api" }]), "One repo");
});

test("TOML syntax errors report a line", () => {
  const { loaded, errors } = parseConfig("poll_seconds = \n[[boards]]");
  assert.equal(loaded, null);
  assert.match(errors[0]?.path ?? "", /^line \d+/);
});

test("validation finds typos, bad buckets and bad expressions", () => {
  const { errors } = parseConfig(`
[[spaces]]
id = "w"
[[boards]]
id = "x"
space = "nope"
query = "is:pr"
sort = "random"
caps = { now = 3, tomorrow = 2 }
rules = [ { when = "pr.cii == 'red'", bucket = "urgent" }, { bucket = "now" } ]
`);
  const paths = errors.map((e) => e.path).sort();
  assert.deepEqual(paths, [
    "boards[0].caps.tomorrow",
    "boards[0].rules[0].bucket",
    "boards[0].rules[0].when",
    "boards[0].rules[1].when",
    "boards[0].sort",
    "boards[0].space",
  ]);
  assert.match(errors.find((e) => e.path === "boards[0].rules[0].when")!.message, /did you mean "pr.ci"/);
});

// A board to hang [[tags]] off: config.toml needs one to load.
const BOARD = `
[[spaces]]
id = "w"
[[boards]]
id = "a"
query = "is:pr"
`;

test("tags: a rule, a question, colours; loaded in config.toml's order with their rules compiled", () => {
  const { loaded, errors } = parseConfig(`${BOARD}
[[tags]]
id = "lockfile"
name = "Lockfile"
when = "any(chunk.path, '*.lock')"
[[tags]]
id = "types-only"
name = "Types only"
bg = "#e6f4ea"
fg = "#176"
ask = "Does this hunk change only types?"
`);
  assert.deepEqual(errors, []);
  assert.deepEqual(loaded!.config.tags, [
    { id: "lockfile", name: "Lockfile", when: "any(chunk.path, '*.lock')" },
    { id: "types-only", name: "Types only", bg: "#e6f4ea", fg: "#176", ask: "Does this hunk change only types?" },
  ]);
  assert.ok(loaded!.tags[0]!.when, "a rule is compiled once, as the config loads");
  assert.equal(loaded!.tags[1]!.when, null, "no when: every hunk is asked");
});

test("tags: a bad colour, neither when nor ask, a duplicate id and a bad when are errors at their paths", () => {
  const { loaded, errors } = parseConfig(`${BOARD}
[[tags]]
id = "a"
name = "A"
bg = "green"
ask = "?"
[[tags]]
id = "b"
name = "B"
[[tags]]
id = "a"
name = "A again"
ask = "?"
[[tags]]
id = "c"
name = "C"
when = "chunk.paht == 'x'"
`);
  assert.equal(loaded, null);
  assert.deepEqual(errors.map((e) => e.path).sort(), ["tags[0].bg", "tags[1]", "tags[2].id", "tags[3].when"]);
  assert.match(errors.find((e) => e.path === "tags[0].bg")!.message, /hex colour/);
  assert.match(errors.find((e) => e.path === "tags[2].id")!.message, /duplicate tag id "a"/);
  assert.match(errors.find((e) => e.path === "tags[3].when")!.message, /did you mean "chunk.path"/);
});

test("a board's rules can't read a hunk: chunk.* is a tag's", () => {
  const { errors } = parseConfig(`${BOARD}rules = [ { when = "chunk.additions > 10", bucket = "fyi" } ]
`);
  assert.deepEqual(
    errors.map((e) => e.path),
    ["boards[0].rules[0].when"],
  );
  assert.match(errors[0]!.message, /unknown field "chunk.additions"/);
});

test("duplicate ids and missing queries", () => {
  const { errors } = parseConfig(`
[[spaces]]
id = "w"
[[boards]]
id = "a"
[[boards]]
id = "a"
query = "x"
`);
  assert.ok(errors.some((e) => e.path === "boards[0].queries"));
  assert.ok(errors.some((e) => e.message.includes("duplicate board id")));
});

test("only GitHub's boards need a search query, a board's source is one the desk runs, and one that names none parses as before", () => {
  const { errors } = parseConfig(
    `
[[spaces]]
id = "w"
[[boards]]
id = "a"
source = "notes"
[[boards]]
id = "b"
source = "github"
[[boards]]
id = "c"
source = 1
[[boards]]
id = "d"
source = "GitHub"
query = "x"
`,
    DEFAULTS,
    [{ id: "github" }, { id: "notes" }],
  );
  assert.deepEqual(
    errors.map((e) => `${e.path}: ${e.message}`),
    [
      "boards[1].queries: needs at least one GitHub search query",
      "boards[2].source: must be a string",
      "boards[2].queries: needs at least one GitHub search query",
      "boards[3].source: must be one of github, notes",
    ],
  );
  assert.deepEqual(
    parseConfig(`[[spaces]]\nid = "w"\n[[boards]]\nid = "a"\nsource = "notes"\n`).errors,
    [{ path: "boards[0].source", message: "must be one of github" }],
    "a desk that runs only GitHub",
  );
  const board = parseConfig(`[[spaces]]\nid = "w"\n[[boards]]\nid = "a"\nquery = "x"\n`).loaded!.config.boards[0]!;
  assert.equal("source" in board, false);
});

test("final parses on any bucket; final with judge is an error", () => {
  const one = (rule: string) =>
    parseConfig(`
[[spaces]]
id = "w"
[[boards]]
id = "x"
query = "is:pr"
rules = [ ${rule} ]
`);
  for (const bucket of ["now", "today", "blocked", "later", "fyi", "hide"]) {
    const r = one(`{ when = "pr.blocked", bucket = "${bucket}", final = true }`);
    assert.deepEqual(r.errors, [], bucket);
    assert.equal(r.loaded!.config.boards[0]!.rules[0]!.final, true);
  }
  assert.equal(one(`{ when = "pr.blocked", bucket = "blocked" }`).loaded!.config.boards[0]!.rules[0]!.final, false);
  assert.deepEqual(
    one(`{ when = "pr.blocked", bucket = "judge", final = true }`).errors.map((e) => `${e.path}: ${e.message}`),
    ["boards[0].rules[0].final: a final rule places the item itself; give it a bucket, not judge"],
  );
  assert.deepEqual(
    one(`{ when = "pr.blocked", bucket = "blocked", final = "yes" }`).errors.map((e) => `${e.path}: ${e.message}`),
    ["boards[0].rules[0].final: must be true or false"],
  );
  assert.deepEqual(one(`{ when = "pr.blocked", bucket = "blocked", hard = true }`).errors, []);
});

test("the template: Blocked is for your own PRs, first on My PRs, and no board of other people's PRs fills it", () => {
  const boards = parseConfig(defaultConfigText({ workOrgs: ["acme"] })).loaded!.config.boards;
  const rule = (id: string, i: number) => {
    const r = boards.find((b) => b.id === id)!.rules[i]!;
    return [r.when, r.bucket, !!r.final, !!r.hard];
  };
  const index = (id: string, when: string) => boards.find((b) => b.id === id)!.rules.findIndex((r) => r.when === when);
  for (const space of ["acme", "personal"]) {
    const mine = `${space}-mine`;
    assert.deepEqual(rule(mine, 0), ["pr.blocked && pr.review != 'changes_requested' && !me.owes_reply", "blocked", true, false]);
    const changes = index(mine, "pr.review == 'changes_requested'");
    assert.deepEqual(rule(mine, changes + 1), ["len(pr.requires_closed) > 0", "today", false, false]);
    assert.deepEqual(rule(mine, changes + 2), ["len(pr.blocks) > 0 && me.owes_reply", "today", false, false]);
    const threads = index(mine, "pr.unresolved_threads > 0");
    assert.deepEqual(rule(mine, threads - 1), ["len(pr.waiting_on) > 0 && !me.owes_reply && pr.ci != 'red'", "blocked", true, false]);
    assert.deepEqual(rule(`${space}-review`, 0), ["item.created_hours >= 720", "hide", true, false], "a month-old PR first");
    assert.deepEqual(
      rule(`${space}-review`, 1),
      ["me.requested_direct && !me.requested_by_bot", "now", false, false],
      "then a direct ask leads",
    );
    assert.equal(boards.find((b) => b.id === `${space}-review`)!.rules[1]!.weight, 9, "a heavy default, not a floor");
  }
  const others = boards.filter((b) => !b.id.endsWith("-mine"));
  assert.deepEqual(
    others.flatMap((b) => b.rules.filter((r) => r.bucket === "blocked").map((r) => `${b.id}: ${r.when}`)),
    [],
    "someone else's blocked PR goes where its board's other rules put it",
  );
});
