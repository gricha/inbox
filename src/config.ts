// Loads and validates config.toml, and writes the first-run default.
import { Result } from "effect";
import { parse, TomlError } from "smol-toml";
import {
  BUCKETS,
  RULE_WEIGHT,
  type BoardConfig,
  type Bucket,
  type BuiltInRules,
  type Config,
  type ConfigError,
  type Rule,
  type RuleBucket,
  type SpaceConfig,
  type TagConfig,
} from "./types.ts";
import { compile, TAG_FIELDS, type Compiled } from "./expr.ts";
import { compileBoard, type CompiledBoard } from "./rules.ts";
import { field, isRecord, oneOf, strings } from "./narrow.ts";
import { DEFAULTS, type Settings } from "./settings.ts";
import { GITHUB_RULES } from "./connectors/github-rules.ts";

export interface LoadedConfig {
  config: Config;
  boards: CompiledBoard[];
  tags: CompiledTag[];
}

// A tag as the desk checks it: its `when` compiled, null when it has none (every hunk).
export interface CompiledTag {
  config: TagConfig;
  when: Compiled | null;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

type Raw = Record<string, unknown>;

// A connector the desk runs, as config.toml sees it: its id (a board's `source`) and the rules its boards may name.
export interface Source {
  id: string;
  rules?: Readonly<Record<string, BuiltInRules>>;
}

const GITHUB: Source = { id: "github", rules: GITHUB_RULES };

// A rule as it's placed: where it was written to go is done with.
function placed(r: Rule): Rule {
  const out = { ...r };
  delete out.after;
  return out;
}

// A board's rules in order: yours first, then the plugin's, each but those switched off, or yours in its place (an own rule
// with its id), followed by yours placed `after` it.
export function resolveRules(set: BuiltInRules, off: readonly string[], own: readonly Rule[]): Rule[] {
  const out = own.filter((r) => r.id === undefined && r.after === undefined).map(placed);
  for (const b of set.rules) {
    const mine = own.find((r) => r.id === b.id);
    if (mine) out.push(placed(mine));
    else if (!off.includes(b.id)) out.push({ ...b });
    out.push(...own.filter((r) => r.after === b.id).map(placed));
  }
  return out;
}

const SORTS = ["waiting", "updated", "newest"] as const;

// smol-toml says which line; a document nested deeper than the stack goes (a RangeError) has none.
function tomlError(e: unknown): ConfigError {
  const line = e instanceof TomlError ? e.line : undefined;
  return { path: line ? `line ${line}` : "toml", message: (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "" };
}

// Settings (sync interval, bots, prompts, ...) come from settings.json; config.toml holds spaces and boards.
export function parseConfig(
  text: string,
  settings: Settings = DEFAULTS,
  sources: readonly Source[] = [GITHUB], // the connectors the desk runs: a board's `source` names one
): { loaded: LoadedConfig | null; errors: ConfigError[] } {
  const parsed = Result.try({ try: (): Raw => parse(text), catch: tomlError });
  if (Result.isFailure(parsed)) return { loaded: null, errors: [parsed.failure] };
  const raw = parsed.success;
  const errors: ConfigError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });

  const known = (obj: Raw, path: string, keys: string[]) => {
    for (const k of Object.keys(obj)) if (!keys.includes(k)) err(path ? `${path}.${k}` : k, `unknown key "${k}"`);
  };
  const table = (v: unknown, path: string): Raw => {
    if (v === undefined) return {};
    if (!isRecord(v)) {
      err(path, "must be a table");
      return {};
    }
    return v;
  };
  const str = (v: unknown, path: string, dflt: string): string => {
    if (v === undefined) return dflt;
    if (typeof v !== "string") {
      err(path, "must be a string");
      return dflt;
    }
    return v;
  };
  const num = (v: unknown, path: string, dflt: number): number => {
    if (v === undefined) return dflt;
    if (typeof v !== "number" || Number.isNaN(v)) {
      err(path, "must be a number");
      return dflt;
    }
    return v;
  };
  const strs = (v: unknown, path: string): string[] => {
    if (v === undefined) return [];
    if (typeof v === "string") return [v];
    const list = strings(v);
    if (!list) {
      err(path, "must be a list of strings");
      return [];
    }
    return list;
  };
  const bucket = (v: unknown, path: string, dflt: Bucket): Bucket => {
    if (v === undefined) return dflt;
    const b = oneOf(BUCKETS, v);
    if (b === undefined) {
      err(path, `must be one of ${BUCKETS.join(", ")}`);
      return dflt;
    }
    return b;
  };
  const ruleBucket = (v: unknown, path: string): RuleBucket => {
    if (v === "judge") return v;
    if (v !== undefined && oneOf(BUCKETS, v) === undefined) {
      err(path, `must be one of ${BUCKETS.join(", ")}, or judge`);
      return "later";
    }
    return bucket(v, path, "later");
  };

