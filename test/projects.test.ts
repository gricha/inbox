import "./helpers/no-agent.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildProjects, linked, linksOf, oneLinePerProject, projectRef, reviewSequence, rolloutSteps } from "../src/projects.ts";
import { buildStacks } from "../src/stacks.ts";
import type { Bucket, Card, Item } from "../src/types.ts";
import { hoursAgo, makeItem } from "./helpers/items.ts";

// A PR of `repo` whose description links `links`; `on` stacks it on another PR's branch.
const pr = (repo: string, n: number, links: string[] = [], o: Partial<Item> = {}) =>
  makeItem({ repo, number: n, head_ref: `${repo}-b${n}`, links, created_at: hoursAgo(1000 - n), ...o });
const build = (items: Item[]) => buildProjects(items, buildStacks(items));
const groups = (items: Item[]) => [...build(items).list.values()].map((p) => p.members).toSorted((a, b) => a[0]!.localeCompare(b[0]!));

test("a description's links: PRs as owner/repo#N in the order written, a bare #N its own repo's, tracker keys only where named as one", () => {
  const md = [
    "Part of the model picker. Refs ENG-310",
    "Needs https://github.com/getsentry/sentry/pull/133418 deployed first, then getsentry/getsentry#23747.",
    "Follow-up to #10135, see also [Linear](https://linear.app/acme/issue/ENG-317/model-picker).",
    "Mentions UTF-8 and ISO-8601, which are no tickets, and itself: #10150.",
    "```",
    "see acme/api#999 in a code block",
    "```",
    "and `acme/api#998` in code",
    "<!-- acme/api#997 in a comment -->",
    "> Deploy after getsentry/sentry-options-automator#10924",
  ].join("\n");
  assert.deepEqual(linksOf(md, "getsentry/seer", 10150), [
    "ENG-310",
    "getsentry/sentry#133418",
    "getsentry/getsentry#23747",
    "getsentry/seer#10135",
    "ENG-317",
    "getsentry/sentry-options-automator#10924",
  ]);
  assert.deepEqual(linksOf("Fixes ACME-12 and ACME-12 again; see https://github.com/acme/api/issues/7", "acme/api", 1), [
    "ACME-12",
    "acme/api#7",
  ]);
  assert.deepEqual(linksOf("", "acme/api", 1), []);
  assert.equal(linksOf(Array.from({ length: 40 }, (_, i) => `#${i + 10}`).join(" "), "acme/api", 1).length, 30, "at most 30");
});

test("a link in a sentence that names where a bug came from points at another change, so it isn't one of its links", () => {
  const md = [
    "Fixes the crash introduced in #10750. Part of acme/api#12.",
    "Regression from acme/web#3, broken by #44 and caused by #45; reverts #46.",
    "See also #47, which broke in getsentry/sentry#9!",
    "Introduced: nothing. Refs #49",
  ].join("\n");
  assert.deepEqual(linksOf(md, "acme/api", 1), ["acme/api#12", "acme/api#49"], "every ref in such a sentence, before the words too");
});

test("PRs that link each other, stack, or name one ticket are one project, across repos and authors", () => {
  const items = [
    // The model picker: a Seer PR that names the rest, a stack under it, a Sentry PR naming the ticket.
    pr("getsentry/seer", 10135, ["getsentry/sentry#133418", "getsentry/getsentry#23747"]),
    pr("getsentry/seer", 10150, [], { base: "getsentry/seer-b10135" }),
    pr("getsentry/sentry", 133418, ["ENG-310"], { author: "dana" }),
    pr("getsentry/sentry", 133420, ["ENG-310"]),
    pr("getsentry/getsentry", 23747),
    // On their own: one PR, and an issue the PR names, which is never a member.
    pr("acme/api", 1),
    pr("acme/api", 2, ["acme/api#3"]),
    makeItem({ repo: "acme/api", number: 3, kind: "issue" }),
  ];
  const p = build(items);
  assert.deepEqual(groups(items), [
    ["getsentry/seer#10135", "getsentry/seer#10150", "getsentry/getsentry#23747", "getsentry/sentry#133418", "getsentry/sentry#133420"],
  ]);
  const seer = p.list.get("getsentry/seer#10135")!;
  assert.equal(seer.id, "getsentry/seer#10135", "its oldest PR's id");
  assert.equal(seer.lead, "getsentry/seer#10135", "the one naming the most others");
  assert.deepEqual(seer.repos, ["getsentry/seer", "getsentry/getsentry", "getsentry/sentry"], "by each repo's oldest PR");
  assert.equal(p.of.get("getsentry/sentry#133420"), seer.id);
  assert.equal(p.of.get("acme/api#2"), undefined);
});

