// Projects: PRs that make one change together, in any repos and by anyone. A stack is one, and so are PRs whose
// descriptions link each other or name the same tracker ticket. Worked out on every snapshot from the PRs the desk holds,
// nothing stored (docs/api.md → Projects). Pure.
import { sameOrg } from "./deps.ts";
import type { Stacks } from "./stacks.ts";
import type { Card, Item, ProjectRef } from "./types.ts";

const MAX_LINKS = 30; // refs kept from one description, in the order written
const MAX_HUB = 20; // a target more PRs than this name (a popular PR, a catch-all ticket) glues nothing: it isn't one change

// Descriptions are attacker-written: no pattern here has nested or overlapping unbounded quantifiers, so each runs in linear time.
const PR_REF = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)|(?<![\w/.-])([\w.-]+\/[\w.-]+)?#(\d+)\b/g;
const TICKET = String.raw`([A-Z][A-Z0-9]{1,9}-\d{1,6})\b`;
// A tracker key counts only where it's named as one ("Refs ENG-310", a Linear or Jira link), so "UTF-8" never does.
const KEY = new RegExp(
  String.raw`\b(?:refs?|references|fix(?:es|ed)?|close[sd]?|resolve[sd]?|part of|towards|relates? to|related to)\b:?\s+\[?${TICKET}|linear\.app\/[\w-]+\/issue\/${TICKET}|\/browse\/${TICKET}`,
  "gi",
);

// A sentence naming where a bug came from ("introduced in #12", "reverts #9") points at another change, not a part of this one.
const CAUSE = /\b(?:(?:introduced|regressed|broken?|caused)\s+(?:in|by|with)|regression\s+(?:in|from)|revert(?:s|ed|ing)?)\b/i;
const SENTENCE_END = /[.!?;](?=\s|$)|\n/g;

const lc = (s: string) => s.toLowerCase();

// Which characters sit in a sentence that names a cause.
function causes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  let start = 0;
  for (const end of [...[...text.matchAll(SENTENCE_END)].map((m) => m.index + 1), text.length]) {
    if (CAUSE.test(text.slice(start, end))) out.fill(1, start, end);
    start = end;
  }
  return out;
}

// Code and comments name things as examples; a quote, a deploy-order banner say what goes together, so they count.
function readable(md: string): string {
  return md
    .replaceAll(/\r\n?/g, "\n")
    .replaceAll(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replaceAll(/```[\s\S]*?(?:```|$)/g, " ")
    .replaceAll(/`[^`\n]*`/g, " ");
}

// What a PR's whole description links: PRs and issues as owner/repo#N (a bare #N is its own repo's), and tracker keys
// ("ENG-310"), in the order written, each once, itself and a bug's cause left out.
export function linksOf(md: string, repo: string, number: number): string[] {
  const text = readable(md);
  const cause = causes(text);
  const self = lc(`${repo}#${number}`);
  const out = new Map<string, { at: number; ref: string }>();
  const add = (ref: string, at: number) => {
    const k = lc(ref);
    if (k !== self && !cause[at] && !out.has(k)) out.set(k, { at, ref });
  };
  for (const m of text.matchAll(PR_REF)) add(m[1] ? `${m[1]}#${m[2]}` : `${m[3] ?? repo}#${m[4]}`, m.index);
  for (const m of text.matchAll(KEY)) {
    const key = m[1] ?? m[2] ?? m[3]!;
    if (key === key.toUpperCase()) add(key, m.index);
  }
  return [...out.values()]
    .toSorted((a, b) => a.at - b.at)
    .slice(0, MAX_LINKS)
    .map((x) => x.ref);
}

export interface Project {
  id: string; // its oldest member's item id, so it keeps its id as it grows
  members: string[]; // item ids: repo by repo (the repo with the oldest PR first), each bottom of a stack first, then by number
  lead: string; // the member whose description names the most others (an overview, a deploy-order banner), else the oldest open one
  repos: string[]; // owner/repo, in the members' order
  key: string; // its membership: what its design and your mark on it are kept for
}

export interface Projects {
  list: Map<string, Project>; // by id: every group of two or more PRs
  of: Map<string, string>; // item id → its project's id
}