  known(raw, "", ["spaces", "boards", "tags"]);

  const spaces: SpaceConfig[] = [];
  const rawSpaces = Array.isArray(raw.spaces) ? raw.spaces : (raw.spaces !== undefined && err("spaces", "must be [[spaces]] tables"), []);
  rawSpaces.forEach((s, i) => {
    const path = `spaces[${i}]`;
    const t = table(s, path);
    known(t, path, ["id", "name", "scope"]);
    const id = str(t.id, `${path}.id`, "");
    if (!id) err(`${path}.id`, "is required");
    else if (spaces.some((x) => x.id === id)) err(`${path}.id`, `duplicate space id "${id}"`);
    spaces.push({ id, name: str(t.name, `${path}.name`, id), scope: str(t.scope, `${path}.scope`, "") });
  });

  const boards: BoardConfig[] = [];
  const compiled: CompiledBoard[] = [];
  const rawBoards = Array.isArray(raw.boards) ? raw.boards : (raw.boards !== undefined && err("boards", "must be [[boards]] tables"), []);
  rawBoards.forEach((b, i) => {
    const path = `boards[${i}]`;
    const t = table(b, path);
    known(t, path, [
      "id",
      "space",
      "name",
      "source",
      "query",
      "queries",
      "filter",
      "priority",
      "rules",
      "builtin",
      "off",
      "default",
      "default_why",
      "sort",
      "caps",
    ]);
    const id = str(t.id, `${path}.id`, "");
    if (!id) err(`${path}.id`, "is required");
    else if (boards.some((x) => x.id === id)) err(`${path}.id`, `duplicate board id "${id}"`);
    else if (!/^[A-Za-z0-9_-]+$/.test(id)) err(`${path}.id`, "use letters, digits, - and _ only");
    const space = str(t.space, `${path}.space`, spaces[0]?.id ?? "");
    if (!spaces.some((s) => s.id === space)) err(`${path}.space`, `no space with id "${space}"`);
    const source = t.source === undefined ? undefined : str(t.source, `${path}.source`, "github");
    if (source !== undefined && !sources.some((c) => c.id === source))
      err(`${path}.source`, `must be one of ${sources.map((c) => c.id).join(", ")}`);
    const queries = [...strs(t.query, `${path}.query`), ...strs(t.queries, `${path}.queries`)];
    if (queries.length === 0 && (source ?? "github") === "github") err(`${path}.queries`, "needs at least one GitHub search query");
    const builtin = t.builtin === undefined ? undefined : str(t.builtin, `${path}.builtin`, "");
    const sets = sources.find((c) => c.id === (source ?? "github"))?.rules ?? {};
    const set = builtin === undefined ? undefined : sets[builtin];
    if (builtin !== undefined && !set)
      err(
        `${path}.builtin`,
        Object.keys(sets).length ? `must be one of ${Object.keys(sets).join(", ")}` : `${source ?? "github"} comes with no rules`,
      );
    const has = (ref: string) => set?.rules.some((r) => r.id === ref) === true;
    const off = strs(t.off, `${path}.off`);
    off.forEach((ref, k) => {
      if (set && !has(ref)) err(`${path}.off[${k}]`, `${builtin} has no rule "${ref}"`);
    });
    if (off.length && builtin === undefined) err(`${path}.off`, "switches off built-in rules: name them with builtin");
    const rawRules = t.rules === undefined ? [] : Array.isArray(t.rules) ? t.rules : (err(`${path}.rules`, "must be a list"), []);
    const own: Rule[] = rawRules.map((r, j) => {
      const rp = `${path}.rules[${j}]`;
      const rt = table(r, rp);
      known(rt, rp, ["when", "bucket", "why", "nocap", "hard", "final", "weight", "id", "after"]);
      const when = str(rt.when, `${rp}.when`, "");
      if (!when) err(`${rp}.when`, "is required");
      if (rt.nocap !== undefined && typeof rt.nocap !== "boolean") err(`${rp}.nocap`, "must be true or false");
      if (rt.hard !== undefined && typeof rt.hard !== "boolean") err(`${rp}.hard`, "must be true or false");
      if (rt.final !== undefined && typeof rt.final !== "boolean") err(`${rp}.final`, "must be true or false");
      const weight = rt.weight === undefined ? undefined : num(rt.weight, `${rp}.weight`, RULE_WEIGHT);
      if (weight !== undefined && (weight < 0 || weight > 10)) err(`${rp}.weight`, "must be from 0 to 10");
      const to = ruleBucket(rt.bucket, `${rp}.bucket`);
      if (rt.hard === true && to === "judge") err(`${rp}.hard`, "a hard rule places the item itself; give it a bucket, not judge");
      if (rt.final === true && to === "judge") err(`${rp}.final`, "a final rule places the item itself; give it a bucket, not judge");
      const ref = rt.id === undefined ? undefined : str(rt.id, `${rp}.id`, "");
      const after = rt.after === undefined ? undefined : str(rt.after, `${rp}.after`, "");
      for (const [key, v] of [
        ["id", ref],
        ["after", after],
      ] as const) {
        if (v === undefined) continue;
        if (builtin === undefined) err(`${rp}.${key}`, "names a built-in rule: name the board's with builtin");
        else if (set && !has(v)) err(`${rp}.${key}`, `${builtin} has no rule "${v}"`);
      }
      if (ref !== undefined && after !== undefined) err(`${rp}.after`, "a rule with an id stands in that rule's place; drop after");
      if (ref !== undefined && off.includes(ref)) err(`${rp}.id`, `"${ref}" is switched off in off; drop one of them`);
      const rule: Rule = {
        when: when || "false",
        bucket: to,
        why: str(rt.why, `${rp}.why`, ""),
        nocap: rt.nocap === true,
        hard: rt.hard === true,
        final: rt.final === true,
      };
      if (weight !== undefined) rule.weight = weight;
      if (builtin !== undefined) rule.own = j;
      if (ref !== undefined) rule.id = ref;
      if (after !== undefined) rule.after = after;
      return rule;
    });
    own.forEach((r, j) => {
      if (r.id !== undefined && own.findIndex((x) => x.id === r.id) < j)
        err(`${path}.rules[${j}].id`, `another rule of yours replaces "${r.id}"`);
    });
    const rules = set ? resolveRules(set, off, own) : own.map(placed);
    const sort = str(t.sort, `${path}.sort`, "waiting");
    if (oneOf(SORTS, sort) === undefined) err(`${path}.sort`, `must be one of ${SORTS.join(", ")}`);
    const caps = table(t.caps, `${path}.caps`);
    known(caps, `${path}.caps`, ["now", "today"]);
    const filter = t.filter === undefined ? undefined : str(t.filter, `${path}.filter`, "");
    const priority = t.priority === undefined ? undefined : str(t.priority, `${path}.priority`, "");
    const board: BoardConfig = {
      id,
      space,
      name: str(t.name, `${path}.name`, id),
      ...(source !== undefined && { source }),
      queries,
      ...(filter && { filter }),
      ...(priority && { priority }),
      rules,
      ...(builtin !== undefined && { builtin }),
      ...(off.length > 0 && { off }),
      default: bucket(t.default, `${path}.default`, "later"),
      default_why: str(t.default_why, `${path}.default_why`, ""),
      sort: oneOf(SORTS, sort) ?? "waiting",
      ...(t.caps !== undefined && {
        caps: {
          ...(caps.now !== undefined && { now: num(caps.now, `${path}.caps.now`, 3) }),
          ...(caps.today !== undefined && { today: num(caps.today, `${path}.caps.today`, 6) }),
        },
      }),
    };
    const c = compileBoard(board, path);
    errors.push(...c.errors);
    boards.push(board);
    compiled.push(c.board);
  });
  if (boards.length === 0 && errors.length === 0) err("boards", "add at least one [[boards]] table");