test("a ticket or PR more than 20 PRs name glues nothing, and a bot's PR's links count only when it was opened for someone", () => {
  const hub = Array.from({ length: 21 }, (_, i) => pr("acme/api", i + 1, ["OPS-1"]));
  assert.deepEqual(groups(hub), []);
  const few = hub.slice(0, 20);
  assert.equal(groups(few)[0]?.length, 20);

  const bot = pr("acme/api", 50, ["acme/api#51"], { author: "renovate[bot]", author_bot: true });
  assert.deepEqual(groups([bot, pr("acme/api", 51)]), [], "a changelog's links");
  const forMe = { ...bot, via: "@me" };
  assert.deepEqual(groups([forMe, pr("acme/api", 51)]), [["acme/api#50", "acme/api#51"]]);
});

test("a PR merged or closed more than three days before another opened is history to it: their link glues nothing", () => {
  const done = (n: number, opened: number, closed: number, links: string[] = [], o: Partial<Item> = {}) =>
    pr("acme/api", n, links, { state: "merged", created_at: hoursAgo(opened), closed_at: hoursAgo(closed), ...o });
  const fresh = (n: number, links: string[], o: Partial<Item> = {}) => pr("acme/api", n, links, { created_at: hoursAgo(24), ...o });
  const items = [
    // A finished project, and new PRs citing it: they make their own change, which naming one of its PRs still glues.
    done(1, 800, 720),
    done(2, 790, 480, ["acme/api#1"]),
    fresh(3, ["acme/api#2"]),
    fresh(4, ["acme/api#2", "acme/api#1"]),
    // A ticket two PRs a month apart name.
    done(10, 800, 720, ["OPS-1"]),
    fresh(11, ["OPS-1"]),
    // Merged two days before the new one opened: still the same change.
    done(20, 100, 48),
    fresh(21, ["acme/api#20"]),
    // Still open, so its project is in flight: an old merged part stays and a new one joins.
    pr("acme/api", 30, [], { created_at: hoursAgo(1000) }),
    done(31, 900, 720, ["acme/api#30"]),
    fresh(32, ["acme/api#30"]),
    // Closed unmerged long ago counts the same.
    done(40, 800, 720, [], { state: "closed" }),
    fresh(41, ["acme/api#40"]),
  ];
  assert.deepEqual(groups(items), [
    ["acme/api#1", "acme/api#2"],
    ["acme/api#20", "acme/api#21"],
    ["acme/api#3", "acme/api#4"],
    ["acme/api#30", "acme/api#31", "acme/api#32"],
  ]);
});

test("a project's members: repo by repo from its oldest PR's, each stack bottom first, then by number", () => {
  const items = [
    pr("acme/web", 7, ["acme/api#20"]),
    pr("acme/api", 30, [], { base: "acme/api-b20" }),
    pr("acme/api", 20, []),
    pr("acme/api", 25, ["acme/web#7"]),
  ];
  const p = [...build(items).list.values()][0]!;
  assert.deepEqual(p.members, ["acme/web#7", "acme/api#20", "acme/api#30", "acme/api#25"]);
  assert.equal(p.key, "acme/api#20,acme/api#25,acme/api#30,acme/web#7", "its membership, whatever the order");
});

test("a card's project counts its open PRs, and only an open PR in a project with two of them has one", () => {
  const items = [pr("acme/api", 1, ["acme/web#2"]), pr("acme/web", 2), pr("acme/api", 3, ["acme/api#1"], { state: "merged" })];
  const p = [...build(items).list.values()][0]!;
  const at = (id: string) => items.find((i) => i.id === id);
  assert.deepEqual(projectRef(p, at, "acme/api#1", "Picker"), { id: "acme/api#1", title: "Picker", open: 2, size: 3, repos: 2 });
  assert.equal(projectRef(p, at, "acme/api#3", "Picker"), undefined, "merged");
  const web = { ...at("acme/web#2")!, state: "closed" as const };
  assert.equal(
    projectRef(p, (id) => (id === web.id ? web : at(id)), "acme/api#1", "Picker"),
    undefined,
    "one open PR left",
  );
});