// A bot's PR links whatever its template carries (a changelog's PRs); one opened for someone links what they meant.
const reads = (it: Item) => !it.author_bot || !!it.via;

// A PR merged or closed this long before another opened is history that the newer one cites, not a part of its change.
const HISTORY_MS = 3 * 86_400_000;
const span = (it: Item): [number, number] => [
  Date.parse(it.created_at),
  it.state === "open" || !it.closed_at ? Infinity : Date.parse(it.closed_at),
];
function together(a: Item, b: Item): boolean {
  const [[aFrom, aTo], [bFrom, bTo]] = [span(a), span(b)];
  return aTo + HISTORY_MS >= bFrom && bTo + HISTORY_MS >= aFrom;
}

export function buildProjects(items: Item[], stacks: Stacks): Projects {
  const prs = items.filter((i) => i.kind === "pr");
  const byId = new Map(prs.map((it) => [lc(it.id), it]));
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    for (let up = parent.get(r); up !== undefined && up !== r; up = parent.get(r)) r = up;
    for (let y = x, up = parent.get(y); up !== undefined && up !== r; y = up, up = parent.get(y)) parent.set(y, r);
    return r;
  };
  const join = (a: string, b: string) => {
    const [x, y] = [find(a), find(b)];
    if (x !== y) parent.set(x, y);
  };
  for (const it of prs) {
    const id = lc(it.id);
    if (!parent.has(id)) parent.set(id, id);
    const up = stacks.nodes.get(it.id)?.parent;
    if (up) join(id, lc(up));
  }
  const namers = new Map<string, Item[]>();
  for (const it of prs.filter(reads)) for (const l of new Set((it.links ?? []).map(lc))) namers.set(l, [...(namers.get(l) ?? []), it]);
  // A link joins a PR to the PR it names, and the PRs naming one target to each other, unless one is the other's history.
  for (const [k, them] of namers) {
    if (them.length > MAX_HUB) continue;
    const target = byId.get(k);
    for (const [i, a] of them.entries()) {
      if (target && together(a, target)) join(lc(a.id), k);
      for (const b of them.slice(i + 1)) if (together(a, b)) join(lc(a.id), lc(b.id));
    }
  }
  const groups = new Map<string, Item[]>();
  for (const it of prs) {
    const r = find(lc(it.id));
    groups.set(r, [...(groups.get(r) ?? []), it]);
  }
  const list = new Map<string, Project>();
  const of = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const p = projectOf(group, stacks);
    list.set(p.id, p);
    for (const it of group) of.set(it.id, p.id);
  }
  return { list, of };
}

const oldest = (a: Item, b: Item) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

function projectOf(group: Item[], stacks: Stacks): Project {
  const byAge = group.toSorted(oldest);
  const repoRank = new Map<string, number>();
  for (const it of byAge) if (!repoRank.has(lc(it.repo))) repoRank.set(lc(it.repo), repoRank.size);
  const byId = new Map(group.map((it) => [it.id, it]));
  // Stacked members sit with their stack's bottom, lowest first.
  const place = (it: Item): [number, number, number] => {
    const n = stacks.nodes.get(it.id);
    const root = n ? byId.get(n.root) : undefined;
    return [root?.number ?? it.number, n?.depth ?? 0, it.number];
  };
  const members = group
    .toSorted((a, b) => {
      const [x, y] = [place(a), place(b)];
      return repoRank.get(lc(a.repo))! - repoRank.get(lc(b.repo))! || x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    })
    .map((it) => it.id);
  const ids = new Set(group.map((it) => lc(it.id)));
  const names = (it: Item) => new Set((it.links ?? []).map(lc).filter((l) => ids.has(l))).size;
  const [lead] = byAge.toSorted((a, b) => names(b) - names(a) || Number(b.state === "open") - Number(a.state === "open"));
  return {
    id: byAge[0]!.id,
    members,
    lead: lead!.id,
    repos: [...new Set(members.map((id) => byId.get(id)!.repo))],
    key: members.map(lc).toSorted().join(","),
  };
}

// An open PR's project as its card carries it, in a project with two or more open PRs: what's still to land together.
export function projectRef(project: Project, itemOf: (id: string) => Item | undefined, id: string, title: string): ProjectRef | undefined {
  if (itemOf(id)?.state !== "open") return undefined;
  const open = project.members.filter((m) => itemOf(m)?.state === "open");
  if (open.length < 2) return undefined;
  const repos = new Set(open.map((m) => lc(itemOf(m)!.repo))).size;
  return { id: project.id, title, open: open.length, size: project.members.length, repos };
}