  const tags: CompiledTag[] = [];
  const rawTags = Array.isArray(raw.tags) ? raw.tags : (raw.tags !== undefined && err("tags", "must be [[tags]] tables"), []);
  rawTags.forEach((x, i) => {
    const path = `tags[${i}]`;
    const t = table(x, path);
    known(t, path, ["id", "name", "bg", "fg", "when", "ask"]);
    const id = str(t.id, `${path}.id`, "");
    if (!id) err(`${path}.id`, "is required");
    else if (tags.some((y) => y.config.id === id)) err(`${path}.id`, `duplicate tag id "${id}"`);
    else if (!/^[A-Za-z0-9_-]+$/.test(id)) err(`${path}.id`, "use letters, digits, - and _ only");
    const name = str(t.name, `${path}.name`, "");
    if (!name) err(`${path}.name`, "is required");
    const colour = (k: "bg" | "fg") => {
      const v = str(t[k], `${path}.${k}`, "");
      if (v && !HEX.test(v)) err(`${path}.${k}`, 'must be a hex colour like "#e6f4ea"');
      return v;
    };
    const bg = colour("bg");
    const fg = colour("fg");
    const when = str(t.when, `${path}.when`, "");
    const ask = str(t.ask, `${path}.ask`, "").trim();
    if (!when && !ask) err(path, "needs a when, an ask, or both");
    const c = when ? compile(when, TAG_FIELDS) : null;
    if (c && Result.isFailure(c)) err(`${path}.when`, c.failure.message);
    const config: TagConfig = { id, name, ...(bg && { bg }), ...(fg && { fg }), ...(when && { when }), ...(ask && { ask }) };
    tags.push({ config, when: c && Result.isSuccess(c) ? c.success : null });
  });