test("a queue view lists a project once: its member in the most urgent section, first in its order on a tie", () => {
  const items = [
    pr("acme/api", 1, ["acme/web#5"]),
    pr("acme/api", 2, [], { base: "acme/api-b1" }),
    pr("acme/web", 5),
    pr("acme/web", 6, ["acme/web#5"]),
    pr("acme/web", 9),
  ];
  const stacks = buildStacks(items);
  const p = buildProjects(items, stacks);
  const card = (id: string, bucket: Bucket): Card => {
    const project = p.list.get(p.of.get(id) ?? "");
    const ref = project && projectRef(project, (x) => items.find((i) => i.id === x), id, "Picker");
    const stack = id === "acme/api#1" || id === "acme/api#2" ? { id: "acme/api#1", pos: id === "acme/api#1" ? 1 : 2, size: 2 } : undefined;
    return { id, bucket, ...(ref && { project: ref }), ...(stack && { stack }) } as Card;
  };
  const sections = {
    now: [card("acme/web#9", "now"), card("acme/api#2", "now"), card("acme/web#6", "now")],
    today: [card("acme/api#1", "today"), card("acme/web#5", "today")],
  };
  const leads = oneLinePerProject(sections, ["now", "today"], p, stacks);
  assert.deepEqual([sections.now.map((c) => c.id), sections.today.map((c) => c.id)], [["acme/web#9", "acme/api#2"], []]);
  assert.deepEqual(
    leads.map((c) => [c.id, c.project?.folded, c.stack?.folded]),
    [["acme/api#2", ["acme/api#1", "acme/web#5", "acme/web#6"], ["acme/api#1"]]],
    "the rest of the project in its order; of its own stack, those below it",
  );
});

test("a project's row waits only on what every PR it stands for can wait on", () => {
  const items = [pr("acme/api", 1, ["acme/web#5"]), pr("acme/web", 5), pr("acme/web", 6, ["acme/web#5"])];
  const p = buildProjects(items, buildStacks(items));
  const card = (id: string, wake_on?: Card["wake_on"]): Card => {
    const ref = projectRef(p.list.get(p.of.get(id)!)!, (x) => items.find((i) => i.id === x), id, "Picker");
    return { id, bucket: "now", project: ref, ...(wake_on && { wake_on }) } as Card;
  };
  const one = { now: [card("acme/api#1", ["ci", "push"]), card("acme/web#5", ["push", "ci"]), card("acme/web#6", ["push"])] };
  assert.deepEqual(
    oneLinePerProject(one, ["now"], p, buildStacks(items)).map((c) => c.wake_on),
    [["push"]],
  );
  const none = { now: [card("acme/api#1", ["ci"]), card("acme/web#5"), card("acme/web#6", ["ci"])] };
  assert.equal(oneLinePerProject(none, ["now"], p, buildStacks(items))[0]?.wake_on, undefined, "nothing they all wait on: times only");
});

test("a listed PR's links are followed through the PRs the desk holds, in its own org only, up to three hops", () => {
  const items = [
    pr("acme/api", 1, ["acme/web#2", "other/lib#9", "acme/api#404", "ACME-5"]),
    pr("acme/web", 2, ["acme/web#3"]),
    pr("acme/web", 3, ["acme/web#4"]),
    pr("acme/web", 4, ["acme/web#8"]),
    pr("acme/web", 5),
  ];
  const got = linked(items, new Set(["acme/api#1"]));
  assert.deepEqual(
    got.held.map((i) => i.id),
    ["acme/web#2", "acme/web#3", "acme/web#4"],
  );
  assert.deepEqual(got.missing, ["acme/api#404"], "another org's ref and a ticket are never fetched; the fourth hop isn't followed");
  assert.deepEqual(linked(items, new Set(["acme/web#5"])), { held: [], missing: [] });
});

test("a PR a listed one cites as history stays held, but its own links aren't followed", () => {
  const items = [
    pr("acme/api", 1, ["acme/api#2", "acme/api#5"], { created_at: hoursAgo(24) }),
    pr("acme/api", 2, ["acme/api#3", "acme/api#404"], { state: "merged", created_at: hoursAgo(800), closed_at: hoursAgo(720) }),
    pr("acme/api", 3),
    pr("acme/api", 5, ["acme/api#6"], { state: "merged", created_at: hoursAgo(100), closed_at: hoursAgo(48) }),
    pr("acme/api", 6),
  ];
  const got = linked(items, new Set(["acme/api#1"]));
  assert.deepEqual(
    got.held.map((i) => i.id),
    ["acme/api#2", "acme/api#5", "acme/api#6"],
  );
  assert.deepEqual(got.missing, []);
});