export interface RolloutFacts {
  state: (id: string) => Item["state"] | undefined;
  below: (id: string) => string | null | undefined; // the member it's stacked on
  needs: (id: string) => string[]; // what its description says must merge first, as owner/repo#N
}

// A project's PRs in the order they go out, each open one with its deploy group (1 first): the merged ones first, as
// they're out; then the design's groups (one per PR from a design without them), then any open PR it left out, each on its
// own; then the closed ones. Whatever the design says, a PR never deploys before the PR it's stacked on (GitHub merges a
// stack bottom up, so the two may share a deploy) or what its description says it needs: in its own repo it may share
// that PR's deploy, merged after it, and in another it goes in a later deploy.
export function rolloutSteps(
  members: string[],
  rollout: { id: string; group?: number }[],
  f: RolloutFacts,
): { id: string; step: number | null }[] {
  const isOpen = (id: string) => f.state(id) === "open";
  const open = members.filter(isOpen);
  const planned = rollout.filter((r) => members.includes(r.id) && isOpen(r.id));
  const rank = new Map(planned.map((r, i) => [r.id, i]));
  const group = new Map(planned.map((r, i) => [r.id, r.group ?? i + 1]));
  let last = Math.max(0, ...group.values());
  for (const m of open) if (!group.has(m)) group.set(m, ++last);
  const byKey = new Map(open.map((m) => [lc(m), m]));
  const repo = (id: string) => lc(id.slice(0, id.indexOf("#")));
  // What each must not deploy before: [the PR, how many deploys after it at least]. One deploy holds a repo's PRs merged
  // in order, so only a need in another repo waits for the deploy before.
  const waits = new Map(
    open.map((m) => {
      const below = f.below(m);
      const w: [string, number][] = below && group.has(below) ? [[below, 0]] : [];
      for (const n of f.needs(m)) {
        const id = byKey.get(lc(n));
        if (id && id !== m && id !== below) w.push([id, repo(id) === repo(m) ? 0 : 1]);
      }
      return [m, w];
    }),
  );
  // A loop of needs keeps pushing its PRs later: as many passes as PRs end it.
  for (let pass = 0, moved = true; moved && pass <= open.length; pass++) {
    moved = false;
    for (const m of open)
      for (const [w, after] of waits.get(m)!)
        if (group.get(m)! < group.get(w)! + after) {
          group.set(m, group.get(w)! + after);
          moved = true;
        }
  }
  const at = (m: string) => rank.get(m) ?? planned.length + members.indexOf(m);
  const ordered: string[] = [];
  const seen = new Set<string>();
  // In one deploy, what a PR waits on goes first.
  const place = (m: string) => {
    if (seen.has(m)) return;
    seen.add(m);
    for (const [w] of waits.get(m)!) if (group.get(w) === group.get(m)) place(w);
    ordered.push(m);
  };
  for (const m of open.toSorted((a, b) => group.get(a)! - group.get(b)! || at(a) - at(b))) place(m);
  const step = new Map([...new Set(ordered.map((m) => group.get(m)!))].map((g, i) => [g, i + 1]));
  const out = new Set(ordered);
  return [
    ...members.filter((m) => f.state(m) === "merged").map((id) => ({ id, step: null })),
    ...ordered.map((id) => ({ id, step: step.get(group.get(id)!)! })),
    ...members.filter((m) => !out.has(m) && f.state(m) !== "merged").map((id) => ({ id, step: null })),
  ];
}

// Its PRs in the order to review them: the open ones as the design suggests, any it left out as they go out, then the
// merged and closed ones. `out` is the rollout order (rolloutSteps()).
export function reviewSequence(out: { id: string; state: Item["state"] }[], suggested: string[]): string[] {
  const open = new Set(out.filter((m) => m.state === "open").map((m) => m.id));
  const first = new Set(suggested.filter((id) => open.has(id)));
  const rest = (state: Item["state"]) => out.filter((m) => m.state === state && !first.has(m.id)).map((m) => m.id);
  return [...first, ...rest("open"), ...rest("merged"), ...rest("closed")];
}