  const config: Config = {
    signals: {
      close_collaborator_min: settings["github.close_collaborator_min"],
      bots: settings["github.bots"],
      my_repos: settings["github.my_repos"],
      my_names: settings["github.my_names"],
    },
    handoff: { prompt: settings["handoff.prompt"], mine: settings["handoff.mine"], issue: settings["handoff.issue"] },
    spaces,
    boards,
    tags: tags.map((t) => t.config),
  };
  return { loaded: errors.length ? null : { config, boards: compiled, tags }, errors };
}

const toml = (s: string) => JSON.stringify(s);

// A bot's PR opened for you assigns you (docs/api.md → Opened for you): the Mentions board's search, so no extra one.
const MY_PRS = [
  `queries = ["is:pr is:open archived:false author:@me", "is:open archived:false assignee:@me -author:@me"]`,
  `filter = "me.author"`,
];

const terms = (scope: string) => scope.toLowerCase().split(/\s+/).filter(Boolean);
const names = (t: string) => /^(org|user|repo):/.test(t);

// The space that takes every org no other names: one that names none itself, only leaving some out (Personal's
// `-org:acme -org:getsentry`), or an empty scope.
export function catchAllOf(spaces: readonly { name: string; scope: string }[]): string | null {
  return spaces.find((s) => !terms(s.scope).some(names))?.name ?? null;
}

// The space an org's items land in: the first that names it (org:acme), else the catch-all unless it leaves the org out;
// null when none takes it.
export function spaceOf(org: string, spaces: readonly { name: string; scope: string }[]): string | null {
  const o = org.toLowerCase();
  const named = spaces.find((s) => terms(s.scope).some((t) => t === `org:${o}` || t === `user:${o}` || t.startsWith(`repo:${o}/`)));
  if (named) return named.name;
  const rest = spaces.find((s) => {
    const t = terms(s.scope);
    return !t.some(names) && !t.includes(`-org:${o}`) && !t.includes(`-user:${o}`);
  });
  return rest?.name ?? null;
}

// A rule as the first-run config writes one: on one line, in this order of keys.
function ruleToml(r: Rule): string {
  const keys = [
    `when = ${toml(r.when)}`,
    `bucket = ${toml(r.bucket)}`,
    `why = ${toml(r.why ?? "")}`,
    r.nocap && "nocap = true",
    r.hard && "hard = true",
    r.final && "final = true",
    r.weight !== undefined && `weight = ${r.weight}`,
  ];
  return `{ ${keys.filter(Boolean).join(", ")} }`;
}

// A board's built-in rules: the line naming them, or (expanded) written out as rules of yours, as configs before them had them.
function builtinLines(set: string, expanded: boolean): string[] {
  const rules = GITHUB_RULES[set]!.rules;
  if (!expanded) return [`builtin = ${toml(set)}`];
  return [`rules = [`, ...rules.map((r) => `  ${ruleToml(r)},`), `]`];
}