test("a project's rollout: its merged PRs first, as they're out, then its deploy groups, then any other open PR, then the closed", () => {
  const state = new Map<string, Item["state"]>([
    ["o/opts#10750", "merged"],
    ["o/opts#10751", "open"],
    ["o/opts#10752", "open"],
    ["o/opts#10753", "open"],
    ["o/opts#10754", "closed"],
    ["o/opts#10755", "open"],
  ]);
  const facts = { state: (id: string) => state.get(id), below: () => null, needs: () => [] };
  const members = [...state.keys()];
  const steps = (rollout: { id: string; group?: number }[]) => rolloutSteps(members, rollout, facts).map((s) => [s.id, s.step]);
  assert.deepEqual(
    steps([
      { id: "o/opts#10752", group: 1 },
      { id: "o/opts#10751", group: 1 },
      { id: "o/opts#10753", group: 3 },
    ]),
    [
      ["o/opts#10750", null],
      ["o/opts#10752", 1],
      ["o/opts#10751", 1],
      ["o/opts#10753", 2],
      ["o/opts#10755", 3],
      ["o/opts#10754", null],
    ],
    "the groups numbered from 1; an open PR the design leaves out goes after them, on its own",
  );
  assert.deepEqual(
    steps([{ id: "o/opts#10752" }, { id: "o/opts#10751" }]).slice(1, 3),
    [
      ["o/opts#10752", 1],
      ["o/opts#10751", 2],
    ],
    "a design from before groups deploys each on its own",
  );
  state.set("o/opts#10752", "merged");
  assert.deepEqual(
    steps([
      { id: "o/opts#10752", group: 1 },
      { id: "o/opts#10751", group: 2 },
    ]).slice(0, 3),
    [
      ["o/opts#10750", null],
      ["o/opts#10752", null],
      ["o/opts#10751", 1],
    ],
    "a step that merged since its design is out with the others, in the project's order",
  );
});

test("a rollout keeps a stack's order and what a description says must go first, whatever the design says", () => {
  const ids = ["a/api#1", "a/api#2", "a/api#3", "a/web#7", "a/web#8"];
  const below = new Map([
    ["a/api#2", "a/api#1"],
    ["a/api#3", "a/api#2"],
  ]);
  const needs = new Map([
    ["a/web#7", ["A/API#3"]],
    ["a/web#8", ["a/api#99", "a/web#9"]],
  ]);
  const facts = { state: () => "open" as const, below: (id: string) => below.get(id), needs: (id: string) => needs.get(id) ?? [] };
  const steps = (rollout: { id: string; group?: number }[]) => rolloutSteps(ids, rollout, facts).map((s) => `${s.id} ${s.step}`);
  assert.deepEqual(
    steps([
      { id: "a/web#7", group: 1 },
      { id: "a/web#8", group: 1 },
      { id: "a/api#3", group: 1 },
      { id: "a/api#2", group: 2 },
      { id: "a/api#1", group: 2 },
    ]),
    ["a/web#8 1", "a/api#1 2", "a/api#2 2", "a/api#3 2", "a/web#7 3"],
    "a stack shares a deploy, bottom first, never before the PR it's stacked on; what a PR needs deploys before it; a need outside the project counts for nothing",
  );
  assert.deepEqual(
    steps([
      { id: "a/api#1", group: 1 },
      { id: "a/api#2", group: 2 },
      { id: "a/api#3", group: 3 },
      { id: "a/web#7", group: 3 },
      { id: "a/web#8", group: 1 },
    ]),
    ["a/api#1 1", "a/web#8 1", "a/api#2 2", "a/api#3 3", "a/web#7 4"],
    "a design that keeps them stays as written, but for what still breaks",
  );
  needs.set("a/api#1", ["a/web#7"]);
  assert.equal(steps([]).length, 5, "a loop of needs still ends");
});

test("a PR that needs another in its own repo may share its deploy, merged after it; in another repo it waits for that deploy", () => {
  const ids = ["a/api#1", "a/api#2", "a/web#5", "a/web#6"];
  const needs = new Map([
    ["a/api#2", ["a/api#1"]],
    ["a/web#5", ["a/api#2"]],
    ["a/web#6", ["a/web#6", "a/web#5"]],
  ]);
  const facts = { state: () => "open" as const, below: () => null, needs: (id: string) => needs.get(id) ?? [] };
  const all = (group: number) => ["a/web#6", "a/api#2", "a/web#5", "a/api#1"].map((id) => ({ id, group }));
  assert.deepEqual(
    rolloutSteps(ids, all(1), facts).map((s) => `${s.id} ${s.step}`),
    ["a/api#1 1", "a/api#2 1", "a/web#5 2", "a/web#6 2"],
  );
  needs.set("a/api#1", ["a/api#2"]);
  assert.equal(rolloutSteps(ids, all(1), facts).length, 4, "a loop of needs in one deploy still ends");
});

test("a project's PRs in the order to review them: the design's for the open ones, then the rest as they go out", () => {
  const out = [
    { id: "a#1", state: "merged" as const },
    { id: "a#2", state: "open" as const },
    { id: "b#3", state: "open" as const },
    { id: "b#4", state: "open" as const },
    { id: "a#5", state: "closed" as const },
  ];
  assert.deepEqual(
    reviewSequence(out, ["b#3", "a#2", "a#1", "x#9", "b#3"]),
    ["b#3", "a#2", "b#4", "a#1", "a#5"],
    "merged and closed after the open ones, unknowns and repeats left out",
  );
  assert.deepEqual(reviewSequence(out, []), ["a#2", "b#3", "b#4", "a#1", "a#5"], "with no design, the open ones as they go out");
});