// The PRs of each deploy group, first first.
export function deployGroups<T extends { id: string; step?: number | null }>(steps: T[]): T[][] {
  const by = new Map<number, T[]>();
  for (const s of steps) if (typeof s.step === "number") by.set(s.step, [...(by.get(s.step) ?? []), s]);
  return [...by.values()];
}

// A queue view lists a project once. Of its members with a card in these sections, the one in the most urgent section
// stands for it, the first in the project's order on a tie (a stack's lowest); the others leave the sections and are
// named on that card's project.folded, in the project's order (and, of its own stack, on stack.folded, bottom first).
// Returns the cards that stand for a project.
export function oneLinePerProject<K extends string>(sections: Record<K, Card[]>, order: readonly K[], p: Projects, s: Stacks): Card[] {
  const at = (id: string) => p.list.get(p.of.get(id)!)!.members.indexOf(id);
  const lead = new Map<string, { card: Card; rank: number }>();
  const members = new Map<string, string[]>();
  const cards = new Map<string, Card>();
  order.forEach((k, rank) => {
    for (const c of sections[k]) {
      if (!c.project) continue;
      const pid = c.project.id;
      members.set(pid, [...(members.get(pid) ?? []), c.id]);
      cards.set(c.id, c);
      const cur = lead.get(pid);
      if (!cur || (cur.rank === rank && at(c.id) < at(cur.card.id))) lead.set(pid, { card: c, rank });
    }
  });
  const leads = new Set([...lead.values()].map((l) => l.card));
  for (const k of order) sections[k] = sections[k].filter((c) => !c.project || leads.has(c));
  for (const card of leads) {
    const folded = members
      .get(card.project!.id)!
      .filter((id) => id !== card.id)
      .toSorted((a, b) => at(a) - at(b));
    const rows = folded.map((id) => cards.get(id)!);
    card.project = { ...card.project!, folded, rows };
    // Its row's snooze takes them all (Desk.act on its link), so it waits only on what each of them can.
    const wake = card.wake_on?.filter((u) => rows.every((c) => c.wake_on?.includes(u)));
    if (wake?.length) card.wake_on = wake;
    else delete card.wake_on;
    const root = s.nodes.get(card.id)?.root;
    const stacked = folded.filter((id) => root !== undefined && s.nodes.get(id)?.root === root);
    if (card.stack) card.stack = { ...card.stack, folded: stacked };
  }
  return [...leads];
}

const DEPTH = 3; // hops followed from a listed PR through the linked PRs the desk holds
const MAX_FOLLOW = 30; // links followed from each listed PR, in the order written

// What listed open PRs' descriptions link, through the PRs the desk holds: the project members it holds, and the refs it
// doesn't, to fetch. Only a PR in the same org is followed, as for dependencies: a description can't send the desk elsewhere.
export function linked(items: Item[], listed: Set<string>): { held: Item[]; missing: string[] } {
  const known = new Map(items.map((i) => [lc(i.id), i]));
  const held = new Map<string, Item>();
  const missing = new Map<string, string>();
  const followed = new Map<string, number>();
  let level = [...listed]
    .flatMap((id) => known.get(lc(id)) ?? [])
    .filter((it) => it.kind === "pr" && it.state === "open" && reads(it))
    .map((it) => ({ x: it, top: it.id }));
  for (let hop = 0; hop < DEPTH && level.length; hop++) {
    const next: typeof level = [];
    for (const { x, top } of level)
      for (const ref of x.links ?? []) {
        if (!ref.includes("#") || !sameOrg(ref, x)) continue;
        const n = followed.get(top) ?? 0;
        if (n >= MAX_FOLLOW) break;
        followed.set(top, n + 1);
        const y = known.get(lc(ref));
        if (!y) missing.set(lc(ref), ref);
        if (y?.kind !== "pr" || held.has(y.id) || listed.has(y.id)) continue;
        // History it cites stays held, so we don't fetch it again, but what that links is no part of this change.
        held.set(y.id, y);
        if (reads(y) && together(x, y)) next.push({ x: y, top });
      }
    level = next;
  }
  return { held: [...held.values()], missing: [...missing.values()] };
}