// First-run config: one space per work org (the orgs most of your open items live in), plus Personal for the rest. Each board
// names GitHub's rules for it (`builtin`); expanded writes them out instead, as the first-run config did before.
export function defaultConfigText(opts: { workOrgs: string[]; expanded?: boolean }): string {
  const orgs = opts.workOrgs;
  const expanded = opts.expanded === true;
  const personalScope = orgs.map((o) => `-org:${o}`).join(" ");
  const out: string[] = [
    `# Inbox config. Edit it in Settings → GitHub → Searches and rules, or here; the desk reloads it on save.`,
    `# Each [[boards]] table feeds your desk: GitHub searches (the space scope is appended), an optional filter,`,
    `# and rules. The first rule whose \`when\` is true puts the item in a bucket: now, today, blocked, later, fyi, hide.`,
    `# \`builtin\` names the rules GitHub comes with for the board (review, mine, mentions, issues, collaborators): they come`,
    `# after yours and stay as the desk has them, so a release that improves one reaches you. Settings lists them with their ids.`,
    `#   off = ["bot-pr"]                                      switches built-in rules off`,
    `#   { id = "bot-pr", when = "...", bucket = "fyi", ... }   in rules: yours, in that built-in rule's place`,
    `#   { after = "bot-pr", when = "...", bucket = "fyi" }     in rules: yours, right after it (the others in rules go first)`,
    `# Claude then sorts every item, weighing every rule that matches it: \`weight\` (0 to 10, ${RULE_WEIGHT} unless set) says how much`,
    `# one counts. The first matching rule's bucket is where the item sits until Claude answers.`,
    `# A rule with \`hard = true\` is a floor: what it matches never sorts below its bucket (Today for a Now rule), whatever`,
    `# Claude, quiet days or caps say.`,
    `# A rule with \`final = true\` isn't re-sorted by Claude: what it matches stays in its bucket (your pin still lifts it).`,
    `# \`blocked\`: it can't move until something else happens: a PR it needs merging first (pr.blocked: its description says`,
    `# "Requires \u2026", or it's stacked on it), or reviewers you asked. Only rules fill it: Claude never answers blocked. The`,
    `# Blocked page lists it, and a hand-back of a PR another PR blocks waits there until that PR merges.`,
    `# \`caps\` limit Now and Today; overflow moves down a bucket with a note. Pinned and \`nocap\` items don't count, and nor do`,
    `# your PRs in Merging. Caps apply after Claude, so give every board one: a board without caps can fill Now.`,
    `# Expressions: && || ! == != < <= > >= in matches ( ) and len() lower() contains() startswith() any().`,
    `# Fields (me.requested_direct, author.close, pr.ci, ...) are listed beside the editor in Searches and rules and by \`inbox fields\`.`,
    `# Within a bucket, cards sort by rule order (earlier rules first), then \`priority\`, then \`sort\`.`,
    `# \`why\` texts can include fields: "{author.login} asked you".`,
    `# [[tags]] name kinds of hunk on a review's sections ("Types only"): id, name, optional hex bg and fg, and a \`when\``,
    `# (the fields plus chunk.path, chunk.status, chunk.additions, chunk.deletions), an \`ask\` (a yes-or-no about each hunk)`,
    `# or both. The AI review answers each ask as it reads the diff.`,
    `# Sync interval, bots, notifications and agents' prompts are in Settings (settings.json).`,
  ];
  const spaces: { id: string; name: string; scope: string }[] = orgs.map((o) => ({ id: o, name: o, scope: `org:${o}` }));
  spaces.push({ id: "personal", name: "Personal", scope: personalScope });
  for (const s of spaces) out.push(``, `[[spaces]]`, `id = ${toml(s.id)}`, `name = ${toml(s.name)}`, `scope = ${toml(s.scope)}`);

  for (const s of spaces) {
    const work = s.id !== "personal";
    out.push(
      ``,
      `# ── ${s.name} ──`,
      ``,
      `[[boards]]`,
      `id = ${toml(`${s.id}-review`)}`,
      `space = ${toml(s.id)}`,
      `name = "PRs to review"`,
      `queries = [`,
      `  "is:pr is:open archived:false review-requested:@me",`,
      `  "is:pr is:open archived:false reviewed-by:@me -author:@me",`,
      `]`,
      `filter = "!item.draft && (me.requested || me.pushed_since_review)"`,
      `priority = "author.engaged_90d"   # within a bucket: people you work with most first, then longest waiting`,
      `sort = "waiting"`,
      `caps = { now = 3, today = 6 }`,
      `default = "later"`,
      `default_why = "review requested"`,
      ...builtinLines("review", expanded),
      ``,
      `[[boards]]`,
      `id = ${toml(`${s.id}-mine`)}`,
      `space = ${toml(s.id)}`,
      `name = "My PRs"`,
      ...MY_PRS,
      `sort = "updated"`,
      `caps = { now = 3, today = 6 }`,
      `default = "later"`,
      `default_why = "waiting on reviewers"`,
      ...builtinLines("mine", expanded),
      ``,
      `[[boards]]`,
      `id = ${toml(`${s.id}-mentions`)}`,
      `space = ${toml(s.id)}`,
      `name = ${toml(work ? "Mentions & assigned" : "Issues & mentions")}`,
      `queries = [`,
      `  "is:open archived:false mentions:@me -author:@me",`,
      `  "is:open archived:false assignee:@me -author:@me",`,
      ...(work ? [] : [`  "is:issue is:open archived:false author:@me",`]),
      `]`,
      `filter = "item.updated_hours < 2160 && (item.activity_hours < 336 || me.assignee)"`,
      `sort = "updated"`,
      `caps = { now = 3, today = 6 }`,
      `default = "fyi"`,
      `default_why = "mentions you"`,
      ...builtinLines(work ? "mentions" : "issues", expanded),
    );
  }
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------- a board's built-in rules in config.toml

// Splits config.toml into what comes before the first [[boards]] and one piece per board; null when that isn't one to a board.
function boardTables(text: string, count: number): string[] | null {
  const parts = text.split(/(?=^\[\[boards\]\][ \t]*(?:#[^\n]*)?\r?$)/m);
  if (!(parts[0] ?? "").startsWith("[[boards]]")) return parts.length === count + 1 ? parts : null;
  return parts.length === count ? ["", ...parts] : null;
}

// Where a board's own keys end: its next table, a sub-table or another kind's.
const tableEnd = (part: string) => {
  const next = /^[ \t]*\[\[?[ \t]*[A-Za-z_"']/m.exec(part.slice(part.indexOf("\n") + 1));
  return next ? part.indexOf("\n") + 1 + next.index : part.length;
};

// Switches one of a board's built-in rules on or off in config.toml's text, as its `off` list says; null when this can't
// (no such board, or its `off` isn't on one line). Leaves the text as it is when it already says so.
export function switchBuiltIn(text: string, board: string, rule: string, on: boolean): string | null {
  const parsed = Result.try({ try: (): Raw => parse(text), catch: tomlError });
  if (Result.isFailure(parsed) || !Array.isArray(parsed.success.boards)) return null;
  const raw: unknown[] = parsed.success.boards;
  const i = raw.findIndex((b) => field(b, "id") === board);
  const parts = boardTables(text, raw.length);
  if (i < 0 || !parts) return null;
  const part = parts[i + 1]!;
  const own = part.slice(0, tableEnd(part));
  const off = field(raw[i], "off");
  const was = Array.isArray(off) ? off.map(String) : [];
  const next = on ? was.filter((x) => x !== rule) : was.includes(rule) ? was : [...was, rule];
  if (next.length === was.length && next.every((x, k) => x === was[k])) return text;
  const line = `off = [${next.map(toml).join(", ")}]`;
  const at = /^([ \t]*)off[ \t]*=[ \t]*\[[^\n\]]*\][ \t]*(#[^\n]*)?(\r?\n|$)/m.exec(own);
  let edited: string;
  if (at) {
    const tail = at[2] ? ` ${at[2]}` : "";
    edited = own.slice(0, at.index) + (next.length ? `${at[1]}${line}${tail}${at[3]}` : "") + own.slice(at.index + at[0].length);
  } else {
    if (/^[ \t]*off[ \t]*=/m.test(own)) return null;
    const head = /^([ \t]*)builtin[ \t]*=[^\n]*(\r?\n|$)/m.exec(own);
    if (!head) return null;
    const end = head.index + head[0].length;
    edited = own.slice(0, end) + (head[2] ? "" : "\n") + `${head[1]}${line}\n` + own.slice(end);
  }
  parts[i + 1] = edited + part.slice(own.length);
  return parts.join("");
}
