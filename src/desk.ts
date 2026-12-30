// The desk: runs the connectors, keeps the event log, and serves the classified views and local actions.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Cache, Cause, Deferred, Duration, Effect, Exit, Fiber, Option, Result, Schema } from "effect";
import { stopAll } from "./children.ts";
import {
  AmbiguousRef,
  BadRequest,
  Busy,
  ClaudeBadOutput,
  ClaudeNotLoggedIn,
  Conflict,
  Forbidden,
  fsError,
  messageOf,
  NoCheckout,
  NotFound,
  ReviewersNotAsked,
  Stale,
  Unavailable,
  Upstream,
  type ClaudeError,
  type CommandError,
  type CommandTimeout,
  type FsError,
  type GitHubError,
  type GitHubReadError,
  type GitHubWriteError,
  type UnsafeArgument,
} from "./errors.ts";
import { CHECKOUT_FAILED, type Checkout } from "./checkout.ts";
import { Automations, canOf } from "./automations.ts";
import { cardOrder, Urgency } from "./urgency.ts";
import { asksOf, tagsOf } from "./tags.ts";
import { Light } from "./light.ts";
import { Attributions } from "./attribution.ts";
import { Placements } from "./placements.ts";
import { askOf, GONE, Jobs } from "./jobs.ts";
import type { GitHub } from "./github/index.ts";
import type { GitHubWriter, InlineThread } from "./github/write.ts";
import { KEEP_RESOLVED, type Connector, type NewEvent } from "./connectors/connector.ts";
import { GitHubConnector } from "./connectors/github.ts";
import { openLink, Sessions, type Roots } from "./connectors/sessions.ts";
import { docOf, docsDir, loadDoc, saveDoc } from "./doc.ts";
import { linkRef, permalink, placeOf } from "./links.ts";
import { renderDoc, renderText } from "./render.ts";
import { resolution, type Resolution } from "./resolve.ts";
import { buildStacks, grouped, stackRef, stackView, type Seat, type Stacks } from "./stacks.ts";
import {
  buildProjects,
  deployGroups,
  oneLinePerProject,
  projectRef,
  reviewSequence,
  rolloutSteps,
  type Project,
  type Projects,
} from "./projects.ts";
import { DESIGN_SCHEMA, designOf, designPrompt, rolloutAgain, rolloutBreaks, type DesignMember } from "./design.ts";
import {
  adoptable,
  andMore,
  askedAt,
  shortRef,
  mergeLine,
  mergeOwed,
  mergeReviewed,
  owesReply,
  peopleOf,
  readyToMerge,
  rerequestable,
  stage,
  standings,
  verdicts,
  waitsOn,
} from "./stage.ts";
import { blockedOrder, dependencies, type DepFacts } from "./deps.ts";
import { chains, loopThrough, type Chains, type NodeState } from "./after.ts";
import { arrange, askOrder, bare, rankAt, SECTION_WORD } from "./order.ts";
import type {
  DocSaved,
  InlineAt,
  Action,
  ActivityPage,
  AgentStatus,
  McpAdd,
  McpView,
  SetupAgent,
  SetupView,
  AiReview,
  DeepNote,
  DeepReview,
  Ask,
  AsksView,
  IssueReview,
  AskAbout,
  AskLines,
  AskPlace,
  Automation,
  AutomationItem,
  Inquiry,
  Note,
  NoteButton,
  Stuck,
  AskNote,
  NotesView,
  InquiryLink,
  InquiryOption,
  InquiryView,
  BoardConfig,
  BoardSummary,
  BoardView,
  Bucket,
  Card,
  BuiltInBoard,
  ConfigDoc,
  ConfigError,
  Context,
  FirstPass,
  FocusView,
  GitHubAction,
  Handoff,
  InflightRow,
  InflightView,
  Item,
  ItemAgent,
  ItemDetail,
  ItemState,
  SessionCard,
  SessionView,
  Job,
  Criterion,
  JudgeSignal,
  JudgeStep,
  Overview,
  Paused,
  Placement,
  PlacingRule,
  Preflight,
  PreviewResult,
  QueueView,
  ReviewFile,
  Reviewer,
  ReviewView,
  SettingsView,
  SettingValue,
  Signals,
  Stack,
  Status,
  ProjectDesign,
  ProjectMember,
  ProjectRef,
  ProjectSide,
  ProjectView,
  UpdateView,
  UsageView,
  WaitingStep,
  Work,
  InboxSection,
  Recommendation,
} from "./types.ts";
import {
  noteRef,
  type NoteRef,
  isNoteRef,
  noteIdOf,
  isAskRef,
  askIdOf,
  NOTE_PREFIX,
  ASK_PREFIX,
  AGENT_NAME,
  AGREE,
  byPart,
  DISAGREE,
  INBOX_SECTIONS,
  isCoordinator,
  isSessionRef,
  noteOrder,
  placeNotes,
  RANK,
  SECRET_SET,
  UNTIL,
  untilTime,
} from "./types.ts";
import { meterTo, WORK } from "./usage.ts";
import { decodeEach, field, isKeyOf, isRecord, keysOf, oneOf, str, strings } from "./narrow.ts";
import { detached, report, webSentry } from "./sentry.ts";
import { Runner } from "./runner.ts";
import { Shared } from "./shared.ts";
import { AGENTS, agentView, githubView } from "./setup.ts";
import { RELEASES, Updates, type AppUpdater } from "./updates.ts";
import { catchAllOf, parseConfig, spaceOf, switchBuiltIn, type LoadedConfig } from "./config.ts";
import { analyze, happened, plainWhy, waitable, type Analysis } from "./signals.ts";
import {
  classify,
  placedBy,
  queueOrder,
  signalKey,
  weightOf,
  type BoardResult,
  type CompiledBoard,
  type Entry as RuleEntry,
} from "./rules.ts";
import { compile, renderTemplate } from "./expr.ts";
import { emptyState, Store, type StateRow } from "./store.ts";
import {
  ActedSchema,
  AddedSchema,
  AiReviewSchema,
  arrayOf,
  AskSchema,
  type Blocked,
  type IssueFail,
  IssueReviewSchema,
  KeptInquirySchema,
  MergingSchema,
  NoteSchema,
  PrTextSchema,
  SortedSchema,
  type Acted,
  type Merging,
  type Sorted,
} from "./kv.ts";
import { inQuietHours, notify } from "./notify.ts";
import { deepGuide, deepOf, deepPrompt, deepSchema, gradeOf, pictureOf, stepsOf } from "./deep.ts";
import {
  agentDir,
  agentDown,
  forgetCodexServers,
  forgetOpencodeServers,
  notLoggedIn,
  pausedWords,
  reviewOrder,
  saidOf,
  type AgentRuns,
  type ClaudeAnswer,
  type FetchPrError,
  type PrSaid,
  type PrText,
  type YourMcp,
} from "./review.ts";
import * as agents from "./agents.ts";
import { factsOf, typeOf } from "./itemtype.ts";

import { Judge, JudgeAnswerSchema, judgeKey, sortKey, textHash } from "./judge.ts";
import { readOwnSkill, REVIEW_SKILL_VERSION, type OwnSkill } from "./connectors/github-review.ts";
import { fixAskText, readOwnIssueSkill, type FetchIssueError, type IssueRun, type IssueText, type OwnIssueSkill } from "./issue.ts";
import { Conversations, talked } from "./conversation.ts";
import { checksView } from "./checks.ts";
import { AGENT, askLine, Coordinator, ITEM_SEAT, itemAgentName, itemSeat, MERGING, REBASE, wakeFor } from "./coordinator.ts";
import { modelsOf, type AgentModels } from "./models.ts";
import {
  checkSetting,
  effective,
  RENAMED,
  isSecret,
  readSecrets,
  readSettings,
  SECTIONS,
  secretsPath,
  secretsRefused,
  agentDefs,
  agentName,
  settingDef,
  masked,
  settingsPath,
  writeSecrets,
  writeSettings,
  type Settings,
  type SettingsFile,
} from "./settings.ts";

const HOUR = 3_600_000;
const ITEM_ACTIVITY = 8;
const NO_CONTEXT: Context = { me: "", teams: [], affinity: {}, repo_prs: {}, orgs: {}, refreshed_at: "" };
// What a note's undo puts back: the note as it was, and the chain step it was.
const NoteUndoSchema = Schema.Struct({ note: NoteSchema, after: arrayOf(Schema.String) });
const HeldReceiptsSchema = arrayOf(Schema.Struct({ title: Schema.String, body: Schema.String }));
const dropPlace = (n: Note): Note => {
  const { place: _, ...rest } = n;
  return rest;
};
const stateOf = (s: StateRow): ItemState => {
  const { snoozed_at: _, acked_at: __, ...state } = s;
  return state;
};
const ACTIVE = { done_at: null, snooze_until: null, snooze_when: null, snoozed_at: null, muted: false } satisfies Partial<StateRow>; // what statusOf() calls active
const QUICK_LINES = 200; // at most this many lines changed for a PR to be quick to review
const WARM_AT_ONCE = 3; // the main page's diffs and conversations fetched ahead after a sync, this many at a time
const CHECKS_KEPT = 200; // PRs whose checks are kept, the least recently asked for going first
const SENDBACK_ROUNDS = 3; // a draft's findings go back to its session at most this many times; then it's on your desk
const SENDBACK_HOLD = 3 * 60 * 60_000; // how long a draft sent back waits for its session's push before it's on your desk anyway
// What a draft's session is told: the findings, each where it is and what it asks, and what happens next.
const sendBackText = (it: Item, me: string, found: DeepNote[]): string =>
  [
    `Inbox reviewed your draft ${it.url} at ${it.head_oid.slice(0, 7)} before it goes to @${me}, and found ${found.length === 1 ? "this" : `these ${found.length}`} to fix:`,
    "",
    ...found.map(
      (n, i) =>
        `${i + 1}. ${n.kind === "blocker" ? "Blocker" : "Issue"}${n.at ? ` at ${n.at}` : ""}: ${n.text}${n.ask ? ` ${n.ask}` : ""}${n.evidence ? `\n   Evidence: ${n.evidence}` : ""}`,
    ),
    "",
    `Fix what holds up and push to ${it.head_ref ?? "its branch"}: the desk reviews it again. If one is wrong, say why in the PR description. Leave it a draft.`,
  ].join("\n");
const CHECKOUT_RETRY = 2 * 60_000; // a checkout that failed costs no agent call: tried again soon
const AI_RETRY = 30 * 60_000; // how long failures in a row pause AI reviews nobody asked for
const AGAIN_MS = 6 * 3_600_000; // an issue that moved on, or someone else's pushed PR, is reviewed again at most this often; opening it asks at once
const ISSUE_RETRY_MS = 3_600_000; // a failed try on a version of an issue waits this long
const AI_PAUSE_AFTER = 2; // failures in a row (an expired login fails every PR) that pause AI reviews nobody asked for, for AI_RETRY
const agentKey = (s: Settings) => JSON.stringify([s["review.auto_ai"], agents.driverOf(s["agent.harness"])]);
const searchKey = (s: Settings) => JSON.stringify([s["github.bots"], s["github.close_collaborator_min"]]); // {close_authors}
const LANDED = 3 * 24 * HOUR; // a PR in Merging that merged or closed stays there this long
const RESOLVED_SHOWN = 24 * HOUR; // Resolved lists the last day
const MAX_LINE = 300; // a hand-back's why, a note, a hand-off's why
const UNASKED = "nobody's asked to review it: add reviewers";
// Why a merge that's yours is on top of your desk whatever your rules say: its author can't merge it (mergeOwed()).
const owedWhy = (author: string) => `yours to merge: ${author} can't`;
const STUCK_READY = 20 * 60_000; // a PR in Merging ready to merge this long, unmerged, comes back to you
const STUCK_REMIND = 3 * HOUR; // a stuck agent notifies again after this
const spanOf = (ms: number) => (ms < HOUR ? `${Math.round(ms / 60_000)}m` : `${Math.floor(ms / HOUR)}h`);
const UNASKED_AFTER = 10 / 60; // hours: a workflow or CODEOWNERS asks someone within moments of a PR opening or going ready
const MAX_FROM = 60; // which task sends it, as an inquiry's from
const MAX_REPLY = 5_000;
// What each More menu write does to % (the item), and what it did.
const GITHUB_VERB: Record<GitHubAction, [string, string]> = {
  close: ["close %", "closed %"],
  draft: ["convert % to a draft", "converted % to a draft"],
  ready: ["mark % ready for review", "marked % ready for review"],
  merge: ["merge %", "merged %"],
  reopen: ["reopen %", "reopened %"],
  request_changes: ["request changes on %", "requested changes on %"],
  rerequest: ["re-request review on %", "re-requested review on %"],
  unrequest: ["remove you as a reviewer of %", "removed you as a reviewer of %"],
};
const MAX_ASK = 2_000; // your words to the coordinator, and your answer to an agent's question
const MAX_ANSWER = 6_000; // the coordinator's answer: room for a list and a few lines of code, as an inquiry's context
const ASKS_KEPT = 200;
const ITEM_AGENTS = 5; // live item agents at most: past it, the least recently used idle one is let go
const INQUIRIES_KEPT = 100;
const ALLOW = "Allow"; // the answer to "Allow pushes to <pr>?" that sets its grant
const MAX_CONTEXT = 6_000; // an inquiry's context
const MIN_CONTEXT = 200; // a few sentences: the owner decides from its page alone
const MAX_LINKS = 12;
// what can't be seen or reorders what can: C0 but tab and newline, DEL, C1, bidi marks, zero-width marks, invisible operators, tags
const INVISIBLE =
  // oxlint-disable-next-line no-control-regex -- paragraphs stay; anything else invisible goes, bidi marks too
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;

export interface Entry {
  item: Item;
  analysis: Analysis;
  state: StateRow;
  status: Status;
  isNew: boolean;
  resolved: Resolution | null;
  inflight: boolean; // your open PR, handed off for merge: Merging has it, not the queue's buckets
  rebasing: boolean; // your open PR the desk gave the coordinator only to rebase: it stays on your Inbox meanwhile
  activityAt: string; // its activity, or a later merge of a PR it needs: what done and snoozes compare with
}

export interface Snapshot {
  rev: number;
  at: number;
  entries: Map<string, Entry>;
  reviews: Map<string, AiReview>;
  boards: Map<string, { result: BoardResult; queries: string[]; unfetched: string[]; error?: string }>;
  best: Map<string, Placement>; // best placement across boards, active items only
  needs: Map<string, string>; // PRs the coordinator handed back, or ready ones nobody's asked to review: why, at the top
  unasked: Set<string>; // your ready PRs nobody's asked to review: their call to action is Add reviewers
  pins: Map<string, string>; // who pinned each pinned item: "them", or "the coordinator"
  auto: Map<string, string>; // an automation's pin: "<its name>: <its why>"
  acted: Map<string, string>; // an automation's snooze, done or mute, while it stands: "<its name>: <its why>"
  handed: Map<string, Handoff>; // an agent's hand-off: why it's on your desk, until you act on it
  stacks: Stacks;
  projects: Projects; // PRs that make one change together (src/projects.ts)
  deps: Map<string, DepFacts>; // open PRs' dependency facts (src/deps.ts)
  links: Map<string, string[]>; // your "after" links: each step's prerequisites (src/after.ts)
  chains: Chains; // what waits on them, and under which head
  steps: Map<string, WaitingStep[]>; // each head's waiting steps, as its Card or Note carries them
  parked: Set<string>; // heads that don't need you now: Blocked lists them with their chain, whatever their pin or section
  judging: Map<string, { signals: JudgeSignal[]; key: string }>; // while the judge is on: what it weighs for each item, and its answer's key
}

// Without it a pin no board places (inbox_add's, or one a board's search dropped) would be on no page at all.
const ADDED: CompiledBoard = {
  config: { id: "added", space: "", name: "Added", queries: [], rules: [], default: "today", default_why: "you added it", sort: "updated" },
  filter: null,
  priority: null,
  rules: [],
};
const boardsOf = (loaded: LoadedConfig) => [...loaded.boards, ADDED];

// An automation's sort and a criterion's yes, as the judge weighs them beside the rules (docs/api.md → The judge).
const SORT_WEIGHT = 8;
const sortSignal = (s: Sorted): JudgeSignal => ({
  from: `automation ${s.name}`,
  bucket: s.bucket,
  why: s.why,
  weight: SORT_WEIGHT,
  key: signalKey(["automation", s.automation, s.bucket, s.why]),
});
const criterionSignal = (c: Criterion): JudgeSignal => ({
  from: `criterion ${c.name}`,
  why: "says yes",
  weight: c.weight ?? 1,
  key: signalKey(["criterion", c.id]),
});
// What a sort of the item holds for: the item as it is (sortKey), with its pin.
const sortKeyOf = (e: Entry, pin?: string) => sortKey(e.item, e.analysis.activity_at, pin, e.analysis.signals.pr.blocker);
// No automation sorts or clears a review asked of you by name: that's the judge's to weigh, and yours.
const ASKED_BY_NAME = "it's a review asked of you by name";
const AT: Record<Bucket, string> = { now: "Now", today: "Today", blocked: "Blocked", later: "Later", fyi: "FYI", hide: "Hidden" };

// In Merging rather than anywhere in the queue: handed off, and not snoozed, muted or done.
const laneOwned = (e: Entry) => e.inflight && e.status === "active";

// The queue's sections, most urgent first: a project's row is its PR in the first.
const ROW_RANK = ["now", "today", "blocked", "later", "fyi"] as const;
// What a project's row (Desk.act on its link) does to every PR it stands for.
const PROJECT_ACTIONS = ["done", "snooze", "mute", "urgent", "standard", "fyi"] as const;

// Whom a row says it's by: you, the person a bot opened it for, or its author.
const byOf = (e: Entry): string => {
  const person = e.analysis.attribution?.person;
  return e.analysis.signals.me.author ? "you" : person ? person.replace(/^@/, "") : e.item.author;
};

// Your notes on the Inbox, due ones first; not those whose reminder is still to come.
const onInbox = (v: NotesView): Note[] => [...v.due, ...v.urgent, ...v.open, ...v.fyi];

export interface DeskOptions {
  home: string;
  github: GitHub;
  now?: () => Date;
  notify?: (title: string, body: string) => void;
  log?: (msg: string) => void;
  review?: ReviewDeps; // diffs and AI reviews; without it the review view has no diff and no AI
  issues?: IssueDeps; // issues' pre-reviews; without it issues get none
  writer?: GitHubWriter; // the desk's GitHub writes; without it they're off
  decisions?: string; // the Decisions API's URL, in place of OpenRouter's: tests point it at a local server
  mcpUrl?: string; // its /mcp, which a Codex run is given as the desk's own MCP server
  sessions?: Roots; // where the Sessions source reads; tests point it at fixtures
  open?: (url: string) => Effect.Effect<void, CommandError>; // opens a session's link on this computer; tests record it
  app?: AppUpdater; // the packaged app running this desk: what a newer release is checked against, and its install
}

const UNTILS = keysOf(UNTIL);

// Through a symlink to the real file, swapped in whole so a watcher never reads half of it.
const replaceFile = Effect.fnUntraced(function* (file: string, text: string, backup = false): Effect.fn.Return<void, FsError> {
  const real = fs.existsSync(file) ? yield* Effect.try({ try: () => fs.realpathSync(file), catch: fsError("realpath", file) }) : file;
  if (backup)
    yield* Effect.try({
      try: () => {
        fs.copyFileSync(real, `${real}.bak`);
      },
      catch: fsError("copy", real),
    });
  yield* Effect.try({
    try: () => {
      fs.writeFileSync(`${real}.tmp`, text);
    },
    catch: fsError("write", `${real}.tmp`),
  });
  yield* Effect.try({
    try: () => {
      fs.renameSync(`${real}.tmp`, real);
    },
    catch: fsError("rename", real),
  });
}, Effect.uninterruptible);

// What resolving a ref fails with: the rules have errors, no such item, or several.
export type RefError = Unavailable | NotFound | AmbiguousRef;
// What act fails with, and so what a write's done after it can: the item went, or the rules broke, since it was checked.
type ActError = RefError | Forbidden | Conflict | BadRequest;
// What a GitHub write the desk sends fails with, besides its own checks: the same write on its way, or GitHub refused it.
type WriteError = ActError | Stale | Busy | Upstream;
// How long GitHub's answer to who you can ask to review is kept.
const REVIEWERS_KEEP_MS = 15 * 60_000;
// What GitHub said, passed on after the desk's words. Its own error is the cause, which nothing reported: Sentry sees it.
const upstream =
  (said: string) =>
  (err: GitHubError): Upstream =>
    new Upstream({ message: `${said}${err.message}`, cause: err });

export interface ReviewDeps {
  fetchPr(item: Item, since?: string): Effect.Effect<PrText, FetchPrError>;
  generate(
    item: Item,
    s: Signals,
    why: string,
    pr: PrText,
    dir: string,
    agent: agents.DriverId,
    runs: AgentRuns, // your agent's model and effort: every review names them
    code?: string,
    mcp?: YourMcp,
  ): Effect.Effect<AiReview, CommandError | ClaudeError>;
  checkout?(item: Item): Effect.Effect<Checkout, NoCheckout>; // the PR's head from your clone, for the agent to read
  deep?(
    prompt: string,
    dir: string,
    schema: object,
    agent: agents.DriverId,
    runs: AgentRuns,
  ): Effect.Effect<ClaudeAnswer, CommandError | ClaudeError>; // a deep review's run in that checkout, on your agent
  design?(
    prompt: string,
    dir: string,
    schema: object,
    agent: agents.DriverId,
    runs: AgentRuns,
    again?: (answer: unknown) => string | null, // a follow-up in the same conversation, once: its rollout sent back
  ): Effect.Effect<ClaudeAnswer, CommandError | ClaudeError>; // a project's design on your agent, in a scratch folder it may clone into
  loggedIn?(agent: agents.DriverId): Effect.Effect<boolean>; // the CLI's own status command; absent: nothing checks it
  installed?(agent: agents.DriverId): boolean; // its CLI is on PATH; absent: none is
}

export interface IssueDeps {
  fetch(item: Item): Effect.Effect<IssueText, FetchIssueError>;
  generate(item: Item, t: IssueText, run: IssueRun): Effect.Effect<IssueReview, CommandError | ClaudeError>;
  clone(repo: string): string | null; // your local clone of the repo, for reading its code
}

// What a PR's diff fails with: a desk without diffs, or the fetch. And an AI review: that, or claude.
type PrTextError = Conflict | FetchPrError;
type AiError = PrTextError | NoCheckout | CommandError | ClaudeError;
type IssueError = Conflict | FetchIssueError | ClaudeError;

const PER_AGENT = ["agent.coordinator_model", "agent.coordinator_effort", "agent.light_model", "agent.light_effort"] as const;

// What most of the desk's modules need of it; each adds the few of its own it calls.
export type Core = Pick<
  Desk,
  "store" | "runner" | "log" | "changed" | "now" | "settings" | "stopped" | "home" | "me" | "snapshot" | "loaded" | "notify" | "mayNotify"
>;

export class Desk {
  store: Store;
  gh: GitHubConnector;
  connectors: Connector[];
  home: string;
  mcpUrl: string | null;
  configPath: string;
  settingsPath: string;
  settings: Settings;
  settingsOverrides: Record<string, SettingValue> = {};
  settingsRaw: Record<string, unknown> | null = {};
  secretsRaw: Record<string, unknown> | null = {}; // secrets.json as last read; null for one that couldn't be
  settingsErrors: ConfigError[] = [];
  settingsText: string | null = ""; // as last read: "" for none, null for one that couldn't be read
  now: () => Date;
  notifyFn: (title: string, body: string) => void;
  log: (msg: string) => void;
  review: ReviewDeps | null;
  issues: IssueDeps | null;
  writer: GitHubWriter | null;
  githubError: GitHubReadError | Upstream | null = null; // why a first run couldn't read GitHub yet: no config until it can
  decisions: string | undefined;
  judge: Judge;
  convos: Conversations;
  coordinator: Coordinator; // gets what you hand off merged
  yourAgent: Coordinator; // answers what you ask, apart, so a merge never holds up a question
  itemAgents = new Map<string, Coordinator>(); // each item's own, least recently used first (kv item_agents)
  itemCap = ITEM_AGENTS;
  letGo = new Map<string, Promise<void>>(); // a capped item agent's stop, which its next one waits for
  sessions: Sessions;
  opener: (url: string) => Effect.Effect<void, CommandError>;
  automations: Automations;
  urgency: Urgency; // the Inbox's sections and order: criteria and scores
  light: Light; // the light model: what sorts, scores, answers your rules' questions and reads small facts
  attributions: Attributions; // the light model's read of whom a bot's PR is for, where no line says
  placements: Placements; // each item's log: where it stood and why, each time that changed
  jobs: Jobs; // the work Claude owes the owner
  updates: Updates; // a newer Inbox than the packaged app running this desk

  loaded: LoadedConfig | null = null;
  configText = "";
  configErrors: ConfigError[] = [];
  rev = 0;
  listeners = new Set<(rev: number) => void>();
  notifyListeners = new Set<(title: string, body: string) => void>();
  waiters = new Set<() => void>(); // long-polls on the event log
  snap: Snapshot | null = null;
  stopped = false;
  private noteTimer: ReturnType<typeof setInterval> | null = null;
  generating = new Shared<AiReview, AiError>(this, "ai_review"); // the AI reviews on their way, each a running job
  issueRuns = new Shared<IssueReview, IssueError>(this, "issue_review"); // issues' pre-reviews on their way, one at a time
  aiFailures = 0; // in a row, across PRs
  aiLastFailed: string | null = null; // the PR of the latest: its retries aren't more in a row
  aiPaused: { why: string; until: number } | null = null;
  fetching = new Shared<PrText, FetchPrError>(this, "diff"); // the diffs on their way
  private readonly designing = new Map<string, string>(); // projects whose design your agent is writing: when it started
  // PRs' checks one by one, by `<id> <node id> <detail_at>`: kept until a sync next refreshes the PR, so a review's list
  // is no older than its "CI passing"; a failed fetch isn't kept, and callers asking at once share one.
  checkRuns = Effect.runSync(
    Cache.makeWith((key: string) => this.gh.api.checks(key.split(" ")[1]!), {
      capacity: CHECKS_KEPT,
      timeToLive: (exit) => (Exit.isFailure(exit) ? Duration.zero : Duration.infinity),
    }),
  );
  warming = false;
  warmAgain = false; // a sync landed while warming: go round once more
  approving = new Set<string>(); // items with a GitHub write on its way (approve, ready, the More menu's)
  approvedHere = new Map<string, string>(); // id → the commit you approved that keeps it for Hand off, before GitHub reads back
  wrote = new Map<string, string>(); // a More menu write's item → its updated_at then: nothing more till a read shows the change
  sending = new Set<string>(); // conversations a reply is on its way to
  private readonly storeClosed = Deferred.makeUnsafe<void>(); // by stop(), or the last write in flight then (closeIfIdle)
  readonly runner: Runner; // the work nobody waits on: see runner.ts

  constructor(opts: DeskOptions) {
    this.home = opts.home;
    this.mcpUrl = opts.mcpUrl ?? null;
    this.now = opts.now ?? (() => new Date());
    this.notifyFn = opts.notify ?? notify;
    this.log =
      opts.log ??
      ((m) => {
        console.error(`[desk] ${m}`);
      });
    this.runner = new Runner(
      (m) => {
        this.log(m);
      },
      report,
      detached,
    );
    this.review = opts.review ?? null;
    this.issues = opts.issues ?? null;
    this.writer = opts.writer ?? null;
    this.decisions = opts.decisions;
    fs.mkdirSync(this.home, { recursive: true });
    this.configPath = path.join(this.home, "config.toml");
    this.settingsPath = settingsPath(this.home);
    this.settings = this.readSettings();
    this.store = new Store(path.join(this.home, "desk.db"));
    this.jobs = new Jobs(this);
    this.gh = new GitHubConnector(this, opts.github);
    this.connectors = [this.gh];
    this.light = new Light(this);
    this.attributions = new Attributions(this);
    this.placements = new Placements(this);
    this.judge = new Judge(this);
    this.convos = new Conversations(this);
    this.coordinator = new Coordinator(this, MERGING);
    this.yourAgent = new Coordinator(this, AGENT);
    this.sessions = new Sessions(this, opts.sessions);
    this.opener = opts.open ?? openLink;
    this.automations = new Automations(this);
    this.urgency = new Urgency(this);
    this.updates = new Updates({
      latest: () => this.gh.api.latestRelease(`${RELEASES.owner}/${RELEASES.repo}`),
      app: opts.app ?? null,
      runner: this.runner,
      log: (m) => {
        this.log(m);
      },
      changed: () => {
        this.changed();
      },
    });
  }

  // Sync state across connectors: busy if any is, the first error, the oldest finished pass.
  get syncing(): boolean {
    return this.connectors.some((c) => c.status().status === "syncing");
  }

  get syncError(): string | null {
    return this.connectors.map((c) => c.status().error).find((e) => e !== null) ?? null;
  }

  get syncedAt(): string | null {
    let oldest: string | null = null;
    for (const c of this.connectors) {
      const t = c.status().synced_at;
      if (t === null) return null;
      if (oldest === null || t < oldest) oldest = t;
    }
    return oldest;
  }

  // ---------------------------------------------------------------- lifecycle

  // A connector's init failing (GitHub's viewer, no context yet) or a file it can't read or write fails it: startServer's caller shows why.
  init(): Effect.Effect<void, GitHubReadError | Upstream | FsError> {
    return Effect.gen({ self: this }, function* () {
      const first = !fs.existsSync(this.configPath);
      // A desk never set up shows the first-run page until you pick your agent; one from before that page never does.
      if (first && this.store.get("context") === null) this.store.set("setup", "pending");
      // A desk that synced before first_pass was kept is past its first minutes.
      if (this.store.get("first_pass") === null) this.store.set("first_pass", this.syncedAt ? "done" : "running");
      if (first) yield* this.connectGitHub();
      else yield* Effect.forEach(this.connectors, (c) => c.init(false), { discard: true });
      yield* this.migrateRenamed();
      yield* this.migrateSecrets();
      this.oldPolicy();
      if (!this.githubError) yield* this.reloadConfig();
      this.finishSetup(false); // a desk restarted between your pick and your GitHub login; its loops sync it
      fs.watchFile(this.settingsPath, { interval: 2000 }, () => {
        this.edited("settings.json");
      });
      fs.watchFile(this.configPath, { interval: 2000 }, (cur) => {
        if (cur.nlink !== 0) this.edited("config.toml"); // deleted or mid-rename: keep the loaded config
      });
    });
  }

  // The first config, from what GitHub says about you. What stops it (no gh, not logged in, offline) waits in githubError
  // for the first-run page's Retry, and the desk runs without a config until then.
  private connectGitHub(): Effect.Effect<void, FsError> {
    return Effect.gen({ self: this }, function* () {
      const got = yield* Effect.result(Effect.forEach(this.connectors, (c) => c.init(true)));
      if (Result.isFailure(got)) {
        this.githubError = got.failure;
        this.log(`GitHub isn't connected yet: ${got.failure.message}`);
        return;
      }
      this.githubError = null;
      yield* this.firstConfig(got.success.filter((p) => p !== null).join("\n"));
    });
  }

  private firstConfig(text: string): Effect.Effect<void, FsError> {
    const write = Effect.try({
      try: () => {
        fs.writeFileSync(this.configPath, text);
      },
      catch: fsError("write", this.configPath),
    });
    return Effect.map(write, () => {
      this.log(`wrote ${this.configPath}`);
    });
  }

  // One of the desk's files changed on disk (an editor, an agent): read again through the runner, so one it can't read is
  // logged and reported and the desk keeps what it had. Unchanged, nothing happens.
  edited(file: "settings.json" | "config.toml"): void {
    const reread = Effect.suspend((): Effect.Effect<void, FsError> => {
      if (file === "settings.json") {
        // One read: one it can't read is a problem on the Settings page, as at the start.
        const read = readSettings(this.settingsPath);
        return read.text === this.settingsText ? Effect.void : this.reloadSettings(read);
      }
      return Effect.flatMap(this.readConfig(), (text) => (text === this.configText ? Effect.void : this.reloadConfig(true)));
    });
    this.runner.fork(file, reread);
  }

  // Settings → Usage: the last `days` days, or everything with none.
  usageView(days: number | null): UsageView {
    const since = days === null ? null : new Date(this.now().getTime() - days * 86_400_000).toISOString();
    const now = this.now().toISOString();
    return { days, first: this.store.firstUsage(), work: { ...WORK }, rows: this.store.usage(since), now, closed: this.closedPerDay() };
  }

  // Distinct items finished per local day, over the 53 weeks a contribution graph shows.
  private closedPerDay(): Record<string, number> {
    const from = new Date(this.now().getTime() - 371 * 86_400_000).toISOString();
    const days = new Map<string, Set<string>>();
    for (const c of this.store.closings(this.me(), from)) {
      const day = localDay(new Date(c.at));
      days.set(day, (days.get(day) ?? new Set()).add(c.item_id));
    }
    return Object.fromEntries([...days].map(([d, s]) => [d, s.size]));
  }

  start(): void {
    meterTo((work, usage) => {
      if (!this.stopped) this.store.addUsage(this.now().toISOString(), randomBytes(6).toString("hex"), work, usage);
    });
    this.automations.start(); // before the first sync, whose events are a fresh desk's first news for what GitHub comes with
    for (const c of this.connectors) c.start();
    this.moveAsks();
    this.coordinator.start();
    this.yourAgent.start();
    // The item agents live before a restart, so an ask they hadn't answered still goes.
    for (const id of strings(this.store.get("item_agents")) ?? []) this.agentFor(id);
    this.sessions.start();
    this.jobs.start();
    this.updates.start();
    // A reminder due while the desk was off notifies once now; then every half minute.
    this.remindDue();
    this.noteTimer = setInterval(() => {
      this.runner.fork(
        "reminders",
        Effect.sync(() => {
          this.remindDue();
          this.handBackStuckReady();
          this.watchStuck();
        }),
      );
    }, 30_000);
    this.noteTimer.unref();
  }

  // Kills a judge call in progress.
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.runner.stop();
    for (const c of this.connectors) c.stop();
    this.judge.stop();
    this.attributions.stop();
    this.convos.stop();
    this.coordinator.close();
    this.yourAgent.close();
    for (const c of this.itemAgents.values()) c.close();
    this.sessions.stop();
    this.automations.stop();
    this.urgency.stop();
    this.jobs.stop();
    this.updates.stop();
    if (this.noteTimer) clearInterval(this.noteTimer);
    for (const wake of this.waiters) wake();
    fs.unwatchFile(this.configPath);
    fs.unwatchFile(this.settingsPath);
    this.closeIfIdle();
  }

  // A GitHub write in flight keeps the store open, so what landed is still logged and recorded: the last one closes it.
  private closeIfIdle(): void {
    if (this.approving.size || this.sending.size || Deferred.isDoneUnsafe(this.storeClosed)) return;
    this.store.close();
    Deferred.doneUnsafe(this.storeClosed, Exit.void);
  }

  // stop() at once; back once every agent process is gone (SIGKILL for what ignores SIGTERM) and every write in flight is recorded.
  close(): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.stop();
      const gone = Effect.promise(() => stopAll()); // it never rejects
      return Effect.all([gone, Deferred.await(this.storeClosed)], { concurrency: 2, discard: true });
    });
  }

  onChange(fn: (rev: number) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  // A desktop app attached to this desk (GET /api/events?notify=1) shows the notifications; with none, the desk does.
  onNotify(fn: (title: string, body: string) => void): () => void {
    this.notifyListeners.add(fn);
    return () => {
      this.notifyListeners.delete(fn);
    };
  }

  notify(title: string, body: string): void {
    if (!this.notifyListeners.size) this.notifyFn(title, body);
    for (const fn of this.notifyListeners) fn(title, body);
  }

  // POST /api/notify/test: one notification now, the way a receipt goes, quiet hours or not. `apps`: the desktop apps showing
  // it; 0 means the desk showed it itself (osascript, notify-send), as no app follows it.
  testNotify(): { apps: number } {
    const apps = this.notifyListeners.size;
    this.log(`test notification: to ${apps ? `${apps} ${apps === 1 ? "app" : "apps"}` : "the desk's own notifier"}`);
    this.notify("Inbox", "Notifications from your desk show here.");
    return { apps };
  }

  mayNotify(): boolean {
    return this.settings["notify.enabled"] && !inQuietHours(this.settings["notify.quiet"], this.now());
  }

  // Word that what you left to your agent or the desk is done. In quiet hours it waits for them to end instead of being lost.
  receipt(title: string, body: string): void {
    if (!this.settings["notify.enabled"]) return;
    if (this.mayNotify()) this.notify(title, body);
    else this.store.set("held_receipts", [...this.heldReceipts(), { title, body }]);
  }

  heldReceipts(): ReadonlyArray<{ title: string; body: string }> {
    return this.store.read("held_receipts", HeldReceiptsSchema) ?? [];
  }

  // Quiet hours over: what finished meanwhile, in one notification.
  sendHeld(): void {
    const held = this.heldReceipts();
    if (!held.length || !this.mayNotify()) return;
    this.store.unset("held_receipts");
    const [only] = held;
    if (held.length === 1 && only) this.notify(only.title, only.body);
    else this.notify("While you were away", held.map((h) => `${h.title}: ${h.body}`).join("\n"));
  }

  changed(): void {
    this.rev++;
    this.snap = null;
    for (const fn of this.listeners) fn(this.rev);
  }

  get ctx(): Context | null {
    return this.gh.ctx;
  }

  me(): string {
    return this.gh.me();
  }

  // Where the tool-less agent calls run (the AI review, the judge, the read of conversations).
  agentDir(): string {
    return agentDir(this.home);
  }

  // The agent the tool-less calls run on (Settings → Agent): Claude Code unless it's Codex or OpenCode.
  agent(): agents.DriverId {
    return agents.driverOf(this.settings["agent.harness"]);
  }

  // config.toml as it is now, in Node's words when it can't be read.
  readConfig(): Effect.Effect<string, FsError> {
    return Effect.try({ try: () => fs.readFileSync(this.configPath, "utf8"), catch: fsError("read", this.configPath) });
  }

  reloadConfig(sync = false): Effect.Effect<void, FsError> {
    return Effect.map(this.readConfig(), (text) => {
      const { loaded, errors } = parseConfig(text, this.settings, this.connectors);
      this.configText = text;
      this.configErrors = errors;
      if (loaded) this.loaded = loaded;
      else this.log(`config has ${errors.length} error(s); keeping the last good config`);
      this.changed();
      this.judge.pump();
      if (sync && loaded) this.runner.fork("sync", this.sync());
    });
  }

  // ---------------------------------------------------------------- the judge

  // policy.md was the owner's prose for the judge; rules and their weights replaced it. Left on disk, and said once.
  private oldPolicy(): void {
    const file = path.join(this.home, "policy.md");
    if (this.store.get("policy_md_noted") !== null || !fs.existsSync(file)) return;
    this.store.set("policy_md_noted", new Date().toISOString());
    this.log(`${file} is no longer read: your agent sorts by your rules and their weights (Settings → GitHub → Searches and rules)`);
  }

  // ---------------------------------------------------------------- settings

  // From one read of settings.json (`file`: the caller's) and secrets.json, what they say and what's wrong with them.
  readSettings(file: SettingsFile = readSettings(this.settingsPath)): Settings {
    const { overrides, errors, raw, text } = file;
    const secrets = readSecrets(secretsPath(this.home));
    this.settingsText = text;
    this.settingsOverrides = { ...overrides, ...secrets.overrides };
    this.settingsRaw = raw;
    this.secretsRaw = secrets.raw;
    this.settingsErrors = [...errors, ...secrets.errors];
    if (this.settingsErrors.length) this.log(`settings have ${this.settingsErrors.length} problem(s); using defaults for those`);
    return effective(this.settingsOverrides);
  }

  // The secret settings go to secrets.json, and only when they change; the rest to settings.json. A secrets.json the desk
  // couldn't read, or one that's a link, is refused before anything is written: the problem, as data.
  saveSettings(next: Record<string, unknown>): Effect.Effect<ConfigError[], FsError> {
    return Effect.gen({ self: this }, function* () {
      const split = (o: Record<string, unknown>, secret: boolean) =>
        Object.fromEntries(Object.entries(o).filter(([k]) => isSecret(k) === secret));
      const secrets = split(next, true);
      const was = split(this.secretsRaw ?? {}, true);
      if (Object.keys({ ...secrets, ...was }).some((k) => secrets[k] !== was[k])) {
        const file = secretsPath(this.home);
        const refused =
          this.secretsRaw === null
            ? "secrets.json can't be read, so saving a key now would overwrite it. Fix or delete it first."
            : secretsRefused(file);
        if (refused) return [{ path: "secrets.json", message: refused }];
        yield* writeSecrets(file, { ...split(this.secretsRaw ?? {}, false), ...secrets });
      }
      yield* writeSettings(this.settingsPath, split(next, false));
      return [];
    });
  }

  // A setting saved under its old name (agent.rules_model) is saved again under its new one; read as it either way.
  migrateRenamed(): Effect.Effect<void, FsError> {
    return Effect.gen({ self: this }, function* () {
      const raw = this.settingsRaw;
      const old = Object.keys(raw ?? {}).filter((k) => k in RENAMED);
      if (!raw || !old.length) return;
      const next = { ...raw };
      for (const k of old) {
        const to = RENAMED[k]!;
        if (!(to in next)) next[to] = next[k];
        delete next[k];
      }
      yield* writeSettings(this.settingsPath, next);
      this.settings = this.readSettings();
      this.log(`settings.json: ${old.map((k) => `${k} is now ${RENAMED[k]}`).join(", ")}`);
    });
  }

  // A key saved in settings.json before secrets.json moves there once: settings.json is often a link into a dotfiles repo.
  migrateSecrets(): Effect.Effect<void, FsError> {
    return Effect.gen({ self: this }, function* () {
      const raw = this.settingsRaw;
      if (!raw || !Object.keys(raw).some(isSecret)) return;
      const kept = Object.fromEntries(Object.entries(this.secretsRaw ?? {}).filter(([k]) => isSecret(k)));
      const problems = yield* this.saveSettings({ ...raw, ...kept });
      if (problems.length) {
        this.log(`a key stays in settings.json for now: ${problems[0]!.message}`);
        return;
      }
      this.settings = this.readSettings();
      this.log(`moved secret settings from settings.json to ${secretsPath(this.home)}`);
    });
  }

  reloadSettings(file?: SettingsFile): Effect.Effect<void, FsError> {
    return Effect.gen({ self: this }, function* () {
      const poll = this.settings["github.poll_seconds"];
      const agent = agentKey(this.settings);
      const searches = searchKey(this.settings);
      const coordinator = this.settings["agent.coordinator"];
      const runs = (s: Settings) => [s["agent.coordinator_bypass"], s["agent.coordinator_model"], s["agent.coordinator_effort"]].join("|");
      const ran = runs(this.settings);
      const decider = this.settings["agent.decision_key"] + this.settings["agent.decision_model"];
      const sessions = this.settings["sessions.enabled"];
      this.settings = this.readSettings(file);
      if (this.settings["sessions.enabled"] !== sessions && !this.stopped) this.sessions.reschedule();
      // A question waiting on its model asks again at once with another key or model.
      if (this.settings["agent.decision_key"] + this.settings["agent.decision_model"] !== decider) {
        this.automations.held.clear();
        this.urgency.held = null;
      }
      for (const seat of [this.coordinator, this.yourAgent, ...this.itemAgents.values()]) {
        if (coordinator && !this.settings["agent.coordinator"]) seat.stop();
        if (!coordinator && this.settings["agent.coordinator"]) seat.flush();
        else if (ran !== runs(this.settings) && this.settings["agent.coordinator"])
          this.runner.fork(
            "coordinator",
            Effect.promise(() => seat.again()),
          );
      }
      // Sync now only when the searches change; other settings apply to what the desk already has.
      if (this.configText) yield* this.reloadConfig(searchKey(this.settings) !== searches);
      else this.changed();
      if (this.settings["github.poll_seconds"] !== poll) for (const c of this.connectors) c.reschedule();
      // A changed agent starts afresh: whatever failed on the old one tries again now.
      if (agentKey(this.settings) !== agent) {
        forgetCodexServers();
        forgetOpencodeServers();
        this.retryAgents();
      }
      this.pumpAi();
      this.judge.pump();
      this.urgency.pump();
      this.attributions.pump();
    });
  }

  // What failed on the agent (AI reviews, the judge, urgency, issue pre-reviews, automations, attribution) tries again now instead of after its
  // backoff. `only`: just what failed with this error, e.g. NOT_LOGGED_IN once another call shows the login works again.
  retryAgents(only?: string): void {
    const hit = (m: string | null | undefined) => !only || !!m?.endsWith(only);
    let any = false;
    for (const j of this.jobs.list())
      if (j.kind === "ai_review" && j.error && j.state !== "running" && j.state !== "done" && hit(j.error)) {
        this.jobs.queue(j.kind, j.key, j.item, true);
        any = true;
      }
    if (this.aiPaused && hit(this.aiPaused.why)) {
      this.aiPaused = null;
      this.aiFailures = 0;
      any = true;
    }
    if (!only) this.aiFailures = 0;
    if ((this.judge.error || this.judge.retryAt) && hit(this.judge.error)) {
      this.judge.retry();
      any = true;
    }
    if (this.urgency.held && hit(this.urgency.held.why)) {
      this.urgency.held = null;
      any = true;
    }
    let issues = false;
    for (const [id, f] of this.store.byPrefix("issue_fail:"))
      if (hit(f.error)) {
        this.store.unset(`issue_fail:${id}`);
        issues = true;
      }
    let automations = false;
    for (const [id, h] of this.automations.held)
      if (hit(h.why)) {
        this.automations.held.delete(id);
        automations = true;
      }
    if (issues) this.pumpIssues();
    if (automations) {
      this.automations.pump();
      this.automations.tick();
    }
    if (this.attributions.retry(only)) this.attributions.pump();
    if (!any || !only) return; // a settings change pumps everything itself
    this.log("the agent works again: retrying what failed on its login");
    this.changed();
    this.pumpAi();
    this.judge.pump();
    this.urgency.pump();
  }

  // While anything waits on the agent's login (an AI review, the judge, a conversation's read), each sync asks its CLI whether
  // it's logged in now, so logging in shows at once instead of after the pause; a yes retries what waited.
  private checkingLogin = false;
  recheckLogin(): void {
    const agent = this.agent();
    const why = notLoggedIn(agent);
    const waits =
      !!this.aiPaused?.why.endsWith(why) ||
      !!this.judge.error?.endsWith(why) ||
      this.jobs.list().some((j) => j.state !== "running" && j.state !== "done" && !!j.error?.endsWith(why));
    const review = this.review;
    if (!review?.loggedIn || !waits || this.checkingLogin || this.stopped) return;
    this.checkingLogin = true;
    this.runner.fork(
      "login check",
      review.loggedIn(agent).pipe(
        Effect.tap((yes) =>
          Effect.sync(() => {
            if (yes && agent === this.agent()) this.retryAgents(why);
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.checkingLogin = false;
          }),
        ),
      ),
    );
  }

  // Your agent's models and efforts for Settings' dropdowns, read in the background and again after a few minutes
  // (an agent's update brings new ones); until the first read, none.
  models = new Map<string, { at: number; reading: boolean; got?: AgentModels }>();
  agentModels(): AgentModels | undefined {
    const harness = this.settings["agent.harness"];
    const had = this.models.get(harness);
    const now = this.now().getTime();
    if (!this.stopped && !had?.reading && (!had || now - had.at > 5 * 60_000)) {
      this.models.set(harness, { at: now, reading: true, ...(had?.got && { got: had.got }) });
      this.runner.fork(
        "models",
        Effect.map(modelsOf(harness), (m) => {
          this.models.set(harness, { at: this.now().getTime(), reading: false, got: m });
          if (JSON.stringify(m) !== JSON.stringify(had?.got)) this.changed();
        }),
      );
    }
    return had?.got;
  }

  getSettings(): SettingsView {
    const ctx = this.ctx;
    const spaces = this.loaded?.config.spaces ?? [];
    return {
      path: this.settingsPath,
      sections: SECTIONS,
      defs: agentDefs(this.settings["agent.harness"], this.agentModels()),
      values: masked(this.settings),
      overridden: Object.keys(this.settingsOverrides),
      errors: this.settingsErrors,
      github: {
        login: this.me() || null,
        auth: process.env.GITHUB_TOKEN ? "GITHUB_TOKEN" : "gh CLI",
        error: this.gh.error ?? this.gh.contextError,
        synced_at: this.gh.syncedAt,
        rate_limit: this.gh.api.rateLimit(),
        teams: ctx?.teams ?? [],
        orgs: Object.entries(ctx?.orgs ?? {})
          .sort((a, b) => b[1] - a[1])
          .map(([org, items]) => ({ org, items, space: spaceOf(org, spaces) })),
        catch_all: catchAllOf(spaces),
      },
      paused: {
        ai: this.aiPausedNow() ? { why: this.aiPaused!.why, until: new Date(this.aiPaused!.until).toISOString() } : null,
      },
      judge: this.judge.status(),
      item_agents: this.itemAgentsView(),
    };
  }

  // `set` changes values; `reset` drops keys back to their defaults. Nothing is written if any value is invalid.
  putSettings(patch: {
    set?: Record<string, unknown> | undefined;
    reset?: string[] | undefined;
  }): Effect.Effect<{ ok: boolean; errors: ConfigError[]; settings: SettingsView }, FsError> {
    return Effect.gen({ self: this }, function* () {
      if (this.settingsErrors.some((e) => e.path === "settings.json")) {
        const message = "settings.json can't be read, so saving now would overwrite it. Fix or delete the file first.";
        return { ok: false, errors: [{ path: "settings.json", message }], settings: this.getSettings() };
      }
      const errors: ConfigError[] = [];
      for (const [k, v] of Object.entries(patch.set ?? {})) {
        const e = checkSetting(k, v);
        if (e) errors.push({ path: k, message: e });
      }
      for (const k of patch.reset ?? []) if (!settingDef(k)) errors.push({ path: k, message: `unknown setting "${k}"` });
      if (errors.length) return { ok: false, errors, settings: this.getSettings() };
      // Start from the files as written, so entries that are invalid or unknown survive the save.
      const next = { ...this.settingsRaw, ...Object.fromEntries(Object.entries(this.secretsRaw ?? {}).filter(([k]) => isSecret(k))) };
      for (const [k, v] of Object.entries(patch.set ?? {})) {
        if (settingDef(k)!.type === "secret" && v === SECRET_SET) continue; // a client sent back what it was shown: unchanged
        if (JSON.stringify(v) === JSON.stringify(settingDef(k)!.default)) delete next[k];
        else next[k] = v;
      }
      for (const k of patch.reset ?? []) delete next[k];
      // Each agent keeps its own model and effort: a switch puts the outgoing one's away and brings the incoming one's back.
      const from = this.settings["agent.harness"];
      const to = patch.set?.["agent.harness"];
      if (typeof to === "string" && to !== from) {
        const kept = this.store.get("agent_models");
        this.store.set("agent_models", {
          ...(isRecord(kept) ? kept : {}),
          [from]: Object.fromEntries(PER_AGENT.map((k) => [k, this.settings[k]])),
        });
        for (const k of PER_AGENT) {
          if (patch.set && k in patch.set) continue;
          const theirs = field(kept, to);
          const was = Object.keys(RENAMED).find((o) => RENAMED[o] === k);
          const back = str(field(theirs, k)) ?? (was === undefined ? undefined : str(field(theirs, was))) ?? "";
          if (back && !checkSetting(k, back)) next[k] = back;
          else delete next[k];
        }
      }
      const problems = yield* this.saveSettings(next);
      if (problems.length) return { ok: false, errors: problems, settings: this.getSettings() };
      yield* this.reloadSettings();
      return { ok: true, errors: [], settings: this.getSettings() };
    });
  }

  // ---------------------------------------------------------------- agents

  // A file it can't read fails it, in Node's words: a 500, as before.
  // An AI review's MCP servers: all of your agent's but the desk's own.
  yourMcp(): YourMcp {
    const desk = this.mcpUrl;
    const own = desk ? agents.serverName("claude-code", desk) : null;
    const claude = Object.fromEntries(Object.entries(agents.claudeServers()).filter(([n]) => n !== own && n !== "inbox"));
    return { desk, claude };
  }

  agentStatus(mcpUrl: string): Effect.Effect<AgentStatus, FsError> {
    return agents.status(agents.driverOf(this.settings["agent.harness"]), mcpUrl);
  }

  // Settings → MCP servers: your agent's own, each with the automations that name it.
  mcpView(mcpUrl: string): McpView {
    return this.usedBy(agents.mcpServers(agents.driverOf(this.settings["agent.harness"]), mcpUrl));
  }

  // Claude Code's own check of each, and your login's claude.ai connectors; what its CLI fails with is said in its words.
  checkMcp(mcpUrl: string): Effect.Effect<McpView, Upstream> {
    return agents.checkMcp(agents.driverOf(this.settings["agent.harness"]), mcpUrl).pipe(
      Effect.map((v) => this.usedBy(v)),
      Effect.mapError((e) => new Upstream({ message: e.message, cause: e })),
    );
  }

  addMcp(mcpUrl: string, b: McpAdd): Effect.Effect<McpView, BadRequest | Conflict | Upstream> {
    return agents.addMcp(agents.driverOf(this.settings["agent.harness"]), mcpUrl, b).pipe(
      Effect.map((v) => (this.log(`added MCP server ${b.name.trim()}`), this.usedBy(v))),
      Effect.mapError((e) => (e._tag === "BadRequest" || e._tag === "Conflict" ? e : new Upstream({ message: e.message, cause: e }))),
    );
  }

  removeMcp(mcpUrl: string, name: string): Effect.Effect<McpView, BadRequest | Upstream> {
    return agents.removeMcp(agents.driverOf(this.settings["agent.harness"]), mcpUrl, name).pipe(
      Effect.map((v) => (this.log(`removed MCP server ${name}`), this.usedBy(v))),
      Effect.mapError((e) => (e._tag === "BadRequest" ? e : new Upstream({ message: e.message, cause: e }))),
    );
  }

  private usedBy(v: McpView): McpView {
    const all = this.automations.all();
    return { ...v, servers: v.servers.map((s) => ({ ...s, used_by: all.filter((a) => a.mcp?.includes(s.name)).map((a) => a.name) })) };
  }

  // What stops your agent being connected is passed on in its CLI's words ("… Run it yourself: …"), its error the cause.
  connectAgent(mcpUrl: string): Effect.Effect<AgentStatus, Upstream | Conflict> {
    const log = (line: string) => {
      this.log(line);
    };
    return agents
      .connect(agents.driverOf(this.settings["agent.harness"]), mcpUrl, { log })
      .pipe(Effect.mapError((e) => (e._tag === "Conflict" ? e : new Upstream({ message: e.message, cause: e }))));
  }

  // ---------------------------------------------------------------- first run

  // Whether GitHub and each agent's CLI are ready, and whether the first-run page still shows. The CLIs are asked at most
  // every 30 seconds, as the window refreshes often while the first sync runs; `fresh` (Retry) asks again.
  setupView(fresh = false): Effect.Effect<SetupView> {
    return Effect.gen({ self: this }, function* () {
      return {
        needed: this.store.get("setup") === "pending",
        github: githubView(this.me(), this.githubError),
        agent: this.agent(),
        picked: AGENTS.find((a) => a.id === this.store.get("setup_agent"))?.id ?? null,
        agents: yield* this.agentChecks(fresh),
      };
    });
  }

  private agentsSeen: { at: number; agents: SetupAgent[] } | null = null;
  private agentChecks(fresh: boolean): Effect.Effect<SetupAgent[]> {
    const seen = this.agentsSeen;
    if (!fresh && seen && Date.now() - seen.at < 30_000) return Effect.succeed(seen.agents);
    const review = this.review;
    const one = ({ id, name }: (typeof AGENTS)[number]) => {
      const on = review?.installed?.(id) ?? false;
      const logged = on && review?.loggedIn ? review.loggedIn(id) : Effect.succeed(false);
      return Effect.map(logged, (yes) => agentView(id, name, on, yes));
    };
    return Effect.forEach(AGENTS, one, { concurrency: "unbounded" }).pipe(
      Effect.tap((list) =>
        Effect.sync(() => {
          this.agentsSeen = { at: Date.now(), agents: list };
        }),
      ),
    );
  }

  // The first-run page's Retry: GitHub again if it wasn't connected (then the first config and sync), and each agent's CLI.
  checkSetup(): Effect.Effect<SetupView, FsError> {
    return Effect.gen({ self: this }, function* () {
      if (this.githubError) {
        yield* this.connectGitHub();
        if (!this.githubError) yield* this.reloadConfig(true);
        this.finishSetup();
        this.changed();
      }
      return yield* this.setupView(true);
    });
  }

  // The first-run page's choice: your agent, connected as Settings → Agent's Connect does it. The page is then done for good,
  // or once GitHub is connected: the installer picks the agent that ran it before you've signed in.
  chooseAgent(id: string, mcpUrl: string): Effect.Effect<SetupView, BadRequest | Conflict | Upstream | FsError> {
    return Effect.gen({ self: this }, function* () {
      if (!AGENTS.some((a) => a.id === id))
        return yield* new BadRequest({ message: `unknown agent: ${id} (claude-code, codex or opencode)` });
      const a = (yield* this.agentChecks(true)).find((x) => x.id === id)!;
      if (a.fix) return yield* new Conflict({ message: `${a.name} ${a.installed ? "isn't logged in" : "isn't installed"}. Run ${a.fix}` });
      const saved = yield* this.putSettings({ set: { "agent.harness": id } });
      if (!saved.ok) return yield* new Conflict({ message: saved.errors.map((e) => e.message).join("; ") });
      yield* this.connectAgent(mcpUrl);
      this.store.set("setup_agent", id);
      this.log(`set up with ${a.name}`);
      this.finishSetup();
      this.changed();
      return yield* this.setupView();
    });
  }

  // The first-run page is done once an agent is picked and GitHub is connected.
  private finishSetup(sync = true): void {
    if (this.store.get("setup") !== "pending" || this.store.get("setup_agent") === null || this.githubError) return;
    this.store.set("setup", "done");
    if (sync && !this.syncedAt && !this.syncing) this.runner.fork("sync", this.sync());
  }

  // ---------------------------------------------------------------- sync and the event log

  // A full pass on every connector at once, in its caller's fiber; their own loops also run it on github.poll_seconds. Never
  // fails: what fails a pass is in its status().
  sync(): Effect.Effect<void> {
    return Effect.forEach(this.connectors, (c) => c.reconcile(), { concurrency: "unbounded", discard: true });
  }

  // A window shows (it says so when it comes up, and every 30 s while it does): its sources read sooner.
  look(): void {
    for (const c of this.connectors) c.look();
  }

  // A connector brought in something new.
  synced(): void {
    this.changed();
    this.rebaseConflicts();
    this.handBackUnasked();
    this.handBackStuckReady();
    this.trackBlocked();
    this.dropStaleSorts();
    // After trackBlocked, whose events are this pass's too, and before notifyNew: a rule that clears what this pass brought
    // runs at once, so you aren't told about it. A question's or an agent's run ends later, and may come after.
    this.automations.pump();
    this.notifyNew();
    this.pumpAi();
    this.pumpIssues();
    this.warmReviewers();
    this.recheckLogin();
    const kept = new Set(this.store.itemMeta().keys());
    this.retireAgents();
    this.capAgents();
    this.store.pruneKv("chat_after:", new Set([...kept, ...this.notes().map((n) => noteRef(n.id))]));
    this.store.pruneKv("review:", kept);
    this.store.pruneKv("issue_ai:", kept);
    this.store.pruneKv("issue_fail:", kept);
    this.store.pruneKv("pr:", kept);
    this.store.pruneKv("judge:", kept);
    this.store.pruneKv("sitter:", kept);
    this.store.pruneKv("added:", kept);
    this.store.pruneKv("sorted:", kept);
    this.store.pruneKv("acted:", kept);
    this.store.pruneKv("viewed:", kept);
    this.store.pruneKv("take:", kept);
    this.store.pruneKv("said:", kept);
    this.store.pruneKv("score:", kept);
    this.store.pruneKv("attribution:", kept);
    this.store.pruneKv("pushed:", kept);
    this.store.pruneKv("after:", new Set([...kept, ...this.notes().map((n) => noteRef(n.id))])); // a step gone is in no chain
    if (this.loaded) {
      const top = this.top(this.snapshot(), new Set());
      const replies = [...top.now, ...top.today].filter((c) => c.cta === "reply").map((c) => c.id);
      this.runner.fork("conversations", this.convos.warm(replies));
    }
    this.runner.fork("warm", this.warmReviews());
    this.judge.pump();
    this.urgency.pump();
    this.attributions.pump();
  }

  // The main page's PRs' diffs and conversations, fetched ahead (only what changed: both are kept) so opening one doesn't
  // wait. One pass at a time: a sync landing meanwhile has it go round once more.
  warmReviews(): Effect.Effect<void> {
    const warm = Effect.gen({ self: this }, function* () {
      do {
        this.warmAgain = false;
        if (!this.loaded || !this.review) return;
        const top = this.top(this.snapshot(), new Set());
        const ids = [...top.now, ...top.today]
          .filter((c) => c.kind === "pr")
          .map((c) => c.id)
          .values();
        const quietly = (fx: Effect.Effect<unknown, unknown>, id: string) =>
          Effect.catchCause(fx, (cause) =>
            Effect.sync(() => {
              if (!Cause.hasDies(cause)) return;
              this.log(`warm failed: ${Cause.pretty(cause)}`);
              report(Cause.squash(cause), "warm", id);
            }),
          );
        // WARM_AT_ONCE of these share the one list. A failure is ignored (opening it says what failed), a bug logged and reported.
        const next = Effect.gen({ self: this }, function* () {
          for (const id of ids) {
            if (!this.snapshot().entries.has(id)) continue; // gone since: both would fail on it
            yield* Effect.all([quietly(this.prText(id), id), quietly(this.convos.context(id), id)], {
              concurrency: "unbounded",
              discard: true,
            });
          }
        });
        yield* Effect.all(
          Array.from({ length: WARM_AT_ONCE }, () => next),
          { concurrency: "unbounded", discard: true },
        );
      } while (this.warmAgain);
    });
    return Effect.suspend(() => {
      if (this.warming) {
        this.warmAgain = true;
        return Effect.void;
      }
      this.warming = true;
      return Effect.ensuring(
        warm,
        Effect.sync(() => {
          this.warming = false;
        }),
      );
    });
  }

  // Stores fresh snapshots and logs what changed: the connector's own events, plus resolved and unresolved flips. `quiet`:
  // only stores them (a stack's members no board lists: context, not news); the next ingest that isn't logs what changed.
  ingest(from: Connector, all: Item[], quiet = false): void {
    const prev = this.store.itemsById(all.map((i) => i.id));
    // The feed and the full pass can fetch the same item at once; an older answer landing last would replay changes backwards.
    const items = all.filter((i) => !(i.updated_at < (prev.get(i.id)?.updated_at ?? "")));
    if (!items.length) return;
    const now = this.now().toISOString();
    if (quiet) {
      this.store.putItems(items, now, true);
      return;
    }
    const said = this.store.said(items.map((i) => i.id));
    const events: NewEvent[] = [];
    for (const next of items) {
      const before = (said.has(next.id) ? said.get(next.id) : prev.get(next.id)) ?? null;
      events.push(...from.events(before, next));
      const was = before && this.resolutionOf(before);
      const is = this.resolutionOf(next);
      if (!was && is) {
        const at = is.at && is.at < now ? is.at : now;
        events.push({ at, item_id: next.id, kind: "resolved", actor: is.actor, data: { reason: is.reason } });
      } else if (was && !is) events.push({ at: now, item_id: next.id, kind: "unresolved", actor: "", data: { was: was.reason } });
    }
    this.store.putItems(items, now);
    this.record(from.id, events);
  }

  // Appends to the event log and wakes the long-polls.
  record(source: string, events: NewEvent[]): void {
    if (!events.length) return;
    this.store.addActivity(events.map((e) => ({ ...e, source })));
    for (const wake of this.waiters) wake();
    for (const e of events) {
      // A PR you handed off for merge landing, or closing, is its receipt. Not one the desk only gave it to rebase.
      if ((e.kind === "merged" || e.kind === "closed") && this.store.state(e.item_id).inflight_at && !this.merging(e.item_id).rebase) {
        const it = this.store.itemsById([e.item_id]).get(e.item_id);
        if (it) this.receipt(e.kind === "merged" ? "Merged" : "Closed without merging", `${shortRef(it)} \u00b7 ${it.title}`);
      }
      const what = wakeFor(e);
      if (what && this.store.state(e.item_id).inflight_at && this.store.itemsById([e.item_id]).get(e.item_id)?.state === "open")
        this.coordinator.wake(e.item_id, what);
    }
  }

  resolutionOf(item: Item): Resolution | null {
    if (!this.loaded) return null;
    const ctx = this.ctx ?? NO_CONTEXT;
    return resolution(
      item,
      analyze(item, ctx, this.loaded.config, this.now(), this.attributions.readOf(item)).signals,
      this.settings,
      ctx.teams,
    );
  }

  isResolved(id: string): boolean {
    const item = this.store.itemsById([id]).get(id);
    return !!item && this.resolutionOf(item) !== null;
  }

  // Events after `after`, oldest first. With `wait` (seconds, up to 60) it answers as soon as one arrives; interrupted (the
  // client went away), it stops waiting.
  activity(q: {
    after?: number | undefined;
    limit?: number | undefined;
    item?: string | undefined;
    wait?: number | undefined;
  }): Effect.Effect<ActivityPage, RefError> {
    return Effect.gen({ self: this }, function* () {
      const after = q.after ?? 0;
      const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
      const item = q.item ? yield* this.itemId(q.item) : undefined;
      const deadline = Date.now() + Math.min(q.wait ?? 0, 60) * 1000;
      for (;;) {
        if (this.stopped) return { events: [], last_seq: after };
        const events = this.store.activity({ after, limit, ...(item !== undefined && { item }) });
        const left = deadline - Date.now();
        if (events.length || left <= 0) return { events, last_seq: events.at(-1)?.seq ?? this.store.lastSeq() };
        yield* this.nextEvent(left);
      }
    });
  }

  // Until an event lands (record() wakes it), the desk stops, or `ms` is up.
  private nextEvent(ms: number): Effect.Effect<void> {
    return Effect.callback<void>((resume) => {
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(done);
        resume(Effect.void);
      };
      const timer = setTimeout(done, ms);
      this.waiters.add(done);
      return Effect.sync(() => {
        clearTimeout(timer);
        this.waiters.delete(done);
      });
    });
  }

  // A ref on the desk, or an exact id the desk no longer holds (its events outlive it).
  itemId(ref: string): Effect.Effect<string, RefError> {
    return Effect.catchTag(this.resolve(ref), "NotFound", (e) => {
      const link = linkRef(ref);
      const id = link && "id" in link ? link.id : ref;
      return this.connectors.some((c) => c.refOf(id, [])?.id === id) ? Effect.succeed(id) : Effect.fail(e);
    });
  }

  // An automation's sort of an item that's changed since is over, so the item turning back into what it was doesn't bring it back.
  dropStaleSorts(): void {
    if (!this.loaded) return;
    const snap = this.snapshot();
    for (const [id, s] of this.store.prefixed("sorted:", SortedSchema)) {
      const e = snap.entries.get(id);
      if (e && s.key !== sortKeyOf(e, snap.pins.get(id))) this.store.unset(`sorted:${id}`);
    }
  }

  // New on the queue once placed (not while Claude hasn't sorted it, nor what you pinned or added, nor your own draft: you just
  // opened it); a hand-back is on it, in Now. Per PR, not the one line per stack: a member coming to stand for it isn't news.
  notifyNew(): void {
    if (!this.loaded || !this.syncedAt) return;
    const snap = this.snapshot();
    const { now, today } = this.top(snap, new Set());
    const me = this.me().toLowerCase();
    // A chain's step coming onto the Inbox notifies once, pinned or not: what finished before it says it's next.
    const notes = this.notesView(snap);
    const shown = [...now, ...today].map((c) => c.id);
    shown.push(...onInbox(notes).map((n) => noteRef(n.id)));
    const chained = new Set([...snap.links.keys(), ...[...snap.links.values()].flat()]);
    const was = strings(this.store.get("shown_chain")) ?? null;
    this.store.set("shown_chain", shown);
    const next = was === null ? [] : shown.filter((id) => chained.has(id) && !was.includes(id));
    const queued = [...now, ...today]
      .filter(
        (c) =>
          c.placed_by !== "pending" &&
          c.placed_by !== "pin" &&
          c.placed_by !== "automation" && // its run told you, as for its pin
          c.board !== ADDED.config.id &&
          !(c.draft && c.author.toLowerCase() === me) &&
          !snap.auto.has(c.id), // its automation's run told you
      )
      .map((c) => ({ id: c.id, ref: shortRef(c), why: c.why }));
    const prev = strings(this.store.get("notified_queue")) ?? null;
    this.store.set(
      "notified_queue",
      queued.map((x) => x.id),
    );
    const fresh = prev === null ? [] : queued.filter((x) => !prev.includes(x.id) && !next.includes(x.id));
    if (next.length && this.mayNotify()) for (const id of next) this.notify("Inbox", this.nextText(id, snap, notes));
    if (!fresh.length || !this.mayNotify()) return;
    const [only] = fresh;
    const body =
      fresh.length === 1 && only ? `${only.ref} · ${only.why}` : `${fresh.length} need you: ${fresh.map((x) => x.ref).join(", ")}`;
    this.notify("Inbox", body);
  }

  // A chain's next step, in its notification: what it is, and what finished before it when that's known.
  nextText(id: string, snap: Snapshot, notes: NotesView): string {
    const e = snap.entries.get(id);
    const n = onInbox(notes).find((x) => noteRef(x.id) === id);
    const what = e ? shortRef(e.item) : (n?.text.split("\n")[0] ?? "your note");
    const done = (state: Item["state"]) =>
      (snap.links.get(id) ?? []).flatMap((p) => {
        const it = snap.entries.get(p)?.item;
        return it?.state === state ? [shortRef(it)] : [];
      });
    const merged = done("merged");
    const closed = done("closed");
    const finished = [
      ...(merged.length ? [`${andMore(merged)} merged`] : []),
      ...(closed.length ? [`${andMore(closed)} closed`] : []),
      ...((snap.links.get(id) ?? []).some((p) => isNoteRef(p)) ? ["your note is done"] : []),
    ];
    if (finished.length) return `${what} is next \u00b7 ${finished.join(", ")}`;
    const why = e ? (snap.needs.get(id) ?? snap.best.get(id)?.why ?? "") : "";
    return why ? `${what} \u00b7 ${why}` : what;
  }

  // A step you just set waiting: its coming back is news. One you stopped waiting isn't, as you put it on the Inbox yourself.
  shown(id: string, waits: boolean): void {
    for (const key of waits ? ["shown_chain"] : ["notified_queue", "shown_chain"]) {
      const was = strings(this.store.get(key));
      if (was) this.store.set(key, waits ? was.filter((x) => x !== id) : [...was.filter((x) => x !== id), id]);
    }
  }

  // ---------------------------------------------------------------- classification

  snapshot(): Snapshot {
    const nowMs = this.now().getTime();
    if (this.snap && this.snap.rev === this.rev && nowMs - this.snap.at < 30_000) return this.snap;
    this.snap = this.compute(this.loaded!, this.rev);
    return this.snap;
  }

  compute(loaded: LoadedConfig, rev: number): Snapshot {
    const now = this.now();
    const ctx = this.ctx ?? NO_CONTEXT;
    const states = this.store.states();
    const baseline = this.store.read("baseline_at", Schema.String) ?? now.toISOString();
    const entries = new Map<string, Entry>();
    const items = this.store.items();
    // Who blocks whom, before any status: a PR it needs merging is news for it, and the rules read the facts as fields.
    const stacks = buildStacks(items);
    const projects = buildProjects(items, stacks);
    const deps = dependencies(items, stacks);
    const merging = this.store.prefixed("sitter:", MergingSchema);
    const blocked = this.blockedAuthors();
    const reads = this.attributions.reads();
    for (const item of items) {
      const analysis = analyze(item, ctx, loaded.config, now, this.attributions.readOf(item, reads));
      let state = states.get(item.id) ?? emptyState(item.id);
      // Once it happens the snooze is over, so CI going red again later doesn't snooze it again.
      if (state.snooze_when && happened(state.snooze_when, analysis.signals, item, ctx.me)) {
        state = { ...state, snooze_when: null, snoozed_at: null };
        this.store.putState(state);
      }
      const isNew = analysis.others_at !== null && analysis.others_at > (state.seen_at ?? baseline);
      const resolved = resolution(item, analysis.signals, this.settings, ctx.teams);
      const theirs = !!state.inflight_at && item.kind === "pr" && item.state === "open";
      // Rebasing is the coordinator's too, but it stays on your Inbox, where you can still hand it off for merge.
      const rebasing = theirs && !!merging.get(item.id)?.rebase;
      const inflight = theirs && !rebasing;
      const freed = deps.get(item.id)?.merged.at(-1)?.at ?? "";
      const activityAt = freed > analysis.activity_at ? freed : analysis.activity_at;
      const status = blocked.has(item.author.toLowerCase()) ? "muted" : statusOf(state, activityAt, now);
      const back = merging.get(item.id)?.handback;
      analysis.signals.me.handed_back =
        !!back && !inflight && status === "active" && item.state === "open" && (state.done_at ?? "") <= back.at;
      entries.set(item.id, { item, analysis, state, status, isNew, resolved, inflight, rebasing, activityAt });
    }
    // An open PR waits on you: asked of you or your team, your reply, or your own outside Merging with its next step yours.
    const onYou = (e: Entry) => {
      const s = e.analysis.signals;
      const yours = s.me.author && !e.inflight;
      const next = s.item.draft || s.pr.ci === "red" || s.pr.mergeable === "conflict" || s.pr.review === "changes_requested";
      return s.me.requested || s.me.owes_reply || (yours && (next || (s.pr.review === "approved" && s.pr.ci === "green")));
    };
    const chain = (id: string): string[] => {
      const seen = new Set<string>();
      const todo = [...deps.get(id)!.needs];
      for (let y = todo.pop(); y !== undefined; y = todo.pop()) {
        if (seen.has(y)) continue;
        seen.add(y);
        todo.push(...deps.get(y)!.needs);
      }
      return [...seen];
    };
    for (const [id, f] of deps) {
      const pr = entries.get(id)!.analysis.signals.pr;
      const root = f.root ? entries.get(f.root) : undefined;
      Object.assign(pr, { requires: f.requires, blocked_by: f.open, requires_closed: f.closed, blocks: f.blocks });
      if (root) {
        pr.blocked = true;
        pr.blocker = `${shortRef(root.item)}${f.through ? ` (through ${f.through})` : ""}`;
        pr.blocker_waits = root.inflight ? "is in Merging" : root.analysis.signals.pr.waits;
        pr.blocker_mine = chain(id).some((y) => onYou(entries.get(y)!));
      }
    }
    for (const p of projects.list.values()) {
      const ref = (id: string) => projectRef(p, (x) => entries.get(x)?.item, id, "");
      for (const id of p.members) {
        const r = ref(id);
        if (r)
          Object.assign(entries.get(id)!.analysis.signals.pr, {
            project: p.id,
            project_prs: r.open,
            project_repos: r.repos,
          });
      }
    }
    // Your "after" chains: a PR completes once merged, an issue once closed, a note once done; one closed unmerged never does.
    const notes = this.notes();
    const noteIds = new Set(notes.map((n) => noteRef(n.id)));
    const nodeState = (id: string): NodeState => {
      if (isNoteRef(id)) return noteIds.has(id) ? "open" : "complete";
      const it = entries.get(id)?.item;
      if (!it) return "complete"; // the desk no longer holds it: nothing left to wait on
      if (it.state === "open") return "open";
      return it.kind === "pr" && it.state === "closed" ? "broken" : "complete";
    };
    const links = this.afterLinks();
    const after = chains(links, nodeState);
    const steps = new Map([...after.steps].map(([h, ids]) => [h, ids.map((id) => this.waitingStep(id, after, entries, notes))]));

    // A recently resolved item still in a search (you approved: reviewed-by:@me) passes its board's filter, to show under Resolved.
    // Only one that says when: updated_at moves with every bot or CI touch, so it would never age out.
    const keepSince = new Date(now.getTime() - KEEP_RESOLVED).toISOString();
    const recent = (e: Entry) => !!e.resolved?.at && e.resolved.at > keepSince;
    const boards: Snapshot["boards"] = new Map();
    const best = new Map<string, Placement>();
    const reviews = this.store.prefixed("review:", AiReviewSchema);
    const pins = new Map<string, string>();
    const pushed = this.store.byPrefix("pushed:");
    const added = this.store.prefixed("added:", AddedSchema);
    const auto = new Map<string, string>();
    const handed = new Map<string, Handoff>();
    const coordinatorAdded = new Set<string>();
    for (const e of entries.values()) {
      if (!e.state.pinned) continue;
      const pin = this.store.lastPin(e.item.id);
      const by = pin?.agent;
      // An automation's pin is yours: you wrote what it does.
      pins.set(e.item.id, by === "coordinator" ? "the coordinator" : "them");
      const pu = by?.startsWith("automation:") ? pushed.get(e.item.id) : undefined;
      if (pu) auto.set(e.item.id, `${pu.name}: ${pu.why}`);
      // The why goes with the pin that brought it, until you act on the item: then it's yours, as an automation's pin is.
      const ad = pin && added.get(e.item.id)?.[pin.seq];
      if (ad && by === "coordinator") coordinatorAdded.add(e.item.id);
      if (ad && !this.store.hasLaterAction(e.item.id, pin.seq)) handed.set(e.item.id, ad);
    }
    // The AI's call on this commit: over a cap, the lightest gives up its slot first, so a close look keeps one.
    const call = (e: Entry) => {
      const ai = reviews.get(e.item.id);
      const current = ai?.head_oid === e.item.head_oid ? ai : null;
      return current?.risk === "high" ? "look" : current?.verdict;
    };
    // An answer for what the item was (judgeKey: its activity, commit, reviews, files, AI review) or for other signals stays
    // until a fresh one lands, so the queue doesn't jump back to the rules' placements each time a rule changes.
    const answers = this.judge.offReason() ? null : this.store.prefixed("judge:", JudgeAnswerSchema);
    // An automation's sort is a signal for the judge, and stands in for its answer until the judge has weighed it: while
    // the item is what it sorted, and while the automation is on and may still sort there.
    const sorts = this.store.prefixed("sorted:", SortedSchema);
    const keyOf = (e: Entry) =>
      judgeKey(e.item, e.analysis.activity_at, reviews.get(e.item.id), pins.get(e.item.id), e.analysis.signals.pr.blocker);
    const automations = new Map(this.automations.all().map((a) => [a.id, a]));
    // A rule's sort also needs its check to pass still: a rule narrowed since (a release, your edit) lets go of what it no longer covers.
    const still = (x: Automation, sig: Signals) => {
      if (x.decide !== "rule" || !x.when) return true;
      const c = compile(x.when);
      if (Result.isFailure(c)) return true;
      const v = c.success.eval(sig);
      return Result.isSuccess(v) && Boolean(v.success);
    };
    const holding = new Map<string, Sorted>();
    for (const [id, s] of sorts) {
      const e = entries.get(id);
      const a = automations.get(s.automation);
      if (e && a?.on && canOf(a).some((v) => v === s.bucket) && s.key === sortKeyOf(e, pins.get(id)) && still(a, e.analysis.signals))
        holding.set(id, s);
    }
    const bySort = (s: Sorted): JudgeStep => ({ bucket: s.bucket, why: s.why, pending: false, by: s.name });
    // The sort shows until the judge has weighed it; pending is settled once every board has said what matches it (below).
    const claude = (id: string): JudgeStep => {
      const a = answers?.get(id);
      const s = holding.get(id);
      if (s && (!a?.bucket || !a.signals?.some((x) => x.key === sortSignal(s).key))) return { ...bySort(s), pending: true };
      return a ? { bucket: a.bucket, why: a.why, pending: true } : { bucket: null, why: "", pending: true };
    };
    const asSorted = (id: string): JudgeStep | null => {
      const s = holding.get(id);
      return s ? bySort(s) : null;
    };
    const judge = answers ? claude : holding.size ? asSorted : undefined;
    // What an automation snoozed, marked done or muted says why, while that's still the last thing done to it.
    const acted = new Map<string, string>();
    for (const [id, a] of this.store.prefixed("acted:", ActedSchema)) {
      const e = entries.get(id);
      if (e && e.status !== "active" && this.store.lastActionFor(id)?.seq === a.seq) acted.set(id, `${a.name}: ${a.why}`);
    }
    for (const board of boardsOf(loaded)) {
      const scope = loaded.config.spaces.find((s) => s.id === board.config.space)?.scope ?? "";
      // config.ts refuses a board whose source the desk doesn't run.
      const m = this.connectors.find((c) => c.id === (board.config.source ?? "github"))!.boardIds(board, scope, loaded);
      const ids = new Set(m.ids);
      // A coordinator's inbox_add too, after you act on it, so it doesn't vanish once its pin stops counting as yours.
      if (board === ADDED)
        for (const [id, by] of pins)
          if ((by === "them" || coordinatorAdded.has(id)) && ![...boards.values()].some((b) => b.result.placements.has(id))) ids.add(id);
      // A kept item is only there to show as resolved.
      const list = [...ids]
        .map((id) => entries.get(id))
        .filter((e): e is Entry => e !== undefined && (!m.kept.has(e.item.id) || e.resolved !== null));
      const result = classify(
        board,
        list.map((e) => {
          const x: RuleEntry = {
            id: e.item.id,
            signals: e.analysis.signals,
            waiting_since: e.analysis.waiting_since,
            created_at: e.item.created_at,
            activity_at: e.analysis.activity_at,
            pinned: e.state.pinned,
            // Resolved and in-flight items leave the buckets (and the caps) like cleared ones.
            active: e.status === "active" && !e.resolved && !e.inflight,
            kept: m.kept.has(e.item.id) || recent(e),
          };
          // Your pin keeps it on your desk; the coordinator's is an opinion Claude weighs.
          if (pins.get(e.item.id) === "them") x.floor = "today";
          const floorWhy = auto.get(e.item.id);
          if (floorWhy !== undefined) x.floor_why = floorWhy;
          const ai = call(e);
          if (ai !== undefined) x.ai = ai;
          return x;
        }),
        judge,
        this.settings["queue.quiet_days"],
      );
      if (board === ADDED) for (const [id, p] of result.placements) p.why = auto.get(id) ?? p.why;
      boards.set(board.config.id, { result, queries: m.queries, unfetched: m.unfetched, ...(m.error !== undefined && { error: m.error }) });
      for (const [id, p] of result.placements) {
        const e = entries.get(id)!;
        if (e.status !== "active" || e.resolved || e.inflight) continue;
        const cur = best.get(id);
        // On a tie, a hard rule's placement speaks for the card.
        if (!cur || RANK[p.bucket] < RANK[cur.bucket] || (p.bucket === cur.bucket && p.hard && !cur.hard)) best.set(id, p);
      }
    }
    // What the judge weighs for each item it sorts: every board's rules that match it, an automation's sort, the criteria's
    // yeses. Its answer is fresh while those and the item are as it saw them.
    const judging = new Map<string, { signals: JudgeSignal[]; key: string }>();
    if (answers) {
      const criteria = this.urgency.all().filter((c) => c.on);
      const placed = new Map<string, Placement[]>();
      for (const b of boards.values())
        for (const [id, p] of b.result.placements) if (p.judge) placed.set(id, [...(placed.get(id) ?? []), p]);
      for (const [id, ps] of placed) {
        const e = entries.get(id)!;
        const s = holding.get(id);
        const yes = this.urgency.outcomes(e, undefined, criteria).filter((o) => o.yes);
        // Two boards with the same rules (a space's and another's) say it once.
        const ruled = [
          ...new Map(ps.flatMap((p) => p.signals ?? []).map((x) => [JSON.stringify([x.from, x.bucket, x.why, x.weight]), x])).values(),
        ];
        const signals = [...ruled, ...(s ? [sortSignal(s)] : []), ...yes.map((o) => criterionSignal(o.c))];
        const key = signalKey([keyOf(e), signals.map((x) => x.key)]);
        judging.set(id, { signals, key });
        const a = answers.get(id);
        for (const p of ps) p.judge!.pending = a?.key !== key;
      }
    }
    // A PR in Merging stays there; one the coordinator handed back tops your desk until done or m again.
    const needs = new Map<string, string>();
    const raise = (id: string, why: string) => {
      needs.set(id, why);
      const board = [...boards.values()].map((b) => b.result.placements.get(id)?.board).find(Boolean) ?? "";
      best.set(id, { board, bucket: "now", rule_bucket: "now", rule: null, why, trace: [] });
    };
    for (const e of entries.values()) {
      const back = merging.get(e.item.id)?.handback;
      if (!back || !e.analysis.signals.me.handed_back) continue;
      // Another PR blocks it and your rules keep it in Blocked: the hand-back waits there until that PR merges.
      if (e.analysis.signals.pr.blocked && best.get(e.item.id)?.bucket === "blocked") continue;
      // Held until it unblocked: trackBlocked() logged when, and which PR merged.
      const freed = this.store.activity({ after: 0, limit: 20, item: e.item.id, latest: true }).find((x) => x.kind === "unblocked");
      const merged = freed && freed.at >= back.at ? wakeFor(freed) : "";
      raise(e.item.id, `${merged ? `${merged} \u00b7 ` : ""}handed back: ${back.reason}`);
    }
    // Your ready PR nobody's asked to review: Add reviewers is its call to action, as m refuses it. Past the moments a
    // workflow takes, while a board lists it and it isn't quiet as Later counts it, it's back on top of your desk too.
    const asking = new Set<string>();
    const quietHours = this.settings["queue.quiet_days"] * 24;
    for (const e of entries.values()) {
      const it = e.item;
      const sig = e.analysis.signals;
      if (!sig.me.author || !sig.pr.unasked || e.inflight || e.status !== "active" || e.resolved) continue;
      if (it.can_merge === false) continue; // a repo you can only read: its maintainer picks reviewers, and you can't ask any
      asking.add(it.id);
      if (sig.pr.blocked && best.get(it.id)?.bucket === "blocked") continue;
      if (needs.has(it.id) || !this.stuckUnasked(e)) continue; // handed back: its reason says so
      const quiet = quietHours > 0 && !e.state.pinned && sig.item.updated_hours >= quietHours;
      if (quiet || ![...boards.values()].some((b) => b.result.placements.has(it.id))) continue;
      raise(it.id, UNASKED);
    }
    // A merge that's yours (mergeOwed()) and ready, green with no conflict, needs you whatever your rules say: one they hide
    // (a bot's PR, say) is on top of your desk. One that isn't ready stays where they put it.
    for (const e of entries.values()) {
      const it = e.item;
      if (!e.analysis.signals.me.merge_owed || e.inflight || e.status !== "active" || e.resolved || needs.has(it.id)) continue;
      if (it.ci !== "green" || it.mergeable === "conflict") continue;
      const p = best.get(it.id);
      if (p && p.bucket !== "hide") continue;
      raise(it.id, owedWhy(it.author));
    }
    // A waiting step is on no list: its chain's head carries it.
    for (const id of after.head.keys()) {
      best.delete(id);
      needs.delete(id);
    }
    // A head shows its chain where it needs you: where the desk places it, or, pinned or moved, when its next step is yours.
    // Otherwise the chain waits on someone else, on Blocked; a broken one shows where its head does.
    const parked = new Set<string>();
    // Your draft its session is fixing waits on Blocked, wherever the rules put it.
    for (const [id, e] of entries) {
      if (!best.has(id) || !this.sentBack(e, reviews)) continue;
      best.delete(id);
      parked.add(id);
    }
    for (const id of after.steps.keys()) {
      const e = entries.get(id);
      if (!e || nodeState(id) === "broken" || needs.has(id)) continue;
      const p = best.get(id);
      const me = e.analysis.signals.me;
      const next = e.item.kind === "pr" ? onYou(e) || me.merge_owed : me.assignee || me.author;
      if (p && p.bucket !== "blocked" && p.bucket !== "hide" && (next || (!e.state.pinned && !e.state.section))) continue;
      best.delete(id);
      parked.add(id);
    }
    return {
      rev,
      at: now.getTime(),
      entries,
      reviews,
      boards,
      best,
      needs,
      unasked: asking,
      pins,
      auto,
      acted,
      handed,
      stacks,
      projects,
      deps,
      links,
      chains: after,
      steps,
      parked,
      judging,
    };
  }

  // Your "after" links (kv `after:<step>`, its prerequisites' ids): kept by the desk, never sent to GitHub.
  afterLinks(): Map<string, string[]> {
    return new Map([...this.store.prefixed("after:", arrayOf(Schema.String))].filter(([, v]) => v.length > 0));
  }

  // A waiting step as its chain's head carries it.
  waitingStep(id: string, after: Chains, entries: Map<string, Entry>, notes: Note[]): WaitingStep {
    const said = (x: string) => {
      if (!isNoteRef(x)) {
        const it = entries.get(x)?.item;
        return it ? shortRef(it) : x.slice(x.indexOf("/") + 1);
      }
      const words = notes.find((n) => noteRef(n.id) === x)?.text.split("\n")[0] ?? "your note";
      return words.length > 40 ? `${words.slice(0, 39)}\u2026` : words;
    };
    const waits = andMore(after.waits.get(id)!.map(said));
    const n = isNoteRef(id) ? notes.find((x) => noteRef(x.id) === id) : undefined;
    if (n) return { id, kind: "note", ref: "", repo: "", title: n.text, url: "", by: "", since: n.at, after: waits, note: n };
    const e = entries.get(id)!;
    const it = e.item;
    return {
      id,
      kind: it.kind,
      ref: shortRef(it),
      repo: it.repo,
      title: it.title,
      url: it.url,
      by: byOf(e),
      since: e.analysis.waiting_since,
      after: waits,
      ...(it.draft && { draft: true as const }),
    };
  }

  // A step of an "after" chain: an item the desk holds, or a note as note:<id>.
  node(ref: string): Effect.Effect<string, RefError> {
    const r = ref.trim();
    if (!isNoteRef(r)) return this.resolve(r);
    return this.notes().some((n) => noteRef(n.id) === r)
      ? Effect.succeed(r)
      : Effect.fail(new NotFound({ message: `no note "${r}": inbox_list lists your notes with their ids` }));
  }

  // POST /api/after (inbox_after, `inbox after`): what `ref` waits on, replacing what it did; none clears it. Only items the
  // desk holds and your notes, and never a loop.
  setAfter(ref: string, after: readonly string[]): Effect.Effect<{ item: string; after: string[] }, RefError | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.node(ref);
      const ids: string[] = [];
      for (const r of after) {
        const p = yield* this.node(r);
        if (!ids.includes(p)) ids.push(p);
      }
      const links = this.afterLinks();
      const loop = loopThrough(links, id, ids);
      if (loop !== null) {
        const what = (x: string) => (isNoteRef(x) ? x : x.slice(x.indexOf("/") + 1));
        return yield* new BadRequest({
          message:
            loop === id
              ? `${what(id)} can't come after itself`
              : `${what(id)} after ${what(loop)} would make a loop: ${what(loop)} already comes after ${what(id)}`,
        });
      }
      this.shown(id, ids.length > 0);
      if (ids.length) this.store.set(`after:${id}`, ids);
      else this.store.unset(`after:${id}`);
      this.changed();
      return { item: id, after: ids };
    });
  }

  // The rule a placement matched, as config.toml has it: yours by its path, a built-in by its id.
  placingRule(p: Placement): PlacingRule | undefined {
    const boards = this.loaded?.config.boards ?? [];
    const at = boards.findIndex((b) => b.id === p.board);
    const rule = p.rule === null ? undefined : boards[at]?.rules[p.rule];
    if (!rule || p.rule === null) return undefined;
    const why = p.why;
    if (rule.own !== undefined) return { board: p.board, path: `boards[${at}].rules[${rule.own}]`, why };
    if (rule.id !== undefined && boards[at]!.builtin !== undefined) return { board: p.board, id: rule.id, why };
    return { board: p.board, path: `boards[${at}].rules[${p.rule}]`, why };
  }

  card(e: Entry, p: Placement | null, snap: Snapshot): Card {
    const it = e.item;
    const boards = [...snap.boards].filter(([, b]) => b.result.placements.has(it.id)).map(([id]) => id);
    const chips: string[] = [];
    if (it.kind === "issue") chips.push("issue");
    if (it.draft) chips.push("draft");
    if (it.ci === "red") chips.push("CI red");
    if (it.mergeable === "conflict") chips.push("conflict");
    if (it.review_decision === "changes_requested") chips.push("changes requested");
    if (it.review_decision === "approved") chips.push("approved");
    if (it.threads_unresolved > 0) chips.push(`${it.threads_unresolved} unresolved`);
    if (it.kind === "pr") chips.push(`+${it.additions} −${it.deletions}`);
    const me = e.analysis.signals.me;
    const fresh = snap.reviews.get(it.id);
    const ai = fresh?.head_oid === it.head_oid ? fresh : undefined; // a review of this commit, not an earlier one
    const wake = e.inflight ? [] : waitable(e.analysis.signals, it, this.me());
    const team = me.requested && !me.requested_direct && me.requested_team ? me.requested_team : "";
    const by = p && !e.inflight ? placedBy(p) : undefined; // your PR in Merging is the coordinator's
    const stack = stackRef(snap.stacks, it.id);
    const project = this.projectRef(it.id, snap);
    const actions = this.actions(e);
    const attribution = e.analysis.attribution;
    const sig = e.analysis.signals.pr;
    const st = stage(it, me.author ? this.me() : it.author);
    // Back on top of your desk; your agent's hand-back says so where its stage would be, as no heading over its row does.
    const back = !e.inflight && snap.needs.has(it.id);
    const handed = back && snap.needs.get(it.id) !== UNASKED && snap.needs.get(it.id) !== owedWhy(it.author);
    const shown = handed
      ? "handed back"
      : e.rebasing
        ? "rebasing"
        : sig.blocked && (st === "approved" || st === "waiting for review")
          ? "blocked"
          : st;
    const handoff = snap.handed.get(it.id);
    const rule = p ? this.placingRule(p) : undefined;
    return {
      ...(team && { team_ask: me.requested_codeowner ? `CODEOWNERS ping to @${team}` : `asked @${team}` }),
      id: it.id,
      kind: it.kind,
      repo: it.repo,
      number: it.number,
      title: it.title,
      url: it.url,
      author: it.author,
      author_bot: e.analysis.signals.author.bot,
      by: byOf(e),
      ...(attribution && { attribution }),
      people: peopleOf(it),
      ...(shown && { stage: shown }),
      bucket: p?.bucket ?? "fyi",
      why: e.resolved?.reason ?? this.flagged(it) ?? snap.acted.get(it.id) ?? p?.why ?? "",
      ...(handoff && { handoff }),
      ...(p?.demoted !== undefined && { demoted: p.demoted }),
      board: p?.board ?? "",
      ...(rule && { rule }),
      boards,
      chips,
      ...(it.kind === "pr" && { size: { add: it.additions, del: it.deletions } }),
      ci: it.ci,
      review: it.review_decision,
      draft: it.draft,
      created_at: it.created_at,
      updated_at: it.updated_at,
      activity_at: e.analysis.activity_at,
      waiting_since: e.analysis.waiting_since,
      new: e.isNew && !e.resolved && e.status === "active", // a resolved or cleared row needs nobody, so no dot
      pinned: e.state.pinned,
      status: e.status,
      snooze_until: e.status === "snoozed" ? e.state.snooze_until : null,
      snooze_when: e.status === "snoozed" && e.state.snooze_when ? (oneOf(UNTILS, e.state.snooze_when.split(":")[0]) ?? null) : null,
      ...(wake.length > 0 && { wake_on: wake }),
      ...(e.status === "done" && e.state.done_at ? { done_at: e.state.done_at } : {}),
      verdict: ai?.verdict ?? null,
      ...(ai && { risk: ai.risk }),
      resolved: e.resolved?.reason ?? null,
      resolved_at: e.resolved ? (e.resolved.at ?? it.updated_at) : null,
      inflight: e.inflight,
      ...(back && { handed_back: this.handedBack(it.id, handed, snap.needs.get(it.id)!, e.analysis.activity_at) }),
      // Even with red CI: getting it green is the coordinator's once it's ready, so the desk never holds this back.
      ...(it.kind === "pr" && it.draft && it.state === "open" && me.author && this.writer && { cta: "ready" as const }),
      ...(snap.unasked.has(it.id) && this.writer && { cta: "reviewers" as const }),
      // Yours, or theirs whose merge is yours, green and mergeable: Hand off for merge, so your agent lands it; merging it
      // yourself stays in More.
      ...((me.author || me.merge_owed) &&
        !e.inflight &&
        actions.includes("merge") &&
        readyToMerge(it, this.me()) && { cta: "handoff" as const }),
      ...(this.handsOff(e) && { hands_off: true as const }),
      ...(talked(it, this.me()) && { talk: true as const }),
      ...(actions.length > 0 && { actions }),
      ...(by && { placed_by: by }),
      ...(stack && { stack }),
      ...(project && { project }),
      ...(sig.blocked && {
        blocker: { id: snap.deps.get(it.id)!.root!, ref: sig.blocker, waits: sig.blocker_waits },
        needs: sig.blocked_by,
      }),
      ...(sig.blocks.length > 0 && { blocks: sig.blocks }),
      ...(snap.steps.has(it.id) && { waiting: snap.steps.get(it.id)! }),
    };
  }

  // Hand off for merge, offered on an open PR through its review that isn't a draft or in Merging: yours once no review holds
  // it and someone's asked (unless its repo needs no review), anyone else's once approved. act() takes more (docs/api.md).
  private handsOff(e: Entry): boolean {
    const it = e.item;
    if (it.kind !== "pr" || it.state !== "open" || it.draft || e.inflight) return false;
    const sig = e.analysis.signals;
    if (!sig.me.author) return this.approvedNow(it);
    return (!sig.pr.unasked || sig.pr.review_optional) && it.review_decision !== "required" && it.review_decision !== "changes_requested";
  }

  // Someone else's PR approved: GitHub says so, or you just approved its head here (counted from your press until GitHub's
  // read has your approval, whose word then stands).
  private approvedNow(it: Item): boolean {
    if (it.review_decision === "approved" || stage(it, it.author) === "approved") return true;
    const me = this.me().toLowerCase();
    const read = it.reviews.some((r) => r.author.toLowerCase() === me && r.state === "approved" && r.commit === it.head_oid);
    return !read && this.approvedHere.get(it.id) === it.head_oid;
  }

  // A stack member's place on the queue, for the stack's views.
  seat(id: string, snap: Snapshot): Seat {
    const e = snap.entries.get(id)!;
    const p = snap.best.get(id);
    return { bucket: p?.bucket ?? null, why: e.resolved?.reason ?? p?.why ?? "" };
  }

  stack(id: string, snap: Snapshot): Stack | null {
    return stackView(snap.stacks, id, (x) => this.seat(x, snap));
  }

  // By id, each stack of these cards, with the first of its cards current.
  stacksOf(cards: Card[], snap: Snapshot): Record<string, Stack> {
    const out: Record<string, Stack> = {};
    for (const c of cards) if (c.stack && !out[c.stack.id]) out[c.stack.id] = this.stack(c.id, snap)!;
    return out;
  }

  // ---------------------------------------------------------------- projects (src/projects.ts, src/design.ts)

  // The project a PR is in, by its id or the project's.
  projectOf(id: string, snap: Snapshot): Project | undefined {
    const pid = snap.projects.of.get(id) ?? (snap.projects.list.has(id) ? id : undefined);
    return pid ? snap.projects.list.get(pid) : undefined;
  }

  // An open PR of a stack with two or more open PRs: the stack gets the deep review, and its own is the quick one, grounded
  // in the stack's.
  private stackOf(id: string, snap: Snapshot): Project | null {
    const p = snap.projects.of.has(id) ? this.projectOf(id, snap) : undefined;
    if (!p || snap.entries.get(id)?.item.state !== "open") return null;
    return p.members.filter((m) => snap.entries.get(m)?.item.state === "open").length >= 2 ? p : null;
  }

  // Its stack's review is written (or failed) for the PRs it has now, so its own review can read it; else it's started.
  private stackReady(id: string, snap: Snapshot): boolean {
    const p = this.stackOf(id, snap);
    if (!p || !this.review?.design) return true;
    const kept = this.store.kvAt("design:", p.id);
    if (kept?.design?.key === p.key || kept?.error?.key === p.key) return true;
    if (this.autoAi() && this.designing.size === 0 && this.wantsDesign(p)) this.startDesign(p); // one at a time, as the pump's
    return false;
  }

  // A project by its id, its link (inbox://project/…) or any of its PRs.
  private findProject(ref: string, snap: Snapshot): Effect.Effect<Project, RefError> {
    return Effect.gen({ self: this }, function* () {
      const place = placeOf(ref);
      const id = place && "project" in place ? place.project : ref;
      const p = this.projectOf(id, snap) ?? this.projectOf(yield* this.resolve(id), snap);
      if (!p) return yield* new NotFound({ message: `${ref} isn't in a project: no other PR links it or is stacked with it` });
      return p;
    });
  }

  // Its design's name for it, else its lead PR's title.
  projectTitle(p: Project, snap: Snapshot): string {
    return this.store.kvAt("design:", p.id)?.design?.title ?? snap.entries.get(p.lead)?.item.title ?? "";
  }

  projectRef(id: string, snap: Snapshot): ProjectRef | undefined {
    const p = this.projectOf(id, snap);
    return p && projectRef(p, (x) => snap.entries.get(x)?.item, id, this.projectTitle(p, snap));
  }

  private projectMember(id: string, snap: Snapshot, design: ProjectDesign | null): ProjectMember {
    const e = snap.entries.get(id)!;
    const it = e.item;
    const at = this.seat(id, snap);
    const part = design?.parts.find((x) => x.id === id);
    const ai = snap.reviews.get(id);
    return {
      id,
      repo: it.repo,
      number: it.number,
      title: it.title,
      url: it.url,
      by: byOf(e),
      state: it.state,
      draft: it.draft,
      ci: it.ci,
      review: it.review_decision,
      size: { add: it.additions, del: it.deletions },
      bucket: at.bucket,
      why: at.why,
      ...(ai?.head_oid === it.head_oid && { risk: ai.risk, ...(ai.lean && { lean: ai.lean }) }),
      ...(part && { role: part.role, does: part.does }),
    };
  }

  // A PR's project for its review's sidebar.
  projectSide(id: string, snap: Snapshot): ProjectSide | null {
    const p = this.projectOf(id, snap);
    if (!p || !snap.projects.of.has(id)) return null;
    const design = this.store.kvAt("design:", p.id)?.design ?? null;
    const part = design?.parts.find((x) => x.id === id);
    return {
      id: p.id,
      title: this.projectTitle(p, snap),
      members: this.reviewing(p, snap, design).map((m) => this.projectMember(m, snap, design)),
      current: id,
      ...(part && { role: part.role, does: part.does }),
    };
  }

  // Its PRs in the order to review them: its design's suggestion, else as they go out.
  private reviewing(p: Project, snap: Snapshot, design: ProjectDesign | null): string[] {
    const out = this.rollout(p, snap, design).flatMap((s) => {
      const state = snap.entries.get(s.id)?.item.state;
      return state ? [{ id: s.id, state }] : [];
    });
    return reviewSequence(out, design?.review ?? []);
  }

  // Its PRs in the order they go out, each open one with its deploy group once its design gives a rollout.
  private rollout(p: Project, snap: Snapshot, design: ProjectDesign | null): { id: string; step: number | null }[] {
    const item = (id: string) => snap.entries.get(id)?.item;
    const steps = rolloutSteps(p.members, design?.rollout ?? [], {
      state: (id) => item(id)?.state,
      below: (id) => snap.stacks.nodes.get(id)?.parent,
      needs: (id) => item(id)?.requires ?? [],
    });
    if (!design?.rollout.length) for (const s of steps) s.step = null;
    return steps;
  }

  // GET /api/projects/:id (a member's id works too). Opening it starts its design when none is written for these members.
  projectView(ref: string): Effect.Effect<ProjectView, RefError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.requireConfig();
      const snap = this.snapshot();
      const p = yield* this.findProject(ref, snap);
      if (this.wantsDesign(p)) this.startDesign(p);
      const kept = this.store.kvAt("design:", p.id);
      const design = kept?.design ?? null;
      const members = this.rollout(p, snap, design).map((s) => {
        const m = this.projectMember(s.id, snap, design);
        if (s.step !== null) m.step = s.step;
        return m;
      });
      const open = members.filter((m) => m.state === "open").length;
      const moved = design
        ? members.flatMap(({ id, state }) => {
            const read = design.heads[id];
            return state !== "closed" && read !== undefined && read !== snap.entries.get(id)!.item.head_oid ? [id] : [];
          })
        : [];
      const running = this.designing.get(p.id) ?? null;
      // Where a comment on the design goes: what's been said there, so yours shows once GitHub has it.
      const said = yield* this.convos.view(p.lead, false);
      const talk = said.conversation
        .filter((c) => c.path === null)
        .flatMap((c) => c.comments.filter((k) => !k.bot && k.body.trim()))
        .toSorted((a, b) => a.at.localeCompare(b.at))
        .slice(-10)
        .map((k) => ({ author: k.author, body: k.body, at: k.at, url: k.url }));
      return {
        id: p.id,
        title: this.projectTitle(p, snap),
        lead: p.lead,
        repos: p.repos,
        members,
        review: reviewSequence(members, design?.review ?? []),
        open,
        design,
        design_stale: !!design && open > 0 && (design.key !== p.key || moved.length > 0),
        design_moved: moved,
        design_running: running,
        design_error: running || kept?.error?.key !== p.key ? null : kept.error.message,
        talk,
        talk_error: said.conversation_error,
      };
    });
  }

  // POST /api/projects/:id/design (Review again): its design, written now unless it's being written.
  writeDesign(ref: string): Effect.Effect<{ ok: true; running: string }, RefError | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const snap = this.snapshot();
      const p = yield* this.findProject(ref, snap);
      if (!this.review?.design) return yield* new Conflict({ message: "Designs need your agent, which this desk doesn't run" });
      this.startDesign(p);
      return { ok: true as const, running: this.designing.get(p.id) ?? this.now().toISOString() };
    });
  }

  // Open PRs whose AI review couldn't check out their head this commit: the machine's or GitHub's, so a bubble says it.
  checkoutsFailing(snap: Snapshot): Overview["checkouts"] {
    const failing = this.jobs
      .list()
      .filter((j) => j.kind === "ai_review" && j.state !== "running" && j.state !== "done" && j.error?.startsWith(CHECKOUT_FAILED))
      .filter((j) => {
        const it = snap.entries.get(j.key)?.item;
        return it?.state === "open" && it.head_oid === j.head;
      })
      .toSorted((a, b) => (b.finished_at ?? b.queued_at).localeCompare(a.finished_at ?? a.queued_at));
    return failing.length ? { prs: failing.map((j) => j.key), error: failing[0]!.error! } : null;
  }

  // One with no design for its members, whose last try wasn't for them either, and two or more open PRs. New commits don't
  // count: a design takes minutes and its PRs' reviews wait for it, so writing it again for them is yours to ask.
  private wantsDesign(p: Project): boolean {
    if (!this.review?.design || this.designing.has(p.id)) return false;
    const kept = this.store.kvAt("design:", p.id);
    if (kept?.design?.key === p.key || kept?.error?.key === p.key) return false;
    const snap = this.snapshot();
    return p.members.filter((m) => snap.entries.get(m)?.item.state === "open").length >= 2;
  }

  private startDesign(p: Project): void {
    if (this.stopped || this.designing.has(p.id)) return;
    this.designing.set(p.id, this.now().toISOString());
    this.runner.fork(
      `design of ${p.id}`,
      this.runDesign(p).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.designing.delete(p.id);
            this.changed();
            this.pumpAi(); // its PRs' reviews waited for it
          }),
        ),
      ),
      p.id,
    );
    this.changed();
  }

  // Each member's description and diff (cached per commit, as its review reads them), then your agent's read of them all,
  // which may clone their repos to settle what it can. What fails is kept beside the last design, for these members.
  private runDesign(p: Project): Effect.Effect<void> {
    const started = Date.now();
    return Effect.gen({ self: this }, function* () {
      const snap = this.snapshot();
      const members: DesignMember[] = yield* Effect.forEach(
        p.members,
        (id) => {
          const it = snap.entries.get(id)!.item;
          const up = snap.stacks.nodes.get(id)?.parent;
          const below = up ? shortRef(snap.entries.get(up)!.item) : null;
          return this.prText(id).pipe(
            Effect.map((t): DesignMember => ({ item: it, body: t.body, files: t.files, below, needs: it.requires ?? [] })),
            Effect.orElseSucceed((): DesignMember => ({ item: it, body: it.body ?? "", files: null, below, needs: it.requires ?? [] })),
          );
        },
        { concurrency: 3 },
      );
      const review = this.review;
      const ask = review?.design?.bind(review);
      // A scratch folder of its own, for the repos it clones to answer what it can; gone once it's written.
      const out = yield* ask
        ? Effect.acquireUseRelease(
            Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "inbox-design-"))),
            (work) =>
              ask(designPrompt(this.me(), members), work, DESIGN_SCHEMA, this.agent(), this.agentRuns(), (a) => rolloutAgain(a, members)),
            (work) =>
              Effect.sync(() => {
                fs.rmSync(work, { recursive: true, force: true });
              }),
          )
        : Effect.fail(new Conflict({ message: "Designs need your agent, which this desk doesn't run" }));
      if (out.again) {
        const left = rolloutBreaks(out.answer, members).length;
        this.log(
          `design of ${p.id}: its rollout broke what stacks or needs allow, so it was asked again: ${out.again.failed === null ? (left ? `${left} still broken, which the page moves later` : "fixed") : `that failed (${out.again.failed}), so the first answer stands`}`,
        );
      }
      const read = designOf(out.answer, members);
      const got = "error" in read ? yield* new ClaudeBadOutput({ message: read.error }) : read;
      for (const d of got.dropped) this.log(`design of ${p.id}: ${d}: dropped`);
      const seconds = Math.round((Date.now() - started) / 1000);
      const design: ProjectDesign = {
        ...got.design,
        key: p.key,
        heads: Object.fromEntries(members.map((m) => [m.item.id, m.item.head_oid])),
        model: out.model,
        at: this.now().toISOString(),
        seconds,
      };
      this.store.putKvAt("design:", p.id, { design, error: null });
      this.log(
        `design of ${p.id}: ${members.length} PRs, ${design.contracts.length} contracts, ${design.concerns.length} concerns; ${seconds}s`,
      );
    }).pipe(
      Effect.catch((e) =>
        Effect.sync(() => {
          const was = this.store.kvAt("design:", p.id)?.design ?? null;
          this.store.putKvAt("design:", p.id, { design: was, error: { message: messageOf(e), key: p.key, at: this.now().toISOString() } });
          this.log(`design of ${p.id} failed: ${messageOf(e)}`);
        }),
      ),
    );
  }

  // Projects whose row is on the Inbox's Urgent or Standard get their design in the background, one at a time, top first.
  pumpDesigns(): void {
    if (this.stopped || !this.loaded || !this.autoAi() || this.designing.size > 0) return;
    const snap = this.snapshot();
    if (![...snap.projects.list.values()].some((p) => this.wantsDesign(p))) return;
    const inbox = Effect.runSync(Effect.option(this.queue()));
    if (Option.isNone(inbox)) return;
    for (const c of [...inbox.value.inbox.urgent, ...inbox.value.inbox.standard]) {
      const p = c.project && this.projectOf(c.project.id, snap);
      if (p && this.wantsDesign(p)) {
        this.startDesign(p);
        return;
      }
    }
  }

  // ---------------------------------------------------------------- views

  // What an entry point checks first; what runs after a snapshot asserts it (this.loaded!).
  requireConfig(): Effect.Effect<LoadedConfig, Unavailable> {
    return Effect.suspend((): Effect.Effect<LoadedConfig, Unavailable> => {
      if (this.loaded) return Effect.succeed(this.loaded);
      const errors = this.configErrors.map((e) => `${e.path}: ${e.message}`).join("; ");
      return Effect.fail(new Unavailable({ message: `config has errors: ${errors}`, reason: "config" }));
    });
  }

  summary(id: string, snap: Snapshot): BoardSummary {
    const cfg = this.loaded!.config.boards.find((b) => b.id === id)!;
    const b = snap.boards.get(id)!;
    const cleared = b.result.inactive.filter((x) => !snap.entries.get(x)!.resolved && !laneOwned(snap.entries.get(x)!)).length;
    const counts = { now: 0, today: 0, blocked: 0, later: 0, fyi: 0, hide: 0, cleared };
    let fresh = 0;
    for (const bucket of keysOf(b.result.order)) {
      counts[bucket] = b.result.order[bucket].length;
      if (bucket !== "hide") fresh += b.result.order[bucket].filter((x) => snap.entries.get(x)!.isNew).length;
    }
    return { id, name: cfg.name, space: cfg.space, counts, new: fresh, ...(b.error !== undefined && { error: b.error }) };
  }

  overview(): Effect.Effect<Overview, Unavailable> {
    return Effect.gen({ self: this }, function* () {
      const loaded = yield* this.requireConfig();
      const snap = this.snapshot();
      const focus = yield* this.focus();
      return {
        me: this.me(),
        synced_at: this.syncedAt,
        syncing: this.syncing,
        sync_error: this.syncError,
        sentry: webSentry(),
        config_errors: this.configErrors,
        connectors: this.connectors.map((c) => c.status()),
        spaces: loaded.config.spaces.map((s) => ({
          id: s.id,
          name: s.name,
          boards: loaded.config.boards.filter((b) => b.space === s.id).map((b) => this.summary(b.id, snap)),
        })),
        focus: {
          now: focus.sections.now.length,
          today: focus.sections.today.length,
          new: [...focus.sections.now, ...focus.sections.today].filter((c) => c.new).length,
          asks: this.inquiries().filter((q) => !q.answer).length,
          sessions: this.sessions.active().length,
        },
        inflight: { total: [...snap.entries.values()].filter((e) => e.inflight).length },
        agent: this.settings["agent.coordinator"],
        open_next: this.settings["queue.open_next"],
        ai_agent: agentName(this.settings["agent.harness"]),
        rate_limit: this.gh.api.rateLimit(),
        checkouts: this.checkoutsFailing(snap),
        update: this.updates.view(),
      };
    });
  }

  // Your PRs back on top of the queue: handed back, or ready and nobody's asked to review them.
  needsCards(snap: Snapshot, seen: Set<string>): Card[] {
    const out: Card[] = [];
    for (const id of snap.needs.keys()) {
      seen.add(id);
      out.push(this.queueCard(snap.entries.get(id)!, snap.best.get(id)!, snap));
    }
    return out;
  }

  // A Now or Today card carries its AI review, to skim before opening it.
  queueCard(e: Entry, p: Placement, snap: Snapshot): Card {
    const c = this.card(e, p, snap);
    const it = e.item;
    c.preflight = this.preflight(e, snap);
    const sig = e.analysis.signals.me;
    // Waiting on your review: asked of you, or pushed to since your review; not a draft, which nobody waits on yet.
    const asked = it.kind === "pr" && !it.draft && (sig.requested || sig.pushed_since_review);
    c.group = c.handed_back ? "back" : it.kind === "pr" && sig.author ? "mine" : asked ? "review" : "other";
    if (it.kind === "pr" && sig.author && this.replyOnly(e) && c.cta !== "reviewers") c.cta = "reply"; // asking someone comes first
    return c;
  }

  // Someone else's open PR its AI review of this commit calls low risk and not one to read closely, and small: quick to
  // review, so a cheap unblock. Its words for the bolt's tooltip; null when it isn't.
  quick(e: Entry, snap: Snapshot): string | null {
    const it = e.item;
    if (it.kind !== "pr" || it.state !== "open" || it.draft || e.analysis.signals.me.author) return null;
    const ai = snap.reviews.get(it.id);
    const lines = it.additions + it.deletions;
    if (ai?.head_oid !== it.head_oid || ai.risk !== "low" || ai.verdict === "look" || lines > QUICK_LINES) return null;
    // The newer review's parts, when it has them: nothing it kept to raise, nothing it breaks, and it does what it says.
    if (ai.concerns.length || ai.interfaces?.some((x) => x.breaking)) return null;
    const fit = ai.intent?.fit;
    if (fit === "partial" || fit === "differs") return null;
    return `Quick to review: low risk, ${lines} ${lines === 1 ? "line" : "lines"}${fit === "matches" ? ", does what it says" : ""}`;
  }

  // The latest AI review's outcome (for an older head unless it's ready), and what happens next.
  preflight(e: Entry, snap: Snapshot): Preflight {
    const it = e.item;
    if (!this.reviewable(e)) return { state: "none" };
    const ai = snap.reviews.get(it.id);
    const got = ai
      ? {
          verdict: ai.verdict,
          risk: ai.risk,
          summary: ai.summary,
          ...(ai.since && { since: ai.since }),
          concerns: ai.concerns.slice(0, 2),
          notes: ai.notes.length,
        }
      : {};
    const state = (): Preflight["state"] => {
      if (ai?.head_oid === it.head_oid) return "ready";
      if (this.aiRunning(it.id)) return ai ? "stale" : "running";
      const tried = this.aiFailedOn(it); // opening it doesn't start one: its review says why
      if (tried && this.jobs.get("ai_review", it.id)?.state === "failed") return "failed";
      if (!this.autoAiOn()) return "off";
      if (this.aiPausedNow()) return "paused"; // a try to come waits out the pause too
      if (tried) return "failed";
      return ai ? "stale" : "queued";
    };
    return { state: state(), ...got };
  }

  // Your own open PR whose only action is answering someone: nothing to fix, nothing to merge yet.
  replyOnly(e: Entry): boolean {
    const it = e.item;
    if (it.state !== "open" || e.inflight || it.draft || it.ci === "red" || it.mergeable === "conflict") return false;
    if (it.review_decision === "changes_requested" || (it.review_decision === "approved" && it.ci === "green")) return false;
    return owesReply(it, this.me());
  }

  // Said once above the queue, not on every card: a failed login stops every agent, so it's Claude as a whole.
  paused(): Paused | null {
    const login = (why: string | null | undefined) => !!why?.endsWith(notLoggedIn(this.agent()));
    const ai = this.autoAiOn() && this.aiPausedNow() ? this.aiPaused!.why : null;
    if (login(ai) || (!this.judge.offReason() && login(this.judge.error))) return { who: "claude", why: pausedWords(this.agent()) };
    return ai ? { who: "ai", why: ai } : null;
  }

  // A project is one line here, as in the queue.
  focus(): Effect.Effect<FocusView, Unavailable> {
    return Effect.map(this.requireConfig(), () => {
      const snap = this.snapshot();
      const sections = this.top(snap, new Set());
      oneLinePerProject(sections, ["now", "today"], snap.projects, snap.stacks);
      const notes = this.notesView(snap);
      return {
        sessions: this.sessions.active(),
        sections,
        notes: [...notes.due, ...notes.urgent, ...notes.open, ...notes.fyi],
        paused: this.paused(),
      };
    });
  }

  // Now and Today in the queue's order, which the AI reviews run in too: what was handed back, then each board's. A PR whose
  // AI review isn't written yet is there too, its preflight saying so.
  top(snap: Snapshot, seen: Set<string>): FocusView["sections"] {
    const loaded = this.loaded!;
    const sections: FocusView["sections"] = { now: this.needsCards(snap, seen), today: [] };
    for (const bucket of ["now", "today"] as const) {
      for (const board of boardsOf(loaded)) {
        for (const id of snap.boards.get(board.config.id)!.result.order[bucket]) {
          const p = snap.best.get(id);
          if (seen.has(id) || !p || p.bucket !== bucket || p.board !== board.config.id) continue;
          seen.add(id);
          sections[bucket].push(this.queueCard(snap.entries.get(id)!, p, snap));
        }
      }
    }
    return { now: byPart(queueOrder(sections.now)), today: byPart(queueOrder(sections.today)) };
  }

  // The single surface: every item once, at its best placement across boards.
  queue(): Effect.Effect<QueueView, Unavailable> {
    return Effect.map(this.requireConfig(), (loaded) => {
      const snap = this.snapshot();
      const seen = new Set<string>();
      const sections: QueueView["sections"] = { ...this.top(snap, seen), blocked: [], later: [], fyi: [] };
      const hidden: Card[] = [];
      for (const bucket of ["blocked", "later", "fyi", "hide"] as const) {
        for (const board of boardsOf(loaded)) {
          for (const id of snap.boards.get(board.config.id)!.result.order[bucket]) {
            const p = snap.best.get(id);
            if (seen.has(id) || !p || p.bucket !== bucket || p.board !== board.config.id) continue;
            seen.add(id);
            (bucket === "hide" ? hidden : sections[bucket]).push(this.card(snap.entries.get(id)!, p, snap));
          }
        }
      }
      const leads = oneLinePerProject(sections, ROW_RANK, snap.projects, snap.stacks);
      // What the rules or Claude hid, an urgent criterion still brings to the Inbox.
      const lifted = hidden.filter((c) => this.urgency.urgent(snap.entries.get(c.id)!));
      const kept = hidden.filter((c) => !lifted.includes(c));
      const quick = (c: Card): Card => {
        const q = this.quick(snap.entries.get(c.id)!, snap);
        return q ? { ...c, quick: q } : c;
      };
      const inbox = this.urgency.inbox(
        snap,
        [...byPart([...sections.now, ...sections.today]), ...sections.later, ...sections.fyi, ...lifted].map(quick),
      );
      const blockedSince = this.store.kv("blocked") ?? {};
      const aged = (c: Card): Card => {
        const e = snap.entries.get(c.id)!;
        const asked = e.analysis.signals.me.author && e.analysis.signals.pr.waiting_on.length > 0;
        return { ...c, waiting_since: blockedSince[c.id]?.since ?? (asked ? askedAt(e.item, this.me()) : c.waiting_since) };
      };
      // Your PRs in Merging that another PR blocks: Merging has them, and Blocked lists them in their chain too.
      const merging = [...snap.entries.values()]
        .filter((e) => laneOwned(e) && e.analysis.signals.pr.blocked && !snap.chains.head.has(e.item.id) && !snap.parked.has(e.item.id))
        .map((e) => {
          const pr = e.analysis.signals.pr;
          const c = this.card(e, this.shownAt(e, snap), snap);
          c.why = `in Merging \u00b7 blocked by ${pr.blocker}, which ${pr.blocker_waits}`;
          return c;
        });
      // Chains whose next step waits on someone else: their head says on what.
      const parked = [...snap.parked].map((id) => {
        const e = snap.entries.get(id)!;
        const c = this.card(e, this.shownAt(e, snap), snap);
        const waits = e.analysis.signals.pr.waits;
        const back = this.sentBack(e, snap.reviews);
        c.why = back
          ? `sent back to ${back.name}: ${back.issues} ${back.issues === 1 ? "issue" : "issues"} its review found`
          : e.inflight
            ? "is in Merging"
            : waits !== ""
              ? waits
              : (e.resolved?.reason ?? (e.status === "active" ? "is open" : `is ${e.status}`));
        return c;
      });
      sections.blocked = blockedOrder([...sections.blocked, ...merging, ...parked].map(aged), (id) => snap.deps.get(id)?.needs ?? []);
      const cleared: Card[] = [];
      const resolved: Card[] = [];
      // Resolved is what was in front of you (Now, Today), asked of you, or what you touched, from the last day: FYI and hidden
      // items, and the rest of Later, resolve silently.
      const since = new Date(this.now().getTime() - RESOLVED_SHOWN).toISOString();
      const yours = (e: Entry, p: Placement | null) =>
        (e.resolved?.at ?? e.item.updated_at) >= since &&
        (p?.bucket === "now" ||
          p?.bucket === "today" ||
          !!e.state.seen_at ||
          e.resolved?.reason === "no longer requested" ||
          e.resolved?.actor.toLowerCase() === this.me().toLowerCase());
      for (const board of boardsOf(loaded)) {
        const b = snap.boards.get(board.config.id)!;
        for (const id of b.result.inactive) {
          if (seen.has(id) || snap.chains.head.has(id) || snap.parked.has(id)) continue;
          seen.add(id);
          const e = snap.entries.get(id)!;
          if (laneOwned(e)) continue; // Merging shows it
          if (e.resolved) {
            const p = this.placementOf(id, snap);
            // A broken chain stays in sight under its head until you stop its steps waiting.
            if (yours(e, p) || snap.steps.has(id)) resolved.push(this.card(e, p, snap));
          } else cleared.push(this.card(e, b.result.placements.get(id)!, snap));
        }
      }
      const view: QueueView = {
        inquiries: arrange(
          this.inquiries().filter((q) => !q.answer),
          askOrder,
        ),
        notes: this.notesView(snap),
        sessions: this.sessions.cards(),
        sections,
        hidden: kept,
        cleared,
        resolved: resolved.sort((a, b) => (b.resolved_at ?? "").localeCompare(a.resolved_at ?? "")),
        paused: this.paused(),
        stacks: this.stacksOf([...leads, ...merging, ...hidden, ...cleared, ...resolved], snap),
        inbox,
        first_pass: this.firstPass(snap),
      };
      this.placements.note(view, snap);
      return view;
    });
  }

  // A new desk's first minutes, said on its Inbox: the first sync, then what the judge and the scorer haven't answered yet.
  // Once they're through, or held (a bubble says why), it's done for good.
  firstPass(snap: Snapshot): FirstPass | null {
    if (this.store.get("first_pass") !== "running") return null;
    if (!this.syncedAt) {
      if (this.syncError) return null;
      const p = this.gh.progress;
      const done = p?.done ?? 0;
      const total = p?.total ?? 0;
      const found = p?.found ?? 0;
      const so = !found ? "" : done < total ? ` ${found} found so far` : ` ${found} found, reading them`;
      return { step: "sync", done, total, found, line: `Getting your PRs from GitHub…${so}` };
    }
    const entries = this.urgency.entries(snap);
    const scoring = this.urgency.scorer() !== null;
    const sorting = new Set(this.judge.offReason() ? [] : this.judge.queue().map((g) => g.item.id));
    const answered = entries.filter(
      (e) =>
        !sorting.has(e.item.id) &&
        (!scoring || this.store.get(`score:${e.item.id}`) !== null) &&
        !this.urgency.outcomes(e).some((o) => o.waiting),
    ).length;
    if (answered === entries.length || this.judge.status().retry_at || this.urgency.held) {
      this.store.set("first_pass", "done");
      return null;
    }
    const what = entries.every((e) => e.item.kind === "pr") ? "PRs" : "items";
    return {
      step: "sort",
      done: answered,
      total: entries.length,
      found: entries.length,
      line: `Sorting ${entries.length} ${what}… ${answered} done`,
    };
  }

  // The most urgent board placement, for items that have no active one (resolved, cleared).
  placementOf(id: string, snap: Snapshot): Placement | null {
    const all = [...snap.boards.values()].map((b) => b.result.placements.get(id)).filter((p): p is Placement => p !== undefined);
    return all.sort((a, b) => RANK[a.bucket] - RANK[b.bucket])[0] ?? null;
  }

  // Where an item's card says it is; a PR in Merging is Merging's whatever its boards say.
  shownAt(e: Entry, snap: Snapshot): Placement | null {
    const p = snap.best.get(e.item.id) ?? this.placementOf(e.item.id, snap);
    return p && laneOwned(e) ? { ...p, bucket: "fyi", why: "merging" } : p;
  }

  board(id: string): Effect.Effect<BoardView, Unavailable | NotFound> {
    return Effect.gen({ self: this }, function* () {
      const loaded = yield* this.requireConfig();
      if (!loaded.config.boards.some((b) => b.id === id)) return yield* new NotFound({ message: `no board "${id}"` });
      const snap = this.snapshot();
      const b = snap.boards.get(id)!;
      // A waiting step's line is its chain's head's.
      const cards = (ids: string[]) =>
        ids.filter((x) => !snap.chains.head.has(x)).map((x) => this.card(snap.entries.get(x)!, b.result.placements.get(x)!, snap));
      return {
        board: { ...this.summary(id, snap), queries: b.queries },
        sections: {
          now: cards(b.result.order.now),
          today: cards(b.result.order.today),
          blocked: cards(b.result.order.blocked),
          later: cards(b.result.order.later),
          fyi: cards(b.result.order.fyi),
        },
        hidden: cards(b.result.order.hide),
        cleared: cards(b.result.inactive.filter((x) => !snap.entries.get(x)!.resolved && !laneOwned(snap.entries.get(x)!))),
      };
    });
  }

  resolve(text: string): Effect.Effect<string, RefError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.requireConfig();
      const ids = [...this.snapshot().entries.keys()];
      if (ids.includes(text)) return text;
      const link = linkRef(text);
      if (link && "refused" in link) return yield* new NotFound({ message: link.refused });
      const ref = link?.id ?? text;
      if (ids.includes(ref)) return ref;
      const refs = this.connectors.flatMap((c) => c.refOf(ref, ids) ?? []);
      if (!refs.length)
        return yield* new NotFound({ message: `can't read "${ref}"; use owner/repo#123, repo#123, a GitHub URL or an inbox:// link` });
      const found = refs.flatMap((r) => r.held);
      const [first] = found;
      if (found.length === 1 && first !== undefined) return first;
      if (found.length === 0) return yield* new NotFound({ message: `no item "${ref}" on the desk` });
      return yield* new AmbiguousRef({ message: `"${ref}" matches ${found.length} items`, ref, candidates: found });
    });
  }

  item(ref: string): Effect.Effect<ItemDetail, RefError> {
    return Effect.gen({ self: this }, function* () {
      const loaded = yield* this.requireConfig();
      const snap = this.snapshot();
      const id = yield* this.resolve(ref);
      const e = snap.entries.get(id)!;
      const placements = boardsOf(loaded)
        .map((b) => snap.boards.get(b.config.id)!.result.placements.get(id))
        .filter((p): p is Placement => p !== undefined);
      const j = snap.judging.get(id);
      const a = j ? this.store.read(`judge:${id}`, JudgeAnswerSchema) : null;
      return {
        card: this.card(e, this.shownAt(e, snap), snap),
        item: e.item,
        signals: e.analysis.signals,
        placements,
        ...(j && { judge: { signals: j.signals, saw: a?.signals ?? null, at: a?.at ?? null, fresh: a?.key === j.key } }),
        state: stateOf(e.state),
        handoff_prompt: renderTemplate(
          e.item.kind === "issue"
            ? loaded.config.handoff.issue
            : e.analysis.signals.me.author
              ? loaded.config.handoff.mine
              : loaded.config.handoff.prompt,
          e.analysis.signals,
        ),
        ai: snap.reviews.get(id) ?? null,
        ai_stale: (snap.reviews.get(id)?.head_oid ?? e.item.head_oid) !== e.item.head_oid,
        generating: this.aiRunning(id),
        activity: this.store.activity({ after: 0, limit: ITEM_ACTIVITY, item: id, latest: true }),
        log: this.placements.log(id),
        stack: this.stack(id, snap),
        project: this.projectSide(id, snap),
        ...(e.item.kind === "issue" && this.issueView(e)),
      };
    });
  }

  // ---------------------------------------------------------------- review

  pr(ref: string): Effect.Effect<Entry, RefError | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      const e = this.snapshot().entries.get(id)!;
      if (e.item.kind !== "pr") return yield* new BadRequest({ message: `${e.item.id} is an issue; reviews are for pull requests` });
      return e;
    });
  }

  // GET /api/review/:id. Opening a PR starts its AI review (auto_ai, none for this commit) and Claude's read; `ahead` neither.
  // What fails the diff is files_error, reported; what fails the conversation, conversation_error.
  reviewView(ref: string, ahead = false): Effect.Effect<ReviewView, RefError | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const id = (yield* this.pr(ref)).item.id;
      const diff = this.prText(id).pipe(
        Effect.matchCauseEffect({
          onFailure: (cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
            const err = Cause.squash(cause);
            return Effect.sync(() => {
              report(err, "diff", id);
              const none: { files: ReviewFile[]; head: string | null; error: string } = { files: [], head: null, error: messageOf(err) };
              return none;
            });
          },
          onSuccess: (t) => Effect.succeed({ files: t.files, head: t.head ?? null, error: null }),
        }),
      );
      const [talk, got, checks] = yield* Effect.all([this.convos.view(id, !ahead), diff, this.checksOf(id)], {
        concurrency: "unbounded",
      });
      const snap = this.snapshot();
      const e = snap.entries.get(id)!;
      if (!ahead && this.autoAi() && this.wantsAi(e, snap)) this.startAi(id);
      const d = yield* this.item(id);
      // A deep review of this commit, with steps, guides the Review tab in the AI review's place.
      const deep = this.store.kvAt("deep:", id)?.review ?? null;
      const guidedBy = deep && deep.head_oid === (got.head ?? e.item.head_oid) && deep.steps.length > 0 ? deep : null;
      // Its steps and its findings, pinned to their lines, are then what the window draws as the review.
      const shownAi = guidedBy ? deepGuide(guidedBy, got.files, d.ai_stale ? null : d.ai) : d.ai;
      const job = this.jobs.get("ai_review", id);
      const running = job?.state === "running";
      const own = !running && job?.head === e.item.head_oid ? job.error : null;
      // A PR the desk would have reviewed on its own says why it didn't.
      const paused = this.autoAiOn() && this.aiPausedNow() && this.wantsAi(e, snap) ? `AI reviews are paused: ${this.aiPaused!.why}` : null;
      return {
        card: this.replyOnly(e) && d.card.cta !== "reviewers" ? { ...d.card, cta: "reply" } : d.card,
        item: d.item,
        handoff_prompt: d.handoff_prompt,
        files: got.files,
        diff_head: got.head ?? e.item.head_oid,
        files_error: got.error,
        order: reviewOrder(
          got.files,
          shownAi,
          guidedBy ? false : d.ai_stale,
          tagsOf(this.loaded?.tags ?? [], got.files, e.analysis.signals, d.ai?.tags),
        ),
        ai: shownAi,
        ai_stale: guidedBy ? false : d.ai_stale,
        ai_error: running ? null : (own ?? paused),
        generating: running,
        ai_job: running || job?.head === e.item.head_oid ? (this.autoAiOn() ? this.aiWaits(job) : job) : null,
        approve: this.canApprove(e),
        activity: d.activity,
        stack: d.stack,
        project: d.project,
        asks: this.asks(id),
        ...checks,
        reviewers: standings(d.item, this.me()),
        merge: mergeLine(d.item),
        viewed: this.viewedOf(id),
        ...talk,
        deep,
        deep_on: this.deeply(),
        deep_running: running && this.deeply() ? (job?.started_at ?? null) : null,
        deep_error: running ? null : (this.store.kvAt("deep:", id)?.error ?? null),
      };
    });
  }

  // ---------------------------------------------------------------- deep reviews (src/deep.ts)

  // Your agent's model and effort (Settings → Agent): every review, deep review, issue review and automation names them,
  // so none runs on the CLI's own default.
  agentRuns(): AgentRuns {
    return this.coordinator.runs();
  }

  // The review the desk runs is a deep review where the PR's code checks out; a desk without checkouts gets the AI review.
  deeply(): boolean {
    return !!this.review?.checkout && !!this.review.deep;
  }

  // POST /api/review/:id/deep (Review again): the PR's review, run now unless one is; it answers at once and runs on.
  deepReview(ref: string): Effect.Effect<{ ok: true; running: string }, RefError | BadRequest | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const e = yield* this.pr(ref);
      if (!this.deeply()) return yield* new Conflict({ message: "A deep review needs the PR's code, which this desk can't check out" });
      this.startAi(e.item.id);
      return { ok: true as const, running: this.jobs.get("ai_review", e.item.id)?.started_at ?? this.now().toISOString() };
    });
  }

  // In the PR's own checkout, reading what it needs and probing what reading can't settle; kept per PR with its commit,
  // or its failure kept beside the last one.
  private runDeep(
    item: Item,
    yours: boolean,
    pr: PrText & { said?: PrSaid; tags: readonly { id: string; ask: string }[] },
    own: string,
    checkout: (item: Item) => Effect.Effect<Checkout, NoCheckout>,
  ): Effect.Effect<DeepReview, AiError> {
    const started = Date.now();
    return Effect.gen({ self: this }, function* () {
      const code = yield* checkout(item);
      const prompt = deepPrompt(item, yours, pr.files, pr.said ?? null, {
        since: pr.since ? pr.since.base.slice(0, 12) : null,
        tags: pr.tags,
        own,
        project: pr.project ?? [],
      });
      const out = yield* this.review!.deep!(prompt, code.dir, deepSchema(pr.tags), this.agent(), this.agentRuns()).pipe(
        Effect.ensuring(code.done),
      );
      const got = deepOf(out.answer);
      const answer = yield* Result.isFailure(got)
        ? Effect.fail(new ClaudeBadOutput({ message: `its answer didn't parse: ${got.failure}` }))
        : Effect.succeed(got.success);
      const seconds = Math.round((Date.now() - started) / 1000);
      const picture = pictureOf(answer.picture);
      if (picture.refused) this.log(`deep review of ${item.id}: its picture: ${picture.refused}: dropped`);
      const grade = gradeOf(answer);
      if (grade.raised) this.log(`deep review of ${item.id}: graded low with a ${grade.raised} reason: raised to medium`);
      const review: DeepReview = {
        ...answer,
        risk_level: grade.level,
        steps: stepsOf(answer.steps, pr.files),
        picture: picture.diagram,
        head_oid: item.head_oid,
        model: out.model,
        at: this.now().toISOString(),
        seconds,
      };
      this.store.putKvAt("deep:", item.id, { review, error: null });
      this.log(
        `deep review of ${item.id}: ${review.lean}, ${review.risk_level} risk, ${review.verdict}, ${review.steps.length} steps, ${review.steps.flatMap((x) => x.notes).length} notes; ${seconds}s`,
      );
      return review;
    }).pipe(
      Effect.tapError((e) =>
        Effect.sync(() => {
          this.store.putKvAt("deep:", item.id, { review: this.store.kvAt("deep:", item.id)?.review ?? null, error: messageOf(e) });
        }),
      ),
    );
  }

  // Your draft's review found blockers or issues (a deep review's, or an AI review's concerns): they go back to the session
  // that opened it, in whichever harness, which fixes them and pushes, and the PR waits on Blocked meanwhile, not on your
  // desk. A clean review, no session to tell, or SENDBACK_ROUNDS tries put it on your desk as any PR. Nothing here writes
  // to GitHub.
  private returnFindings(e: Entry, found: DeepNote[]): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const it = e.item;
      const was = this.store.kvAt("sentback:", it.id);
      if (!found.length || !e.analysis.signals.me.author || !it.draft || !it.head_ref) {
        if (was) this.store.unset(`sentback:${it.id}`);
        return;
      }
      if ((was?.rounds ?? 0) >= SENDBACK_ROUNDS) return;
      const s = yield* this.sessions.opener(it.repo, it.head_ref, this.issues?.clone(it.repo) ?? null);
      if (!s) return;
      const sent = yield* this.sessions.tell(s, sendBackText(it, this.me(), found)).pipe(
        Effect.as(true),
        Effect.catch((err) =>
          Effect.sync(() => {
            this.log(`review of ${it.id}: couldn't send its findings back to ${s.name}: ${err.message}`);
            return false;
          }),
        ),
      );
      if (!sent) return;
      const rounds = (was?.rounds ?? 0) + 1;
      this.store.putKvAt("sentback:", it.id, {
        head: it.head_oid,
        session: `${s.harness}:${s.id}`,
        name: s.name,
        issues: found.length,
        rounds,
        at: this.now().toISOString(),
      });
      this.log(`review of ${it.id}: sent ${found.length} back to ${s.name} (${s.harness} ${s.id}), round ${rounds}`);
      this.changed();
    });
  }

  // Sent back and not on your desk yet: its session hasn't pushed, or its push isn't reviewed yet, within SENDBACK_HOLD.
  sentBack(e: Entry, reviews: Snapshot["reviews"]): { name: string; issues: number } | null {
    const rec = this.store.kvAt("sentback:", e.item.id);
    if (!rec || !e.item.draft || this.now().getTime() - Date.parse(rec.at) > SENDBACK_HOLD) return null;
    const reviewing = rec.head !== e.item.head_oid && reviews.get(e.item.id)?.head_oid !== e.item.head_oid;
    return rec.head === e.item.head_oid || reviewing ? { name: rec.name, issues: rec.issues } : null;
  }

  // The marks (ReviewHunk.mark, ReviewRest.mark) you marked viewed on a PR, kept while it's on the desk.
  private viewedOf(id: string): string[] {
    return this.store.read(`viewed:${id}`, arrayOf(Schema.String)) ?? [];
  }

  // POST /api/review/:id/viewed: marks hunks viewed, or not. It writes nothing to GitHub.
  markViewed(ref: string, marks: string[], viewed: boolean): Effect.Effect<void, RefError | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const id = (yield* this.pr(ref)).item.id;
      const kept = new Set(this.viewedOf(id));
      for (const m of marks) {
        if (viewed) kept.add(m);
        else kept.delete(m);
      }
      this.store.set(`viewed:${id}`, [...kept]);
    });
  }

  // A PR's checks for its review, asked of GitHub only when one is opened or fetched ahead: a sync asks for none. What
  // fails the fetch is checks_error, in GitHub's words.
  checksOf(id: string): Effect.Effect<Pick<ReviewView, "checks" | "checks_error">> {
    return Effect.suspend(() => {
      const it = this.snapshot().entries.get(id)!.item;
      return Effect.match(Cache.get(this.checkRuns, `${id} ${it.node_id} ${it.detail_at}`), {
        onFailure: (e) => ({ checks: null, checks_error: e.message }),
        onSuccess: (list) => ({ checks: checksView(list), checks_error: null }),
      });
    });
  }

  // The changed files and description, kept per head commit; a fetch on its way is shared (see shared.ts).
  prText(id: string): Effect.Effect<PrText, PrTextError> {
    return Effect.suspend((): Effect.Effect<PrText, PrTextError> => {
      const review = this.review;
      if (!review) return Effect.fail(new Conflict({ message: "diffs aren't available in this desk" }));
      const e = this.snapshot().entries.get(id)!;
      const item = e.item;
      // Pushed since you reviewed it: the diff since your review's commit too, for a "since your review" line.
      const me = e.analysis.signals.me;
      const since = me.pushed_since_review
        ? item.reviews.findLast((r) => r.author.toLowerCase() === me.login.toLowerCase() && !!r.commit)?.commit
        : undefined;
      const cached = this.store.read(`pr:${id}`, PrTextSchema);
      if (cached?.head_oid === item.head_oid) return Effect.succeed(cached);
      const fetch = Effect.tap(review.fetchPr(item, since), (t) =>
        Effect.sync(() => {
          this.store.set(`pr:${id}`, { ...t, head_oid: item.head_oid });
        }),
      );
      return Deferred.await(this.fetching.start(id, fetch));
    });
  }

  // POST /api/review/:id/ai (and inbox_brief, `inbox brief`): the cached review for this commit unless `force`. What fails the
  // run is passed on in its words, its error the cause: the run reported it already.
  aiReview(ref: string, force = false): Effect.Effect<AiReview, RefError | BadRequest | Upstream> {
    return Effect.gen({ self: this }, function* () {
      const e = yield* this.pr(ref);
      const cached = this.snapshot().reviews.get(e.item.id);
      if (cached && cached.head_oid === e.item.head_oid && !force) return cached;
      return yield* this.generate(e.item.id).pipe(
        Effect.mapError((err) => new Upstream({ message: err.message, cause: err })),
        // A bug in the run is its ai_error as a failure is, and answered the same way.
        Effect.catchDefect((bug) => Effect.fail(new Upstream({ message: messageOf(bug), cause: bug }))),
      );
    });
  }

  // One run per PR at a time; asking again joins it, and a caller leaving never stops it.
  generate(id: string): Effect.Effect<AiReview, AiError> {
    return Effect.suspend(() => Deferred.await(this.startAi(id)));
  }

  // The PR's AI review, started unless one is on its way: its job runs from now. `fresh` (yours, the queue's) starts its
  // tries over, the loop's retry of a failed one doesn't. Once it's done, a PR that waited on it is on your desk; after a
  // success the pump starts the next, after a failure the job waits out its backoff.
  startAi(id: string, fresh = true): Deferred.Deferred<AiReview, AiError> {
    const running = this.generating.get(id);
    if (running) return running;
    if (!this.stopped) this.jobs.begin("ai_review", id, { item: id, head: this.snapshot().entries.get(id)!.item.head_oid, fresh });
    const d = this.generating.start(id, this.runAi(id), (ok) => {
      if (this.stopped) return;
      this.changed();
      this.notifyNew();
      if (ok) this.pumpAi();
    });
    this.changed();
    return d;
  }

  // What fails it, a bug too, is its ai_error for this commit (reported, and logged with the login's own words), and
  // AI_PAUSE_AFTER of them in a row pause the reviews nobody asked for. The desk stopping interrupts it: nothing is kept.
  runAi(id: string): Effect.Effect<AiReview, AiError> {
    return Effect.gen({ self: this }, function* () {
      const snap = this.snapshot();
      const e = snap.entries.get(id)!;
      const review = Effect.gen({ self: this }, function* () {
        if (!this.review) return yield* new Conflict({ message: "AI review isn't available in this desk" });
        const own = yield* this.reviewSkill();
        // What reviewers said so far; a failed fetch just leaves it out.
        const ctx = yield* this.convos.context(id).pipe(Effect.orElseSucceed(() => null));
        const pr = {
          ...(yield* this.prText(id)),
          stack: this.stackLines(snap, id),
          project: this.projectLines(snap, id),
          own: own.own,
          skill: own.hash,
          ...(ctx && { said: saidOf(ctx) }),
          tags: asksOf(this.loaded?.tags ?? []),
        };
        const checkout = this.review.checkout?.bind(this.review);
        let written: AiReview;
        let found: DeepNote[];
        if (checkout && this.deeply() && !this.stackOf(id, snap)) {
          const deep = yield* this.runDeep(e.item, e.analysis.signals.me.author, pr, own.own?.extra ?? "", checkout);
          written = { ...deepGuide(deep, pr.files, null), skill: own.hash };
          found = deep.steps.flatMap((x) => x.notes).filter((n) => n.kind === "blocker" || n.kind === "issue");
        } else {
          const code = checkout ? yield* checkout(e.item) : null;
          written = yield* this.review
            .generate(
              e.item,
              e.analysis.signals,
              snap.best.get(id)?.why ?? "",
              pr,
              this.agentDir(),
              this.agent(),
              this.agentRuns(),
              code?.dir,
              this.yourMcp(),
            )
            .pipe(Effect.ensuring(code?.done ?? Effect.void));
          // Its concerns are the first notes, each on its line: what it would send back.
          found = written.notes
            .slice(0, written.concerns.length)
            .map((n) => ({ kind: "issue" as const, text: n.body, ask: "", at: `${n.path}:${n.line}`, evidence: "" }));
        }
        yield* this.returnFindings(e, found);
        const doc = yield* this.writeDoc(e.item, pr.files, written);
        const ai = doc ? { ...written, doc } : written;
        this.store.set(`review:${id}`, ai);
        this.jobs.done("ai_review", id);
        this.aiFailures = 0;
        this.aiLastFailed = null;
        if (this.aiPaused) this.log("AI reviews resume");
        this.aiPaused = null;
        for (const why of ai.refused ?? []) this.log(`AI review of ${id}: diagram ${why}: dropped`);
        this.log(
          `AI review of ${id}${ai.code ? " (read the repo)" : ""}: ${ai.risk} risk, ${ai.verdict}, ${ai.concerns.length} concerns, ${ai.notes.length} notes${ai.dropped ? ` (${ai.dropped} the check dropped)` : ""}, ${ai.chunks ? `${ai.chunks.ranked.length} of ${ai.chunks.total} chunks ranked` : "no ranking"}, ${ai.guide ? `${ai.guide.steps.length} steps covering ${ai.guide.steps.reduce((n, st) => n + st.hunks.length, 0)} hunks` : "no walk-through"}`,
        );
        this.retryAgents(notLoggedIn(this.agent()));
        return ai;
      });
      return yield* review.pipe(
        Effect.tapCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() => {
                this.aiFailed(id, Cause.squash(cause));
              }),
        ),
      );
    });
  }

  // ---------------------------------------------------------------- review documents (src/doc.ts, docs/review-format.md)

  // A PR's AI review as a document under <home>/docs: its id, or null when it couldn't be written, which the log says and
  // the review never waits on.
  private writeDoc(item: Item, files: ReviewFile[], ai: AiReview): Effect.Effect<string | null> {
    return Effect.gen({ self: this }, function* () {
      const pr = { title: item.title, repo: item.repo, number: item.number, url: item.url, author: item.author, head: ai.head_oid };
      const r = docOf(pr, files, ai);
      if (!r.ok) return yield* new BadRequest({ message: r.why });
      return (yield* saveDoc(this.home, r.doc, yield* renderDoc(r.doc, r.ai))).id;
    }).pipe(
      Effect.catch((e) =>
        Effect.sync(() => {
          this.log(`AI review of ${item.id}: no document: ${e.message}`);
          return null;
        }),
      ),
    );
  }

  // POST /api/docs (inbox_doc): an agent's document, read as the desk reads its own, kept and rendered.
  submitDoc(text: string): Effect.Effect<DocSaved, BadRequest | FsError> {
    return Effect.gen({ self: this }, function* () {
      const { doc, html, dropped } = yield* renderText(text);
      const saved = yield* saveDoc(this.home, doc, html);
      this.log(`review document ${saved.id} from ${doc.by}: ${doc.pr.title}`);
      return { ...saved, link: permalink({ doc: saved.id }), dropped };
    });
  }

  // POST /api/review/:id/doc: the PR's AI review for this commit as a document, written now if the review has none yet.
  reviewDoc(ref: string): Effect.Effect<DocSaved, RefError | BadRequest | Conflict | FsError> {
    return Effect.gen({ self: this }, function* () {
      const e = yield* this.pr(ref);
      const ai = this.snapshot().reviews.get(e.item.id);
      if (!ai) return yield* new Conflict({ message: `${e.item.id} has no AI review yet` });
      const kept = ai.doc ? yield* loadDoc(this.home, ai.doc, "json") : null;
      if (ai.doc && kept !== null) return { ...this.docPaths(ai.doc), link: permalink({ doc: ai.doc }), dropped: [] };
      const pr = yield* this.prText(e.item.id).pipe(
        Effect.mapError((err) => new Conflict({ message: `no diff to put in it: ${err.message}` })),
      );
      const doc = yield* this.writeDoc(e.item, pr.files, ai);
      if (!doc) return yield* new Conflict({ message: "its document couldn't be written: the desk's log says why" });
      this.store.set(`review:${e.item.id}`, { ...ai, doc });
      return { ...this.docPaths(doc), link: permalink({ doc }), dropped: [] };
    });
  }

  // GET /api/docs/:id and its page.
  doc(id: string, ext: "json" | "html"): Effect.Effect<string, NotFound | FsError> {
    return Effect.flatMap(loadDoc(this.home, id, ext), (text) =>
      text === null ? Effect.fail(new NotFound({ message: `no review document ${id}` })) : Effect.succeed(text),
    );
  }

  private docPaths(id: string) {
    return { id, json: path.join(docsDir(this.home), `${id}.json`), html: path.join(docsDir(this.home), `${id}.html`) };
  }

  // A failed try: its job retries after its backoff, or fails for good with these words.
  private aiFailed(id: string, err: unknown): void {
    if (this.stopped) return; // killed with the desk
    const message = messageOf(err);
    // No checkout of this PR (no clone, a fetch that failed): said on it, never a reason to pause the rest. It costs no
    // agent call and is usually the machine's (git broken, offline), so it spends no try and is retried later.
    if (err instanceof NoCheckout) {
      this.log(`AI review of ${id} not written: ${message}`);
      this.jobs.held("ai_review", id, message, this.now().getTime() + CHECKOUT_RETRY);
      this.changed(); // its bubble
      return;
    }
    report(err, "ai_review", id);
    const detail = err instanceof ClaudeNotLoggedIn ? ` (${err.detail})` : ""; // the login's own words, for the log
    this.log(`AI review of ${id} failed: ${message}${detail}`);
    if (id !== this.aiLastFailed) this.aiFailures++; // one PR timing out again doesn't pause the rest
    this.aiLastFailed = id;
    const down = agentDown(err); // the agent's failure, not this PR's: every review waits with it, and none spends a try
    if (down || this.aiFailures >= AI_PAUSE_AFTER) {
      if (!this.aiPausedNow()) this.log(`AI reviews nobody asked for are paused for ${AI_RETRY / 60_000} min`);
      this.aiPaused = { why: message, until: Date.now() + AI_RETRY };
    }
    if (down) this.jobs.held("ai_review", id, message, this.now().getTime() + AI_RETRY);
    else this.jobs.tried("ai_review", id, message);
  }

  aiPausedNow(): boolean {
    return !!this.aiPaused && Date.now() < this.aiPaused.until;
  }

  // An open PR Claude reviews ahead of time: someone else's, or yours, a draft too, while it's on your desk, not handed off.
  reviewable(e: Entry): boolean {
    const it = e.item;
    if (it.kind !== "pr" || it.state !== "open") return false;
    return !e.analysis.signals.me.author || !e.state.inflight_at;
  }

  // The other PRs it makes one change with, for its review to weigh what they share, and the design when it's for these PRs.
  // Up to 12 of them; none when it's on its own.
  projectLines(snap: Snapshot, id: string): string[] {
    const p = this.projectOf(id, snap);
    if (!p || !snap.projects.of.has(id)) return [];
    const kept = this.store.kvAt("design:", p.id)?.design;
    const design = kept?.key === p.key ? kept : null;
    const shown = p.members.filter((m) => m !== id).slice(0, 11);
    const line = (m: string) => {
      const it = snap.entries.get(m)!.item;
      const part = design?.parts.find((x) => x.id === m);
      return `${m === id ? "-> this PR" : "-"} ${m} (${it.draft ? "draft" : it.state}): ${it.title}${part ? ` (${part.role}: ${part.does})` : ""}`;
    };
    return [
      `"${this.projectTitle(p, snap)}", ${p.members.length} PRs in ${p.repos.join(", ")}:`,
      ...p.members.filter((m) => m === id || shown.includes(m)).map(line),
      ...(p.members.length - 1 > shown.length ? [`- ${p.members.length - 1 - shown.length} more`] : []),
      ...(design
        ? [
            `problem: ${design.problem}`,
            `approach: ${design.approach}`,
            ...design.contracts.map(
              (c) =>
                `contract ${c.kind} ${c.name}: defined in ${c.defined_in}, read by ${c.used_in.join(", ")}${c.holds ? "" : `; breaks: ${c.concern}`}`,
            ),
            ...(design.lean ? [`the stack's review: ${design.lean}: ${design.lean_why ?? ""}`] : []),
            ...design.concerns.map((c) => `stack risk${c.ids.length ? ` (${c.ids.join(", ")})` : ""}: ${c.body}`),
            ...(design.rollout.length
              ? [
                  `deploy order: ${deployGroups(this.rollout(p, snap, design))
                    .map((g, i) => `${i + 1}. ${g.map((s) => s.id).join(", ")}`)
                    .join("; ")}`,
                ]
              : []),
          ]
        : []),
    ];
  }

  // Its stack, bottom first, for its review to say where it sits and what it adds; none when it's on its own.
  // The 3 below and 2 above it, each below with its own review's goal when the desk holds one of its head.
  stackLines(snap: Snapshot, id: string): string[] {
    const st = this.stack(id, snap);
    if (!st || st.line.length < 2) return [];
    const at = st.line.findIndex((m) => m.current);
    const from = Math.max(0, at - 3);
    const to = Math.min(st.line.length, at + 3);
    const goal = (mid: string) => {
      const ai = snap.reviews.get(mid);
      const g = ai?.head_oid === snap.entries.get(mid)?.item.head_oid ? ai?.intent?.goal : undefined;
      return g ? ` (goal: ${g})` : "";
    };
    return [
      `bottom first, on ${st.base}:`,
      ...(from > 0 ? [`- ${from} more below`] : []),
      ...st.line
        .slice(from, to)
        .map(
          (m, i) =>
            `${m.current ? "-> this PR" : "-"} ${m.id} (${m.draft ? "draft" : m.state}): ${m.title}${from + i < at ? goal(m.id) : ""}`,
        ),
      ...(to < st.line.length ? [`- ${st.line.length - to} more above`] : []),
    ];
  }

  // ~/.inbox/review.md, read on each review: the owner's changes to the review's instructions, and the hash kept on it.
  reviewSkill(): Effect.Effect<{ own: OwnSkill | null; hash: string }> {
    const file = path.join(this.home, "review.md");
    return Effect.try({ try: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""), catch: fsError("read", file) }).pipe(
      Effect.catch((e) =>
        Effect.as(
          Effect.sync(() => {
            this.log(`${e.message}: reviewing with the default instructions`);
          }),
          "",
        ),
      ),
      Effect.map((md) => ({ own: md.trim() ? readOwnSkill(md) : null, hash: textHash(`${REVIEW_SKILL_VERSION}\n${md}`) })),
    );
  }

  // Its head has the desk's review; where reviews are deep, an AI review from before them still wants its deep review.
  private reviewed(it: Item, snap: Snapshot): boolean {
    if (snap.reviews.get(it.id)?.head_oid !== it.head_oid) return false;
    return !this.deeply() || !!this.stackOf(it.id, snap) || this.store.kvAt("deep:", it.id)?.review?.head_oid === it.head_oid;
  }

  // A reviewable PR with no AI review of its head yet, nor a job for it: one that failed retries on its own, or waits for you.
  wantsAi(e: Entry, snap: Snapshot): boolean {
    const it = e.item;
    if (!this.reviewable(e) || this.generating.has(it.id)) return false;
    if (this.reviewed(it, snap)) return false;
    const j = this.jobs.get("ai_review", it.id);
    if (j && j.head === it.head_oid && j.state !== "done") return false;
    return this.stackReady(it.id, snap);
  }

  // Pushed to within AGAIN_MS of its last AI review, the pump leaves it until then: a run of pushes is one more review, not
  // one each. Never a PR you're on: yours, one you reviewed or commented on, or one pinned (inbox_add pins what it adds).
  private waitsAgain(e: Entry, snap: Snapshot): boolean {
    const ai = snap.reviews.get(e.item.id);
    const me = e.analysis.signals.me;
    if (!ai || ai.head_oid === e.item.head_oid || me.author || me.commented || e.state.pinned) return false;
    return this.now().getTime() - Date.parse(ai.at) < AGAIN_MS;
  }

  // A try to come doesn't start while AI reviews are paused: its retry_at is no sooner than the pause's end.
  private aiWaits(job: Job | null): Job | null {
    if (!job || job.state !== "queued" || !job.retry_at || !this.aiPausedNow()) return job;
    const until = new Date(this.aiPaused!.until).toISOString();
    return until > job.retry_at ? { ...job, retry_at: until } : job;
  }

  // Its AI review's job is running: "Claude is reviewing it".
  aiRunning(id: string): boolean {
    return this.jobs.get("ai_review", id)?.state === "running";
  }

  // A try on its head failed: it's on your desk without one, its error said in its review.
  aiFailedOn(it: Item): boolean {
    const j = this.jobs.get("ai_review", it.id);
    return !!j?.error && j.head === it.head_oid;
  }

  // The loop's: a review past its time is stopped and counts as a failed try; its callers get the same words.
  aiStop(id: string, err: CommandTimeout): void {
    this.aiFailed(id, err);
    this.generating.stop(id, err);
    this.changed();
  }

  // The loop's: a running job with no run in this desk (a bug, or a diff the desk stopped) is a failed try.
  aiGone(id: string): void {
    this.log(`AI review of ${id}: ${GONE}`);
    this.jobs.tried("ai_review", id, GONE);
  }

  // AI reviews nobody asked for: on unless review.auto_ai is off...
  autoAiOn(): boolean {
    return !!this.review && this.settings["review.auto_ai"];
  }

  // ...and not paused because they keep failing.
  autoAi(): boolean {
    return this.autoAiOn() && !this.aiPausedNow();
  }

  // Background AI reviews, a couple at a time: first the failed tries whose backoff is over, then Now and Today (the cards
  // held for theirs among them), then the Inbox's Urgent and Standard from the top, whatever bucket the rules gave them.
  pumpAi(): void {
    if (this.stopped || !this.loaded || !this.autoAi()) return;
    this.pumpDesigns();
    let room = this.settings["review.at_once"] - this.generating.size; // counted here: a run that fails at once frees its slot before startAi returns
    if (room <= 0) return;
    const snap = this.snapshot();
    for (const j of this.jobs.due("ai_review")) {
      if (room <= 0 || !this.autoAi()) return; // a run that failed at once may have paused them
      const e = snap.entries.get(j.key);
      if (e?.item.kind !== "pr" || e.item.state !== "open") this.jobs.drop(j.kind, j.key);
      else if (this.reviewed(e.item, snap)) this.jobs.done(j.kind, j.key);
      else if (!this.generating.has(j.key)) {
        this.startAi(j.key, false);
        room--;
      }
    }
    const top = this.top(snap, new Set());
    const want = (ids: string[]) => {
      for (const id of ids) {
        if (room <= 0 || !this.autoAi()) return; // a run that failed at once may have paused them
        const e = snap.entries.get(id);
        if (e && this.wantsAi(e, snap) && !this.waitsAgain(e, snap)) {
          this.startAi(id);
          room--;
        }
      }
    };
    // A stack's row stands for its PRs: each of them is reviewed, linked ones not on your boards too.
    const stacked = (ids: string[]) =>
      ids.flatMap((id) => {
        const p = this.stackOf(id, snap);
        return p ? [id, ...p.members.filter((m) => m !== id)] : [id];
      });
    want(stacked([...top.now, ...top.today].map((c) => c.id)));
    if (room <= 0) return;
    const inbox = Effect.runSync(Effect.option(this.queue()));
    if (Option.isSome(inbox)) want(stacked([...inbox.value.inbox.urgent, ...inbox.value.inbox.standard].map((c) => c.id)));
  }

  // ---------------------------------------------------------------- issues

  // An open issue the screen flagged says so in place of its why, until you analyze it anyway or block its author.
  flagged(it: Item): string | null {
    if (it.kind !== "issue" || it.state !== "open") return null;
    const r = this.issueReview(it.id);
    return r?.injection ? `possible prompt injection from @${r.injection.who}: no agent read it further` : null;
  }

  // An issue's pre-review for its view; opening it starts one when none is written for this version (auto AI on).
  issueView(e: Entry): Pick<ItemDetail, "issue_ai" | "issue_ai_state" | "issue_ai_error" | "blocked_author"> {
    const id = e.item.id;
    if (this.issueAiOn() && this.wantsIssue(e, true)) this.startIssue(id);
    const f = this.issueFailure(id);
    const failed = !!f && f.updated_at === e.item.updated_at;
    return {
      issue_ai: this.issueReview(id),
      issue_ai_state: this.issueRuns.has(id)
        ? "running"
        : failed
          ? "failed"
          : !this.issues || !this.settings["review.auto_ai"]
            ? "off"
            : null,
      issue_ai_error: failed ? f.error : null,
      blocked_author: this.blockedAuthors().has(e.item.author.toLowerCase()),
    };
  }

  // Authors on your blocklist, in lower case: their items are muted, and no agent reads them.
  blockedAuthors(): Set<string> {
    return new Set(strings(this.store.get("blocked_authors")) ?? []);
  }

  issueReview(id: string): IssueReview | null {
    return this.store.read(`issue_ai:${id}`, IssueReviewSchema);
  }

  // Its last failed try: on which version of the issue, why, and when.
  issueFailure(id: string): IssueFail | null {
    return this.store.kvAt("issue_fail:", id);
  }

  // ~/.inbox/issue.md, read on each run: the owner's changes to the analysis's instructions (the issue skill).
  issueSkill(): Effect.Effect<OwnIssueSkill | null> {
    const file = path.join(this.home, "issue.md");
    return Effect.try({ try: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""), catch: fsError("read", file) }).pipe(
      Effect.catch((e) =>
        Effect.as(
          Effect.sync(() => {
            this.log(`${e.message}: analyzing issues with the default instructions`);
          }),
          "",
        ),
      ),
      Effect.map((md) => (md.trim() ? readOwnIssueSkill(md) : null)),
    );
  }

  // An open issue wants a pre-review: none for this version of it, its author not blocked, nothing flagged it (a flag stands
  // until you say otherwise), no try on this version failed lately, and from the pump at most one per AGAIN_MS.
  wantsIssue(e: Entry, opened = false): boolean {
    const it = e.item;
    if (it.kind !== "issue" || it.state !== "open" || !this.issues || this.issueRuns.has(it.id)) return false;
    if (this.blockedAuthors().has(it.author.toLowerCase())) return false;
    const r = this.issueReview(it.id);
    if (r?.injection || r?.updated_at === it.updated_at) return false;
    const now = this.now().getTime();
    if (r && !opened && now - Date.parse(r.at) < AGAIN_MS) return false;
    const f = this.issueFailure(it.id);
    return !(f && f.updated_at === it.updated_at && now - Date.parse(f.at) < ISSUE_RETRY_MS);
  }

  // Its pre-review, unless one is on its way. `trust` skips the screen: you said what it flagged isn't an injection.
  startIssue(id: string, trust = false): Deferred.Deferred<IssueReview, IssueError> {
    const running = this.issueRuns.get(id);
    if (running) return running;
    const d = this.issueRuns.start(id, this.runIssue(id, trust), (ok) => {
      if (this.stopped) return;
      this.changed();
      if (ok) this.pumpIssues();
    });
    this.changed();
    return d;
  }

  runIssue(id: string, trust: boolean): Effect.Effect<IssueReview, IssueError> {
    return Effect.gen({ self: this }, function* () {
      const e = this.snapshot().entries.get(id);
      const issues = this.issues;
      if (!e || e.item.kind !== "issue" || !issues)
        return yield* new Conflict({ message: "issue pre-reviews aren't available in this desk" });
      const it = e.item;
      const work = Effect.gen({ self: this }, function* () {
        const t = yield* issues.fetch(it);
        const own = yield* this.issueSkill();
        const run = {
          me: this.me(),
          dir: this.agentDir(),
          agent: this.agent(),
          runs: this.agentRuns(),
          own,
          clone: issues.clone(it.repo),
          trusted: trust,
        };
        return yield* issues.generate(it, t, run);
      });
      return yield* work.pipe(
        Effect.tap((r) =>
          Effect.sync(() => {
            this.store.set(`issue_ai:${id}`, r);
            this.store.unset(`issue_fail:${id}`);
            if (r.injection) this.log(`issue ${id}: possible prompt injection from @${r.injection.who}; stood down`);
          }),
        ),
        Effect.tapError((err) =>
          Effect.sync(() => {
            this.store.putKvAt("issue_fail:", id, { updated_at: it.updated_at, error: err.message, at: this.now().toISOString() });
            this.log(`issue pre-review of ${id}: ${err.message}`);
          }),
        ),
      );
    });
  }

  // Issues' pre-reviews follow AI reviews' setting and their pause.
  issueAiOn(): boolean {
    return !!this.issues && this.settings["review.auto_ai"] && !this.aiPausedNow();
  }

  // Issues' pre-reviews nobody asked for, one at a time: the Inbox from the top.
  pumpIssues(): void {
    if (this.stopped || !this.loaded || !this.issueAiOn() || this.issueRuns.size > 0) return;
    const inbox = Effect.runSync(Effect.option(this.queue()));
    if (Option.isNone(inbox)) return;
    const snap = this.snapshot();
    for (const c of [...inbox.value.inbox.urgent, ...inbox.value.inbox.standard, ...inbox.value.inbox.fyi]) {
      const e = snap.entries.get(c.id);
      if (e && this.wantsIssue(e)) {
        this.startIssue(c.id);
        return;
      }
    }
  }

  // POST /api/issue/:id/analyze: its pre-review now; `trust`, after a flag you judged wrong, without the screen.
  analyzeIssue(ref: string, trust = false): Effect.Effect<{ ok: true }, RefError | BadRequest | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      const e = this.snapshot().entries.get(id)!;
      if (e.item.kind !== "issue") return yield* new BadRequest({ message: `${id} is a PR: its AI review is in its review` });
      if (!this.issues) return yield* new Conflict({ message: "issue pre-reviews aren't available in this desk" });
      if (this.blockedAuthors().has(e.item.author.toLowerCase()))
        return yield* new Conflict({ message: `@${e.item.author} is blocked: no agent reads their issues` });
      this.startIssue(id, trust);
      return { ok: true as const };
    });
  }

  // POST /api/issue/:id/block and /unblock: the author's items muted, or back as they were; local, nothing on GitHub.
  blockAuthor(ref: string, on: boolean): Effect.Effect<{ ok: true; author: string }, RefError> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      const author = this.snapshot().entries.get(id)!.item.author;
      const set = this.blockedAuthors();
      if (on) set.add(author.toLowerCase());
      else set.delete(author.toLowerCase());
      this.store.set("blocked_authors", [...set].sort());
      this.log(`${on ? "blocked" : "unblocked"} @${author} on the desk`);
      this.changed();
      return { ok: true as const, author };
    });
  }

  // POST /api/issue/:id/fix: Make PR with fix. Your agent gets our analysis (never the issue's words) as an ask it may open a
  // draft PR for; the desk itself writes nothing.
  fixIssue(ref: string): Effect.Effect<Ask, Conflict | RefError | BadRequest | Upstream> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      const it = this.snapshot().entries.get(id)!.item;
      const r = this.issueReview(id);
      if (it.kind !== "issue" || it.state !== "open") return yield* new Conflict({ message: `${id} isn't an open issue` });
      if (!r?.fixable || r.injection) return yield* new Conflict({ message: `${id}'s pre-review has no fix to make` });
      return yield* this.ask({ text: fixAskText(it, r), item_id: id, fix: true });
    });
  }

  canApprove(e: Entry): ReviewView["approve"] {
    const it = e.item;
    const me = this.me().toLowerCase();
    const no = (reason: string) => ({ ok: false, reason });
    if (e.analysis.signals.me.author) return no("it's your PR");
    if (it.state !== "open") return no(`it's ${it.state}`);
    const mine = it.reviews.findLast((r) => r.author.toLowerCase() === me);
    if (mine?.state === "approved" && mine.commit === it.head_oid) return { ...no("you approved this commit"), approved: true as const };
    if (!this.writer) return no("approving isn't available in this desk");
    return { ok: true, reason: null, ...(this.approvalKeeps(it, it.head_oid) && { keeps: true as const }) };
  }

  // A merge that's yours once you approve keeps the PR on the desk, for Hand off for merge.
  private approvalKeeps(it: Item, head: string): boolean {
    const approved: Item["reviews"][number] = {
      author: this.me(),
      author_bot: false,
      state: "approved",
      at: this.now().toISOString(),
      commit: head,
    };
    // GitHub's "required" is from before your approval, which usually is the one it waits for; its re-read corrects it if not.
    const decision = it.review_decision === "required" ? "approved" : it.review_decision;
    return mergeOwed({ ...it, reviews: [...it.reviews, approved], review_decision: decision }, this.me());
  }

  // POST /api/review/:id/approve: one of the desk's GitHub writes (with Send), on your click; `head` is the commit the view showed, so a newer push isn't approved unread.
  approve(ref: string, head: string, body?: string): Effect.Effect<{ url: string; stays: boolean }, WriteError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.pr(ref);
      const id = e.item.id;
      const can = this.canApprove(e);
      if (!can.ok) return yield* new Conflict({ message: `can't approve ${id}: ${can.reason}` });
      if (head !== e.item.head_oid) return yield* new Stale({ message: `can't approve ${id}: it has new commits since you opened it` });
      // Kept for Hand off: it counts from your press, so Hand off for merge works while GitHub takes the write.
      const stays = this.approvalKeeps(e.item, head);
      if (stays) {
        this.approvedHere.set(id, head);
        this.changed();
      }
      const undo = Effect.sync(() => {
        if (this.approvedHere.get(id) !== head) return;
        this.approvedHere.delete(id);
        this.changed();
      });
      return yield* this.write({
        id,
        none: `can't approve ${id}: approving isn't available in this desk`,
        locks: this.approving,
        busy: `already approving ${id}`,
        send: (w) => w.approve(e.item.node_id, head, body),
        refused: "GitHub didn't take the approval: ",
        kind: "approve",
        said: ({ url }) => `approved ${id} on GitHub${url ? ` (${url})` : ""}`,
        after: ({ url }) =>
          Effect.gen({ self: this }, function* () {
            // Done still puts away one it keeps.
            if (!stays) yield* this.doneAfterWrite(id);
            this.refreshAfter(id);
            return { url, stays };
          }),
      }).pipe(Effect.tapError(() => undo));
    });
  }

  // A write's first step: a stopped desk reads nothing for one (its store may be closed), and the request ends as interrupted.
  private notStopped(): Effect.Effect<void> {
    return Effect.suspend((): Effect.Effect<void> => (this.stopped ? Effect.interrupt : Effect.void));
  }

  // Busy at once on a held lock, interrupted on a stopped desk; the write and its bookkeeping are uninterruptible, the lock goes whatever GitHub said.
  private locked<A, E>(locks: Set<string>, key: string, busy: string, write: Effect.Effect<A, E>): Effect.Effect<A, E | Busy> {
    return Effect.uninterruptible(
      Effect.suspend((): Effect.Effect<A, E | Busy> => {
        if (this.stopped) return Effect.interrupt;
        if (locks.has(key)) return Effect.fail(new Busy({ message: busy }));
        locks.add(key);
        return Effect.ensuring(
          write,
          Effect.sync(() => {
            locks.delete(key);
            if (this.stopped) this.closeIfIdle();
          }),
        );
      }),
    );
  }

  // One of the desk's GitHub writes, once its own checks pass: the writer (`none` when this desk has none), one at a time
  // per `key` (`busy` otherwise), GitHub's refusal in Upstream after `refused`, and the write logged as `kind` and `said`.
  // `after` is the write's own bookkeeping; `always` (a re-read) follows whatever GitHub said.
  private write<A, B, E>(o: {
    id: string;
    none: string;
    locks: Set<string>;
    key?: string;
    busy: string;
    send: (w: GitHubWriter) => Effect.Effect<A, GitHubWriteError>;
    refused: string;
    kind: string;
    said: (a: A) => string;
    after: (a: A, w: GitHubWriter) => Effect.Effect<B, E>;
    always?: Effect.Effect<void>;
  }): Effect.Effect<B, E | Conflict | Busy | Upstream> {
    return Effect.suspend((): Effect.Effect<B, E | Conflict | Busy | Upstream> => {
      const w = this.writer;
      if (!w) return Effect.fail(new Conflict({ message: o.none }));
      const write = Effect.gen({ self: this }, function* () {
        const a = yield* o.send(w).pipe(Effect.mapError(upstream(o.refused)));
        this.store.logWrite(o.id, o.kind, this.now().toISOString());
        this.log(o.said(a));
        return yield* o.after(a, w);
      });
      return this.locked(o.locks, o.key ?? o.id, o.busy, o.always ? Effect.ensuring(write, o.always) : write);
    });
  }

  // The PR first (the search index lags), then the full pass, in one runner fiber so the desk stopping interrupts both.
  private refreshAfter(id: string): void {
    this.runner.fork("refresh", this.gh.refresh(id).pipe(Effect.andThen(this.sync())), id);
  }

  // The More menu's GitHub writes this item allows now. A PR in Merging is the coordinator's: Back to desk brings it back first.
  actions(e: Entry): GitHubAction[] {
    const it = e.item;
    const me = e.analysis.signals.me;
    if (!this.writer || e.inflight || this.wrote.get(it.id) === it.updated_at) return [];
    if (it.kind === "issue") return it.state === "open" && (me.author || me.assignee) ? ["close"] : [];
    // Anyone's reviewed PR, as GitHub's merge button: GitHub says no to red CI it requires. Stacked, it would merge into the PR
    // below, which Merging says it waits on.
    const merge =
      it.state === "open" &&
      !it.draft &&
      mergeReviewed(it, this.me()) &&
      it.mergeable !== "conflict" &&
      !e.analysis.signals.pr.stacked &&
      !!it.merge_method &&
      it.can_merge !== false &&
      !!it.head_oid
        ? (["merge"] as const)
        : [];
    // Asked of you by name, you can take yourself off it; a team's ask is the team's.
    if (!me.author)
      return it.state === "open" ? ["request_changes", ...(me.requested_direct ? (["unrequest"] as const) : []), ...merge] : [];
    if (it.state === "closed") return ["reopen"];
    if (it.state !== "open") return [];
    return [
      "close",
      ...(it.draft ? (["ready"] as const) : (["draft"] as const)),
      ...(!it.draft && rerequestable(it).length ? (["rerequest"] as const) : []),
      ...merge,
    ];
  }

  // POST /api/github: a More menu write, on your click in the desk's window. A change request needs `head`
  // (the commit its review showed), as approve does; a merge given one must match it, and is pinned to the desk's head either way.
  githubAct(ref: string, action: GitHubAction, opts: { head?: string; body?: string } = {}): Effect.Effect<{ url: string }, WriteError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const found = yield* this.resolve(ref);
      const e = this.snapshot().entries.get(found)!;
      const it = e.item;
      const id = it.id;
      const [verb, done] = GITHUB_VERB[action].map((x) => x.replace("%", id));
      if (!this.actions(e).includes(action)) return yield* new Conflict({ message: `can't ${verb} now` });
      if (action === "request_changes" && opts.head === undefined) return yield* new BadRequest({ message: "need head_oid" });
      const pinned = action === "merge" || action === "request_changes";
      if (pinned && opts.head !== undefined && opts.head !== it.head_oid)
        return yield* new Stale({ message: `can't ${verb}: it has new commits since you opened it` });
      const body = opts.body?.trim() ?? "";
      if (action === "request_changes" && !body) return yield* new BadRequest({ message: "say what needs to change" });
      if (body.length > MAX_REPLY) return yield* new BadRequest({ message: `keep it under ${MAX_REPLY} characters` });
      const send = (w: GitHubWriter): Effect.Effect<{ url: string }, GitHubWriteError> => {
        const none = { url: "" };
        if (action === "close") return Effect.as(it.kind === "issue" ? w.closeIssue(it.node_id) : w.close(it.node_id), none);
        if (action === "draft") return Effect.as(w.draft(it.node_id), none);
        if (action === "ready") return Effect.as(w.ready(it.node_id), none);
        if (action === "merge") return Effect.as(w.merge(it.node_id, it.head_oid, it.merge_method!), none);
        if (action === "reopen") return Effect.as(w.reopen(it.node_id), none);
        if (action === "rerequest") return Effect.as(w.rerequest(it.node_id, rerequestable(it)), none);
        if (action === "unrequest") return Effect.as(w.unrequest(it.repo, it.number, this.me()), none);
        return w.requestChanges(it.node_id, it.head_oid, body);
      };
      const after = ({ url }: { url: string }) =>
        Effect.gen({ self: this }, function* () {
          // Closed, merged or changes asked for: yours is done. Reopened: it's back on the desk. A draft is still yours to finish,
          // as is one marked ready with nobody asked to review it.
          if (action === "reopen") {
            // The done its close put on it goes, and what it was before (snoozed, muted) comes back with it.
            const ev = this.store.lastActionFor(id);
            if (ev?.action === "done") yield* this.undo(ev.seq);
            else if (this.store.state(id).done_at) yield* this.act(id, "restore");
          } else if (action !== "draft" && !(action === "ready" && this.unaskedOnceReady(it))) yield* this.doneAfterWrite(id);
          this.changed();
          // Awaited, so the window and its u see it closed (actions() reads the snapshot this replaces); the runner's, so a stop cuts it.
          const refresh = this.runner.fork("refresh", this.gh.refresh(id), id);
          if (refresh) yield* Fiber.await(refresh);
          // A refresh that failed or was skipped (rate limit) leaves the old state, which would offer the same write again.
          if (action !== "request_changes") this.wrote.set(id, it.updated_at);
          return { url };
        });
      return yield* this.write({
        id,
        none: `can't ${verb} now`,
        locks: this.approving,
        busy: `already writing to ${id} on GitHub`,
        send,
        refused: `couldn't ${verb} on GitHub: `,
        kind: action,
        said: ({ url }) => `${done} on GitHub${url ? ` (${url})` : ""}`,
        after,
      });
    });
  }

  // ---------------------------------------------------------------- actions

  // You acted on it in the desk, so your part is done: it leaves the desk at once, as Done does, and comes back when someone
  // else acts. A PR in Merging stays the coordinator's.
  private doneAfterWrite(id: string): Effect.Effect<void, ActError> {
    return Effect.suspend(() => (this.snapshot().entries.get(id)?.inflight ? Effect.void : Effect.asVoid(this.act(id, "done"))));
  }

  // `agent`: not the desk's own window. Hand-offs are yours. An automation's ("automation:<id>") is logged as its own.
  act(ref: string, action: Action, until?: string, agent?: string): Effect.Effect<{ state: ItemState; undo_seq: number }, ActError> {
    if (isSessionRef(ref)) return this.sessionAct(ref, action, until, agent);
    if (isNoteRef(ref)) return this.noteAct(ref, action, until, agent);
    const place = placeOf(ref);
    if (place && "project" in place) return this.projectAct(ref, action, until, agent);
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      if (action === "undo") {
        const ev = this.store.lastActionFor(id);
        if (!ev) return yield* new NotFound({ message: `nothing to undo for ${id}` });
        return { state: (yield* this.undo(ev.seq, agent)).state, undo_seq: 0 };
      }
      // The coordinator merges what's in Merging, so only you put a PR there.
      if (agent && action === "inflight") return yield* new Forbidden({ message: "hand a PR off for merge from the desk's window" });
      const now = this.now();
      const before = this.store.state(id);
      const s = yield* this.stateAfter(this.snapshot().entries.get(id)!, before, action, until, now);
      const seq = this.writeStates(action, [{ id, before, after: s }], now, agent);
      if (action === "inflight") this.coordinator.wake(id, "handed off");
      return { state: stateOf(s), undo_seq: seq };
    });
  }

  // A project's row, by its link: done, snooze and mute take every PR it stands for off your queue, and a move puts them
  // all in that section, so the row stays there whichever of them stands for it; as one action that one undo takes back.
  // A PR's own action, as from its review, is its own, and another of its PRs stands for the project then.
  private projectAct(
    ref: string,
    action: Action,
    until: string | undefined,
    agent: string | undefined,
  ): Effect.Effect<{ state: ItemState; undo_seq: number }, ActError> {
    return Effect.gen({ self: this }, function* () {
      const did = oneOf(PROJECT_ACTIONS, action);
      if (!did)
        return yield* new BadRequest({
          message: `a project's row takes done, snooze, mute, urgent, standard and fyi; ${action} one of its PRs instead`,
        });
      const snap = this.snapshot();
      const p = yield* this.findProject(ref, snap);
      // Its open PRs on your queue, the one in the most urgent place first, as oneLinePerProject() picks the row's.
      const rank = (id: string) => ROW_RANK.findIndex((b) => b === snap.best.get(id)?.bucket);
      const ids = p.members
        .filter((id) => {
          const e = snap.entries.get(id);
          return e?.item.state === "open" && !e.inflight && !e.resolved && rank(id) >= 0;
        })
        .toSorted((a, b) => rank(a) - rank(b));
      if (!ids.length) return yield* new Conflict({ message: `none of its PRs is on your Inbox, so ${ref} has no row to take off it` });
      const now = this.now();
      const changes: { id: string; before: StateRow; after: StateRow }[] = [];
      // Every PR's change first: one a snooze can't wait on refuses the row's, and nothing is written.
      for (const id of ids) {
        const before = this.store.state(id);
        changes.push({ id, before, after: yield* this.stateAfter(snap.entries.get(id)!, before, did, until, now) });
      }
      const seq = this.writeStates(did, changes, now, agent);
      return { state: stateOf(changes[0]!.after), undo_seq: seq };
    });
  }

  // Writes what an action made of each item's state, and logs it as part of the first's, so one undo takes back all;
  // its undo seq, 0 for "seen", which isn't logged.
  private writeStates(
    action: Exclude<Action, "undo">,
    changes: { id: string; before: StateRow; after: StateRow }[],
    now: Date,
    agent?: string,
  ): number {
    const auto = agent?.startsWith("automation:") ? agent : undefined;
    let first = 0;
    for (const { id, before, after } of changes) {
      this.store.putState(after);
      if (action === "seen") continue;
      const seq = this.store.logAction(id, action, before, now.toISOString(), auto, first || undefined);
      first ||= seq;
      // An automation's sort was its opinion too, and its why for what it did: what you do with the item ends both.
      if (!auto) for (const k of [`sorted:${id}`, `acted:${id}`]) this.store.unset(k);
    }
    this.changed();
    return first;
  }

  // What an action makes of an item's state, or why the item can't take it.
  private stateAfter(
    entry: Entry,
    before: StateRow,
    action: Exclude<Action, "undo">,
    until: string | undefined,
    now: Date,
  ): Effect.Effect<StateRow, ActError> {
    return Effect.gen({ self: this }, function* () {
      const id = entry.item.id;
      const s: StateRow = { ...before };
      // The coordinator keeps working on it whatever its status, so it comes back to the desk first.
      if (entry.inflight && (action === "done" || action === "snooze" || action === "mute"))
        return yield* new Conflict({ message: `${id} is in Merging, so your agent has it; bring it back to the desk first` });
      // Resurface on activity newer than what you saw, not newer than the click: a sync may land just after it.
      const seen = entry.activityAt;
      switch (action) {
        case "done":
          s.done_at = now.toISOString();
          s.acked_at = seen;
          s.snooze_until = null;
          s.snooze_when = null;
          s.snoozed_at = null;
          break;
        case "snooze": {
          const u = until ?? "tomorrow";
          if (u === "activity") {
            s.done_at = now.toISOString();
            s.acked_at = seen;
            s.snooze_until = null;
            s.snooze_when = null;
            break;
          }
          if (isKeyOf(UNTIL, u)) {
            const can = waitable(entry.analysis.signals, entry.item, this.me());
            if (!can.includes(u))
              return yield* new Conflict({
                message: `${id} can't wait until ${UNTIL[u]}${can.length ? `; it can until ${can.map((x) => UNTIL[x]).join(", ")}` : ""}`,
              });
            s.snooze_when = u === "push" ? `push:${entry.item.head_oid}` : u;
            s.snooze_until = null;
            s.snoozed_at = now.toISOString();
            s.acked_at = seen;
            s.snooze_on_activity = false;
            s.done_at = null;
            break;
          }
          s.snooze_when = null;
          s.snooze_until = (yield* parseUntil(u, now)).toISOString();
          s.snoozed_at = now.toISOString();
          s.acked_at = seen;
          s.snooze_on_activity = true;
          s.done_at = null;
          break;
        }
        case "mute":
          s.muted = true;
          break;
        case "unmute":
          s.muted = false;
          break;
        case "pin":
          s.pinned = true;
          break;
        case "unpin":
          s.pinned = false;
          break;
        case "urgent":
        case "standard":
        case "fyi":
          if (entry.inflight) return yield* new Conflict({ message: `${id} is in Merging, not on the Inbox` });
          s.section = action;
          break;
        case "seen":
          s.seen_at = now.toISOString();
          break;
        case "restore":
          Object.assign(s, ACTIVE);
          break;
        case "inflight":
          // Handed off for merge: your own open PR, or anyone's approved one, which the coordinator only merges.
          if (entry.item.kind !== "pr" || entry.item.state !== "open")
            return yield* new Conflict({ message: `only open PRs are handed off for merge; ${id} isn't one` });
          // A repo that needs no review never gets GitHub's "approved": a collaborator's approval stands for it.
          if (!entry.analysis.signals.me.author && !this.approvedNow(entry.item))
            return yield* new Conflict({ message: `${id} isn't yours, so it's handed off for merge once it's approved` });
          if (s.inflight_at && !entry.rebasing) return yield* new Conflict({ message: `${id} is in Merging already` });
          // Ready for review is yours, so a draft in Merging would wait on you there.
          if (entry.item.draft) return yield* new Conflict({ message: `${id} is a draft: mark it ready for review first` });
          // Nobody would review it, so the coordinator would wait on nothing; a repo that needs no review merges on green CI.
          if (entry.analysis.signals.pr.unasked && !entry.analysis.signals.pr.review_optional)
            return yield* new Conflict({ message: `nobody's asked to review ${id}: add reviewers first` });
          s.inflight_at = now.toISOString();
          // Merging has it now, so it isn't done, snoozed or muted in the queue any more (undo brings that back).
          Object.assign(s, ACTIVE);
          this.store.unset(`sitter:${id}`); // a fresh start: no hand-back or note from last time
          break;
        case "takeback":
          if (!s.inflight_at) return yield* new Conflict({ message: `${id} isn't in Merging` });
          s.inflight_at = null;
          this.store.set(`sitter:${id}`, { ...this.merging(id), back: now.toISOString() }); // yours now: not sent to rebase
          break;
        default: {
          const unknown: never = action;
          return yield* new BadRequest({ message: `unknown action "${String(unknown)}"` });
        }
      }
      // Where you moved it holds while it's on your Inbox; off it, it comes back where the desk puts it.
      if (action === "done" || action === "snooze" || action === "mute") {
        s.section = null;
        s.place = null;
      }
      // A move by its words ("Move to FYI") goes where the desk puts it in that section.
      if (action === "urgent" || action === "standard" || action === "fyi") s.place = null;
      // An automation's pin was its opinion; once you deal with the item it's yours, and undo brings the pin back.
      if (["done", "snooze", "mute", "inflight"].includes(action) && s.pinned && this.store.lastPin(id)?.agent?.startsWith("automation:"))
        s.pinned = false;
      return s;
    });
  }

  // POST /api/place, and inbox_act's moves with after or before: a row (an item, "note:<id>" or "ask:<id>") put in a section
  // between the rows of its kind you dropped it by (docs/api.md → Your order). Neither named: a plain move.
  place(
    ref: string,
    section: InboxSection,
    at: { after?: string; before?: string },
    agent?: string,
  ): Effect.Effect<{ undo_seq: number }, ActError> {
    return Effect.gen({ self: this }, function* () {
      const now = this.now().toISOString();
      if (isNoteRef(ref)) return yield* this.placeNote(noteIdOf(ref), section, at, now);
      if (isAskRef(ref)) return yield* this.placeAsk(askIdOf(ref), section, at, now);
      if (isSessionRef(ref)) return yield* new Conflict({ message: "a session stays where the desk puts it; done or snooze it instead" });
      const id = yield* this.resolve(ref);
      const after = at.after === undefined ? undefined : yield* this.resolve(at.after);
      const before = at.before === undefined ? undefined : yield* this.resolve(at.before);
      const view = yield* this.queue();
      const snap = this.snapshot();
      const entry = snap.entries.get(id)!;
      if (entry.inflight) return yield* new Conflict({ message: `${id} is in Merging, not on the Inbox` });
      const from = INBOX_SECTIONS.find((x) => view.inbox[x].some((c) => c.id === id));
      if (!from) return yield* new Conflict({ message: `${id} isn't on the Inbox` });
      const r = rankAt(view.inbox[section], cardOrder(snap, section), id, after, before);
      if (r === null) return yield* new BadRequest({ message: `${after ?? before} isn't in ${SECTION_WORD[section]} on the Inbox` });
      const was = this.store.state(id);
      const changes = [
        {
          id,
          before: was,
          after: {
            ...was,
            section: from === section ? was.section : section,
            place: r ? { section, ...r, at: now, seen: entry.activityAt } : null,
          },
        },
      ];
      // A project's row: the PRs it stands for go to that section too, so it stays there whichever of them stands for it.
      if (from !== section)
        for (const m of view.inbox[from].find((c) => c.id === id)?.project?.folded ?? []) {
          const had = this.store.state(m);
          changes.push({ id: m, before: had, after: { ...had, section, place: null } });
        }
      return { undo_seq: this.writeStates(section, changes, new Date(now), agent) };
    });
  }

  // A note dragged: among the notes of the section it lands in. A due one moved out of Urgent drops its reminder, as a move does.
  private placeNote(
    id: string,
    section: InboxSection,
    at: { after?: string; before?: string },
    now: string,
  ): Effect.Effect<{ undo_seq: number }, NotFound | BadRequest | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const all = this.notes();
      const n = all.find((x) => x.id === id);
      if (!n) return yield* new NotFound({ message: `no note "${id}"` });
      if (n.remind_at && n.remind_at > now) return yield* new Conflict({ message: "that note waits for its reminder in the Archive" });
      const v = placeNotes(all, now);
      const due = !!n.remind_at && section === "urgent";
      const list = due ? v.due : { urgent: v.urgent, standard: v.open, fyi: v.fyi }[section];
      const r = rankAt(list, noteOrder(section, due), id, bare(at.after, NOTE_PREFIX), bare(at.before, NOTE_PREFIX));
      if (r === null) return yield* new BadRequest({ message: `that isn't a note in ${SECTION_WORD[section]}` });
      const { place: _, ...rest } = n;
      const next: Note = {
        ...rest,
        ...(!due && { remind_at: null, reminded_at: null }),
        section,
        ...(r && { place: { section, ...r, at: now } }),
      };
      this.store.set(
        "notes",
        all.map((x) => (x.id === id ? next : x)),
      );
      this.changed();
      return { undo_seq: 0 };
    });
  }

  // A note's triage from an agent or the CLI: done, a reminder, a move. Undo puts back the note as it was (kv `note-undo:<seq>`).
  noteAct(
    ref: NoteRef,
    action: Action,
    until?: string,
    agent?: string,
  ): Effect.Effect<{ state: ItemState; undo_seq: number }, NotFound | Conflict | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      // A done note is gone, so undo comes before looking it up.
      if (action === "undo") {
        const ev = this.store.lastActionFor(ref);
        if (!ev) return yield* new NotFound({ message: `nothing to undo for ${ref}` });
        return { state: (yield* this.undo(ev.seq, agent)).state, undo_seq: 0 };
      }
      const id = noteIdOf(ref);
      const all = this.notes();
      const n = all.find((x) => x.id === id);
      if (!n) return yield* new NotFound({ message: `no note "${id}"` });
      const state = stateOf(emptyState(ref));
      const now = this.now();
      const at = now.toISOString();
      const kept = { note: n, after: this.store.read(`after:${ref}`, arrayOf(Schema.String)) ?? [] };
      switch (action) {
        case "done":
          yield* this.doneNote(id);
          break;
        case "snooze": {
          const u = until ?? "tomorrow";
          if (u === "activity" || Object.hasOwn(UNTIL, u))
            return yield* new BadRequest({ message: "a note snoozes until a time: its reminder" });
          const remind_at = (yield* parseUntil(u, now)).toISOString();
          this.store.set(
            "notes",
            all.map((x) => (x.id === id ? Object.assign(dropPlace(x), { remind_at, reminded_at: null }) : x)),
          );
          this.changed();
          state.snooze_until = remind_at;
          break;
        }
        case "urgent":
        case "standard":
        case "fyi":
          yield* this.placeNote(id, action, {}, at);
          state.section = action;
          break;
        case "mute":
        case "unmute":
        case "pin":
        case "unpin":
        case "restore":
        case "seen":
        case "inflight":
        case "takeback":
          return yield* new BadRequest({ message: `a note takes done, snooze, urgent, standard and fyi; not ${action}` });
        default: {
          const unknown: never = action;
          return yield* new BadRequest({ message: `unknown action "${String(unknown)}"` });
        }
      }
      const auto = agent?.startsWith("automation:") ? agent : undefined;
      const undo_seq = this.store.logAction(ref, action, emptyState(ref), at, auto);
      this.store.set(`note-undo:${undo_seq}`, kept);
      return { state, undo_seq };
    });
  }

  // A question dragged among the questions: they lead Urgent until you answer them.
  private placeAsk(
    id: string,
    section: InboxSection,
    at: { after?: string; before?: string },
    now: string,
  ): Effect.Effect<{ undo_seq: number }, NotFound | BadRequest | Conflict> {
    return Effect.gen({ self: this }, function* () {
      if (section !== "urgent") return yield* new Conflict({ message: "a question stays in Urgent until you answer it" });
      const all = this.inquiries();
      if (!all.some((q) => q.id === id && !q.answer)) return yield* new NotFound({ message: `no open question "${id}"` });
      const open = arrange(
        all.filter((q) => !q.answer),
        askOrder,
      );
      const r = rankAt(open, askOrder, id, bare(at.after, ASK_PREFIX), bare(at.before, ASK_PREFIX));
      if (r === null) return yield* new BadRequest({ message: "that isn't a question waiting in Urgent" });
      this.store.set(
        "inquiries",
        all.map((q) => {
          if (q.id !== id) return q;
          if (r) return Object.assign(q, { place: { section, ...r, at: now } });
          delete q.place;
          return q;
        }),
      );
      this.changed();
      return { undo_seq: 0 };
    });
  }

  // A session's triage: done until it moves on, snoozed until a time, muted. It isn't an item: nothing else applies.
  sessionAct(
    ref: string,
    action: Action,
    until?: string,
    agent?: string,
  ): Effect.Effect<{ state: ItemState; undo_seq: number }, NotFound | Conflict | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const c = yield* this.sessions.get(ref);
      if (action === "undo") {
        const ev = this.store.lastActionFor(c.id);
        if (!ev) return yield* new NotFound({ message: `nothing to undo for ${c.name}` });
        return { state: (yield* this.undo(ev.seq, agent)).state, undo_seq: 0 };
      }
      const now = this.now();
      const before = this.store.state(c.id);
      const s: StateRow = { ...before };
      switch (action) {
        case "done":
          Object.assign(s, ACTIVE, { done_at: now.toISOString(), muted: s.muted });
          break;
        case "snooze": {
          const u = until ?? "tomorrow";
          if (u === "activity" || Object.hasOwn(UNTIL, u))
            return yield* new Conflict({ message: `a session snoozes until a time; done brings it back when it moves on` });
          Object.assign(s, ACTIVE, {
            snooze_until: (yield* parseUntil(u, now)).toISOString(),
            snoozed_at: now.toISOString(),
            muted: s.muted,
          });
          break;
        }
        case "mute":
          s.muted = true;
          break;
        case "unmute":
          s.muted = false;
          break;
        case "restore":
          Object.assign(s, ACTIVE);
          break;
        case "seen":
          return { state: stateOf(s), undo_seq: 0 };
        case "pin":
        case "unpin":
        case "inflight":
        case "takeback":
        case "urgent":
        case "standard":
        case "fyi":
          return yield* new Conflict({ message: `a session takes done, snooze, mute, unmute and restore; not ${action}` });
        default: {
          const unknown: never = action;
          return yield* new BadRequest({ message: `unknown action "${String(unknown)}"` });
        }
      }
      this.store.putState(s);
      const auto = agent?.startsWith("automation:") ? agent : undefined;
      const seq = this.store.logAction(c.id, action, before, now.toISOString(), auto);
      this.changed();
      return { state: stateOf(s), undo_seq: seq };
    });
  }

  // GET /api/sessions/:id (inbox_item for a session).
  session(ref: string): Effect.Effect<SessionCard, NotFound> {
    return this.sessions.get(ref);
  }

  // Kick and Resume, from the desk's window only: the coordinator's safe stop-then-resume, refused while it runs or waits
  // on a rate limit.
  kickSession(ref: string): Effect.Effect<{ args: string[]; note: string | null }, NotFound | Conflict | CommandError> {
    return this.sessions.kick(ref);
  }

  // GET /api/sessions/:id/view: a session's page, while it needs you and a while after.
  sessionView(ref: string): Effect.Effect<SessionView, NotFound> {
    return this.sessions.view(ref);
  }

  // Your message, from the desk's window or your paired phone: the session's next turn, in the process the desk runs it in.
  // `answer`: it allows or denies the call it waits on, the one `call` names.
  sendSession(
    ref: string,
    text: string,
    answer?: { allow: boolean; call?: string },
  ): Effect.Effect<{ started: boolean }, NotFound | Conflict | BadRequest | CommandError | UnsafeArgument> {
    return this.sessions.send(ref, text, answer);
  }

  // Your answer to what a session the desk runs asks: a permission, a question's pick, a plan.
  answerSession(
    ref: string,
    ask: string,
    a: { allow: boolean; answers?: Record<string, string>; message?: string },
  ): Effect.Effect<void, NotFound | Conflict> {
    return this.sessions.answer(ref, ask, a);
  }

  sessionImage(ref: string, src: string): Effect.Effect<{ type: string; data: Buffer }, NotFound> {
    return this.sessions.image(ref, src);
  }

  // Open: the desktop app's or Codex's own link, or the app's claude://resume for one no process runs; the desk's computer opens it.
  openSession(ref: string): Effect.Effect<{ url: string }, NotFound | Conflict | CommandError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.sessions.release(ref); // one writer: the desk lets go before the app takes it
      const v = yield* this.sessions.view(ref);
      if (!v.open) return yield* new Conflict({ message: `${v.name} has no link to open` });
      yield* this.opener(v.open.url);
      return { url: v.open.url };
    });
  }

  // `agent`: not the desk's own window. Hand-offs are yours.
  undo(seq?: number, agent?: string): Effect.Effect<{ id: string; state: ItemState; action: string }, NotFound | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const last = this.store.lastAction(seq);
      if (!last) return yield* new NotFound({ message: "nothing to undo" });
      // One of a project's PRs: its row's action, which takes them all.
      const ev = (last.part_of === null ? null : this.store.lastAction(last.part_of)) ?? last;
      if (agent && (ev.action === "inflight" || ev.action === "takeback"))
        return yield* new Conflict({
          message: `undo ${ev.action === "inflight" ? "a hand-off for merge" : "bringing a PR back to the desk"} in the desk's window`,
        });
      const evs = [ev, ...this.store.partsOf(ev.seq)];
      const later = evs.find((x) => this.store.hasLaterAction(x.item_id, x.seq));
      if (later) return yield* new Conflict({ message: `undo the later action on ${later.item_id} first` });
      if (isNoteRef(ev.item_id)) {
        const kept = this.store.read(`note-undo:${ev.seq}`, NoteUndoSchema);
        if (!kept) return yield* new NotFound({ message: `nothing kept to undo for ${ev.item_id}` });
        const others = this.notes().filter((n) => n.id !== kept.note.id);
        this.store.set("notes", [...others, kept.note]);
        if (kept.after.length) this.store.set(`after:${ev.item_id}`, kept.after);
        this.store.unset(`note-undo:${ev.seq}`);
        this.store.markUndone(ev.seq);
        this.changed();
        return { id: ev.item_id, state: stateOf(emptyState(ev.item_id)), action: ev.action };
      }
      const restored: StateRow[] = [];
      for (const x of evs) {
        const s = { ...x.before, inflight_at: x.before.inflight_at ?? null, seen_at: this.store.state(x.item_id).seen_at };
        this.store.putState(s);
        this.store.markUndone(x.seq);
        restored.push(s);
      }
      this.changed();
      return { id: ev.item_id, state: stateOf(restored[0]!), action: ev.action };
    });
  }

  // `why` and `from`: an agent's hand-off, what needs you and which task sends it; the item's why while this pin stays.
  // `after`: what it waits on (setAfter), checked before it's added, so adding steps in order builds a chain.
  add(
    ref: string,
    why?: string,
    from?: string,
    after?: readonly string[],
  ): Effect.Effect<{ item: ItemDetail; undo_seq: number }, RefError | BadRequest | Upstream> {
    return Effect.gen({ self: this }, function* () {
      const note = why === undefined ? null : yield* this.line(why, "why");
      const who = note === null || !from?.trim() ? "" : yield* this.line(from, "from", MAX_FROM);
      for (const r of after ?? []) yield* this.node(r);
      const id = yield* this.hold(ref);
      if (after?.length) yield* this.setAfter(id, after);
      // A pin alone leaves a done, snoozed or muted item hidden; one undo seq takes back both.
      const before = this.store.state(id);
      this.store.putState({ ...before, ...ACTIVE, pinned: true });
      // The coordinator's inbox_add is its opinion, which Claude weighs: no floor, as the old desk-run coordinator's pins.
      const undo_seq = this.store.logAction(id, "pin", before, this.now().toISOString(), isCoordinator(who) ? "coordinator" : undefined);
      if (note !== null)
        this.store.set(`added:${id}`, { ...this.store.read(`added:${id}`, AddedSchema), [undo_seq]: { why: note, from: who } });
      this.changed();
      this.warmAdded(id);
      return { item: yield* this.item(id), undo_seq };
    });
  }

  // An automation's find: on your desk as inbox_add puts it, with its why. One that's on your queue already stays as it is;
  // one you dealt with (done, snoozed, muted, handed off for merge), or that nobody needs now, stays that way too.
  // A rule or a question has no agent that's told what its last run added, so the desk remembers (`once`, per automation:
  // the item's sortKey, less the pin): it adds an item once for what it is, also one you'd marked done, which nothing else
  // would bring back; after that the item stays where you put it (Done, Unpin) until it changes.
  push(ref: string, why: string, a: Automation): Effect.Effect<AutomationItem, RefError | BadRequest | Upstream> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.hold(ref);
      const note = yield* this.line(why, "why");
      const once = { ...this.store.kvAt("pushed:", id)?.once };
      const snap = this.snapshot();
      const e = snap.entries.get(id)!;
      const queued = ["now", "today"].includes(snap.best.get(id)?.bucket ?? "");
      const key = a.decide ? sortKeyOf(e) : null;
      const done = key !== null && e.status === "done";
      let outcome: AutomationItem["outcome"] = "kept";
      if (e.resolved) outcome = "resolved";
      else if ((e.status !== "active" && !done) || e.inflight) outcome = "left";
      else if (done || (!e.state.pinned && !queued)) {
        if (key !== null && once[a.id] === key) outcome = "left";
        else {
          if (key !== null) once[a.id] = key;
          this.store.putState({ ...e.state, ...(done && ACTIVE), pinned: true });
          this.store.logAction(id, "pin", e.state, this.now().toISOString(), `automation:${a.id}`);
          outcome = "added";
          this.warmAdded(id);
        }
      }
      const said = { automation: a.id, name: a.name, why: note, at: this.now().toISOString() };
      this.store.putKvAt("pushed:", id, { ...said, ...(Object.keys(once).length > 0 && { once }) });
      this.changed(); // the pump reads the snapshot: it must have the pin
      return { item_id: id, why: note, outcome };
    });
  }

  // An automation's sort: kept like Claude's answer for the item (compute()), so it holds until the item changes or you act
  // on it, and a hard rule's floor, a final rule and your pin bind it as they bind Claude: held says which did. Only what
  // the desk holds: a sort fetches nothing.
  sort(
    ref: string,
    bucket: "today" | "later" | "fyi" | "hide",
    why: string,
    a: Automation,
  ): Effect.Effect<AutomationItem, RefError | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      const note = yield* this.line(why, "why");
      const said = { item_id: id, why: note, do: bucket };
      const snap = this.snapshot();
      const e = snap.entries.get(id)!;
      if (e.resolved) return { ...said, outcome: "resolved" as const };
      if (e.status !== "active" || e.inflight) return { ...said, outcome: "left" as const };
      if (!snap.best.has(id)) return { ...said, outcome: "failed" as const, error: "no board lists it, so there's nowhere to sort it" };
      if (e.analysis.signals.me.requested_direct) return { ...said, outcome: "held" as const, error: ASKED_BY_NAME };
      const key = sortKeyOf(e, snap.pins.get(id));
      // Its own sort of the item as it is still stands: nothing to do, and its first why stays.
      const was = this.store.read(`sorted:${id}`, SortedSchema);
      if (was?.automation === a.id && was.bucket === bucket && was.key === key) return { ...said, why: was.why, outcome: "kept" as const };
      const sorted: Sorted = { automation: a.id, name: a.name, bucket, why: note, key, at: this.now().toISOString() };
      this.store.set(`sorted:${id}`, sorted);
      this.changed();
      const now = this.snapshot();
      const p = now.best.get(id);
      if (p?.judge?.by === a.name && p.rule_bucket === bucket) return { ...said, outcome: "did" as const };
      const pin = this.store.lastPin(id)?.agent?.startsWith("automation:") ? "an automation's pin" : "your pin";
      const holds = !a.on
        ? "it's off, so what it sorts doesn't hold: turn it on in Settings → Automations"
        : (this.raised(now, id) ??
          (p?.floor ? `${p.hard ? "a hard rule" : pin} keeps it in ${AT[p.floor]} or above` : "a final rule places it"));
      return { ...said, outcome: "held" as const, error: holds };
    });
  }

  // An automation's snooze, done or mute: the desk's own act(), in the action log as the automation's, so Undo takes it back;
  // the item says why while it stands. One you'd dealt with stays as you left it, and so does one nobody needs now; one
  // the desk raised for you, your pin or a hard rule holds is held.
  clear(
    ref: string,
    action: "snooze" | "done" | "mute",
    why: string,
    until: string | undefined,
    a: Automation,
  ): Effect.Effect<AutomationItem, ActError> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      const note = yield* this.line(why, "why");
      const said = { item_id: id, why: note, do: action, ...(action === "snooze" && { until: until ?? "tomorrow" }) };
      const snap = this.snapshot();
      const e = snap.entries.get(id)!;
      if (e.resolved) return { ...said, outcome: "resolved" as const };
      if (e.status !== "active" || e.inflight) return { ...said, outcome: "left" as const };
      // What holds it for you, as a sort is held: what the desk raised, your own pin, a hard rule.
      const p = snap.best.get(id);
      const pinned = snap.pins.get(id) === "them" && !this.store.lastPin(id)?.agent?.startsWith("automation:");
      const held =
        this.raised(snap, id) ??
        (e.analysis.signals.me.requested_direct
          ? ASKED_BY_NAME
          : pinned
            ? "your pin keeps it on your desk"
            : p?.hard
              ? `a hard rule keeps it in ${AT[p.bucket]}`
              : null);
      if (held) return { ...said, outcome: "held" as const, error: held };
      const { undo_seq } = yield* this.act(id, action, until, `automation:${a.id}`);
      const acted: Acted = { name: a.name, why: note, seq: undo_seq };
      this.store.set(`acted:${id}`, acted);
      this.changed();
      return { ...said, outcome: "did" as const };
    });
  }

  // What the desk put on top of your desk for you, which no automation moves: a hand-back, your ready PR nobody's asked to review.
  raised(snap: Snapshot, id: string): string | null {
    const need = snap.needs.get(id);
    if (need === undefined) return null;
    if (need === UNASKED) return "it's your ready PR nobody's asked to review";
    const it = snap.entries.get(id)?.item;
    return it && need === owedWhy(it.author) ? "it's yours to merge, and nobody else will" : "your agent handed it back to you";
  }

  // A PR's pre-review starts as opening it would, not generate(): an agent may add many at once, and the pump keeps to review.at_once.
  warmAdded(id: string): void {
    if (this.snapshot().entries.get(id)!.item.kind === "pr") {
      this.runner.fork("diff", Effect.ignore(this.prText(id)), id); // ahead of time: opening it says what failed
      this.runner.fork("conversations", this.convos.warm([id]), id);
    }
    this.pumpAi();
    this.judge.pump();
  }

  // The item's id, fetched read only if the desk doesn't hold it; an ambiguous ref and what its source fails with are passed on.
  hold(text: string): Effect.Effect<string, RefError | BadRequest | Upstream> {
    return Effect.gen({ self: this }, function* () {
      yield* this.requireConfig();
      const link = linkRef(text);
      if (link && "refused" in link) return yield* new BadRequest({ message: link.refused });
      const ref = link?.id ?? text;
      const refs = this.connectors.flatMap((c) => {
        const r = c.refOf(ref, []);
        return r ? [{ id: r.id, from: c }] : [];
      });
      if (!refs.length)
        return yield* new BadRequest({ message: `can't read "${ref}"; use owner/repo#123, a GitHub URL or an inbox:// link` });
      const exact = refs.find((r) => r.id !== undefined);
      // What it names exactly, or the ref trimmed, is what an ambiguous ref's words quote.
      const held = yield* Effect.catchTag(this.resolve(exact?.id ?? ref.trim()), "NotFound", () => Effect.succeed(null));
      if (held !== null) return held;
      if (exact?.id === undefined)
        return yield* new BadRequest({ message: `"${ref}" isn't on the desk; give owner/repo#123 or its URL so the desk can fetch it` });
      const got = yield* exact.from.fetchOne(exact.id);
      this.changed();
      return got;
    });
  }

  // ---------------------------------------------------------------- merging (in flight)

  // GET /api/inflight: your PRs in Merging, open ones first (latest activity on top), then any that merged or closed in the last 3 days.
  inflight(): Effect.Effect<InflightView, Unavailable> {
    return Effect.map(this.requireConfig(), () => {
      const snap = this.snapshot();
      const me = this.me().toLowerCase();
      const cutoff = new Date(this.now().getTime() - LANDED).toISOString();
      const rows: InflightRow[] = [];
      for (const e of snap.entries.values()) {
        const it = e.item;
        if (!e.state.inflight_at || it.kind !== "pr") continue;
        if (it.state !== "open" && (it.closed_at ?? it.updated_at) < cutoff) continue;
        const m = this.merging(it.id);
        const row = this.mergingFacts(e, me);
        rows.push({ card: this.card(e, this.shownAt(e, snap), snap), ...row, waits_on: waitsOn(row), note: m.note ?? null });
      }
      rows.sort(
        (a, b) =>
          Number(a.state !== "open") - Number(b.state !== "open") ||
          (a.state === "open"
            ? (b.card.updated_at ?? "").localeCompare(a.card.updated_at ?? "")
            : (b.card.resolved_at ?? "").localeCompare(a.card.resolved_at ?? "")),
      );
      const lane = grouped(rows, (r) => r.card.id, snap.stacks);
      return {
        rows: lane,
        stacks: this.stacksOf(
          lane.map((r) => r.card),
          snap,
        ),
        coordinator: this.coordinator.view(),
        work: this.work(snap),
      };
    });
  }

  // Claude's work, in Merging: what's running, then queued, then failed, as the ledger has it; what's done isn't listed.
  work(snap: Snapshot): Work[] {
    const asks = new Map(this.asks().map((a) => [a.id, a.text.replaceAll(/\s+/g, " ")]));
    const questions = new Map(this.inquiries().map((q) => [q.id, q]));
    const rank = { running: 0, queued: 1, failed: 2, done: 3 };
    return this.jobs
      .list()
      .filter((j) => j.state !== "done")
      .map((j) => (j.kind === "ai_review" && this.autoAiOn() ? this.aiWaits(j)! : j))
      .map((j): Work => {
        const q = j.kind === "answer" ? questions.get(j.key) : undefined;
        if (q) return Object.assign({ title: q.question, from: q.from }, j);
        return Object.assign({ title: (j.kind === "ask" ? asks.get(j.key) : snap.entries.get(j.key)?.item.title) ?? j.key }, j);
      })
      .sort((a, b) => rank[a.state] - rank[b.state]);
  }

  // POST /api/coordinator/wake: Wake it (or Start it now) in Merging has it look now (and starts it, if it isn't running).
  // w, or Wake it under an ask it stopped without answering: that ask goes to it again, your words as you wrote them.
  // What cmd.exe can't pass is a BadRequest, as in ask; one that didn't start says so, with what stopped its run (reported
  // there) as the cause.
  wakeCoordinator(askId?: string, seat?: string): Effect.Effect<void, Conflict | BadRequest | Upstream | Unavailable> {
    return Effect.gen({ self: this }, function* () {
      if (!this.settings["agent.coordinator"]) return yield* new Conflict({ message: "your agent is off: Settings → Agent" });
      const a = askId ? this.asks().find((x) => x.id === askId && !x.answer) : undefined;
      if (a) {
        if (a.item_id) yield* this.requireConfig(); // askAbout reads the snapshot
        const to = this.agentFor(a.item_id);
        const told = yield* to
          .tell(askLine(a, this.askAbout(a.item_id)))
          .pipe(Effect.mapError((e) => new BadRequest({ message: e.message })));
        this.jobs.queue("ask", a.id, a.item_id, true);
        yield* told;
        return yield* to.saved() ? Effect.void : this.didntStart(to);
      }
      const c = seat === "agent" ? this.yourAgent : ((seat ? this.itemAgents.get(seat) : undefined) ?? this.coordinator);
      yield* c.ran(c.now());
      return yield* c.saved() ? Effect.void : this.didntStart(c);
    });
  }

  // POST /api/asks/:id/now, Send now under a queued ask: what its agent is on stops, and the ask goes to it at once.
  sendNow(askId: string): Effect.Effect<void, NotFound | Conflict> {
    return Effect.suspend((): Effect.Effect<void, NotFound | Conflict> => {
      if (!this.settings["agent.coordinator"]) return Effect.fail(new Conflict({ message: "your agent is off: Settings → Agent" }));
      const a = this.asks().find((x) => x.id === askId && !x.answer);
      if (!a) return Effect.fail(new NotFound({ message: `no unanswered ask "${askId}"` }));
      this.log(`send now: ask ${a.id} stops what your agent${a.item_id ? ` for ${a.item_id}` : ""} is on`);
      this.agentFor(a.item_id).interrupt();
      return Effect.void;
    });
  }

  // The loop's: an ask your agent stopped without answering goes to it again, as Wake it sends it, its tries counted.
  resendAsk(a: Ask): void {
    this.log(`your agent didn't answer ask ${a.id}: asking it again`);
    const tell = Effect.flatten(this.agentFor(a.item_id).tell(askLine(a, this.askAbout(a.item_id)))).pipe(
      Effect.catchTag("UnsafeArgument", (e) =>
        Effect.sync(() => {
          this.jobs.fail("ask", a.id, e.message);
        }),
      ),
    );
    this.jobs.queue("ask", a.id, a.item_id);
    this.runner.fork("coordinator", tell);
  }

  // Whose asks about `item` are: your agent's with none, else that item's own, started on demand and kept as the latest used.
  agentFor(item: string | null): Coordinator {
    if (!item) return this.yourAgent;
    const had = this.itemAgents.get(item);
    this.itemAgents.delete(item);
    const c = had ?? new Coordinator(this, itemSeat(item));
    this.itemAgents.set(item, c);
    if (!had) {
      c.stopping = this.letGo.get(item) ?? null; // its last one's process must be gone first, or the resume starts a copy
      this.letGo.delete(item);
      c.batch = this.yourAgent.batch;
      c.watchEvery = this.yourAgent.watchEvery;
      if (!this.stopped) c.start();
      this.capAgents();
    }
    this.store.set("item_agents", [...this.itemAgents.keys()]);
    return c;
  }

  // The same, without starting one: an item with no live agent reads its saved state.
  agentOf(item: string | null): Coordinator {
    if (!item) return this.yourAgent;
    return this.itemAgents.get(item) ?? new Coordinator(this, itemSeat(item));
  }

  // Past the cap, the least recently used idle ones are let go; their sessions are kept, so their next ask resumes one.
  capAgents(): void {
    for (const [id, c] of this.itemAgents) {
      if (this.itemAgents.size <= this.itemCap) break;
      if (this.working(id, c) || id === [...this.itemAgents.keys()].at(-1)) continue;
      this.itemAgents.delete(id);
      this.log(`your agent for ${id} let go: ${this.itemCap} item agents at most`);
      c.release();
      if (c.stopping) this.letGo.set(id, c.stopping);
    }
    this.store.set("item_agents", [...this.itemAgents.keys()]);
  }

  // On something, or on an ask of the last half hour it hasn't answered (as its watch looks): kept, and looked at again on the next sync.
  private working(id: string, c: Coordinator): boolean {
    const since = new Date(this.now().getTime() - 30 * 60_000).toISOString();
    return c.busy || this.asks(id).some((a) => !a.answer && a.at > since);
  }

  // An item that left the desk (gone, merged or closed) takes its agent with it: its session, state and folder. Done on an
  // open one keeps it, and its push grant: its next push brings it back to the same conversation.
  private retireAgents(): void {
    if (!this.loaded) return;
    const entries = this.snapshot().entries;
    const notes = new Set(this.notes().map((n) => noteRef(n.id)));
    const gone = (id: string) => {
      if (isNoteRef(id)) return !notes.has(id);
      const e = entries.get(id);
      return !e || e.item.state !== "open";
    };
    for (const id of this.store.byPrefix("push_grant:").keys()) if (gone(id)) this.store.unset(`push_grant:${id}`);
    const saved: string[] = [];
    for (const p of [ITEM_SEAT.key, ITEM_SEAT.codex, ITEM_SEAT.opencode, ITEM_SEAT.asks])
      saved.push(...this.store.prefixed(p, Schema.Unknown).keys());
    let changed = false;
    for (const id of new Set([...this.itemAgents.keys(), ...saved])) {
      const live = this.itemAgents.get(id);
      if (!gone(id) || (live && this.working(id, live))) continue;
      this.itemAgents.delete(id);
      changed = true;
      this.log(`your agent for ${id} closed: it left the desk`);
      (live ?? new Coordinator(this, itemSeat(id))).retire();
    }
    if (changed) this.store.set("item_agents", [...this.itemAgents.keys()]);
  }

  // Settings → Agent: the item agents running now, latest used first.
  itemAgentsView(): ItemAgent[] {
    return [...this.itemAgents].toReversed().map(([item, c]) => {
      const a: ItemAgent = { item, name: c.seat.name, status: c.view().status };
      if (this.pushGrant(item)) a.pushes = true;
      return a;
    });
  }

  private didntStart(seat: Coordinator): Effect.Effect<never, Upstream> {
    const why = seat.failure ? messageOf(seat.failure) : "";
    return Effect.fail(new Upstream({ message: why ? `Your agent didn't start: ${why}` : "Your agent didn't start", cause: seat.failure }));
  }

  // Asks kept for the one session both seats used to be: they're your agent's now. Answers to its questions stay.
  private moveAsks(): void {
    const kept = this.coordinator.asks();
    const asks = kept.filter((l) => !!askOf(l));
    if (!asks.length) return;
    this.store.set(
      MERGING.asks,
      kept.filter((l) => !askOf(l)),
    );
    this.store.set(AGENT.asks, [...this.yourAgent.asks(), ...asks]);
  }

  merging(id: string): Merging {
    return this.store.read(`sitter:${id}`, MergingSchema) ?? {};
  }

  // Your own PR on your desk, ready to merge but for a conflict, goes to your coordinator to rebase until GitHub sees it mergeable;
  // it stays on your Inbox meanwhile.
  rebaseConflicts(): void {
    if (!this.loaded) return;
    const on = this.settings["agent.coordinator"];
    const snap = this.snapshot();
    const merging = this.store.prefixed("sitter:", MergingSchema);
    let moved = false;
    for (const e of snap.entries.values()) {
      const it = e.item;
      const m = merging.get(it.id);
      const bucket = snap.best.get(it.id)?.bucket;
      if (m?.rebase) {
        if (on && it.state === "open" && it.mergeable !== "clean") continue;
        if (e.state.inflight_at) this.store.putState({ ...e.state, inflight_at: null });
        this.store.unset(`sitter:${it.id}`);
        moved = true;
      } else if (
        on &&
        !m && // handed back or brought back with b: yours
        this.coordinator.saved() && // a scratch desk's would be a second one, on your real branches
        (bucket === "now" || bucket === "today") &&
        e.analysis.signals.me.author &&
        !e.analysis.signals.pr.blocked && // a blocked PR isn't ready to merge
        !it.draft &&
        (it.review_decision === "approved" || e.analysis.signals.pr.review_optional) && // a repo that needs no review never approves
        it.ci !== "red" && // GitHub runs no pull_request CI on a conflicting PR
        it.mergeable === "conflict"
      ) {
        const at = this.now().toISOString();
        this.store.putState({ ...e.state, inflight_at: at });
        this.store.set(`sitter:${it.id}`, { rebase: at });
        this.coordinator.wake(it.id, REBASE);
        this.log(`gave ${it.id} to the coordinator to rebase: ready to merge but conflicts`);
        moved = true;
      }
    }
    if (moved) this.changed();
  }

  // Your own open PR in Merging: what the coordinator's tools may touch.
  inflightEntry(ref: string): Effect.Effect<Entry, RefError | BadRequest | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const e = yield* this.pr(ref);
      if (!e.inflight && !e.rebasing) return yield* new Conflict({ message: `${e.item.id} isn't one of your open PRs in Merging` });
      return e;
    });
  }

  // One plain line from an agent, whatever it sent.
  line(text: string, what: string, max = MAX_LINE): Effect.Effect<string, BadRequest> {
    const t = text
      .replaceAll(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "") // bidi marks, which make text read as something else
      // oxlint-disable-next-line no-control-regex -- one plain line, whatever the agent sent
      .replaceAll(/[\u0000-\u001f\u007f\s]+/g, " ")
      .trim();
    if (!t) return Effect.fail(new BadRequest({ message: `the ${what} is empty` }));
    return Effect.succeed(t.length > max ? `${t.slice(0, max - 1)}…` : t);
  }

  // Words in paragraphs, yours or an agent's: refused, not cut, over max; newlines and tabs stay, at most one blank line in a row.
  paragraphs(text: string, what: string, max: number): Effect.Effect<string, BadRequest> {
    if (text.length > max) return Effect.fail(new BadRequest({ message: `keep the ${what} under ${max} characters` }));
    const t = text
      .replaceAll(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
      .replaceAll(INVISIBLE, "")
      .split("\n")
      .map((l) => l.trimEnd())
      .join("\n")
      .replaceAll(/\n{3,}/g, "\n\n")
      .trim();
    if (!t) return Effect.fail(new BadRequest({ message: `the ${what} is empty` }));
    return Effect.succeed(t);
  }

  // inbox_note: the coordinator's latest status line on a PR in Merging, shown on its row.
  note(ref: string, text: string): Effect.Effect<{ text: string }, RefError | BadRequest | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const e = yield* this.inflightEntry(ref);
      const note = { text: yield* this.line(text, "note"), at: this.now().toISOString() };
      this.store.set(`sitter:${e.item.id}`, { ...this.merging(e.item.id), note });
      this.changed();
      return { text: note.text };
    });
  }

  // inbox_label: a label on or off a PR in Merging (one its CI needs, say), the coordinator's one edit of it on GitHub.
  label(ref: string, name: string, remove = false): Effect.Effect<{ label: string }, WriteError | RefError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.inflightEntry(ref);
      const it = e.item;
      const label = yield* this.line(name, "label", 50);
      const verb = remove ? "remove_label" : "add_label";
      return yield* this.write({
        id: it.id,
        none: "labelling isn't available in this desk",
        locks: this.approving,
        key: `${it.id} label`,
        busy: `already labelling ${it.id}`,
        send: (w) => (remove ? w.removeLabel(it.repo, it.number, label) : w.addLabel(it.repo, it.number, label)),
        refused: `GitHub didn't ${remove ? "remove" : "add"} the label: `,
        kind: verb,
        said: () => `${remove ? "removed" : "added"} label "${label}" ${remove ? "from" : "on"} ${it.id} for the coordinator`,
        after: () => Effect.sync(() => ({ label })),
      });
    });
  }

  // inbox_rerun: one of a PR in Merging's checks run again, by its name: an Actions job's rerun, an app's check rerequested.
  rerun(ref: string, check: string): Effect.Effect<{ check: string }, WriteError | RefError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.inflightEntry(ref);
      const it = e.item;
      const list = yield* this.gh.api.checks(it.node_id).pipe(Effect.mapError(upstream("couldn't read its checks: ")));
      const c = list.find((x) => x.name === check);
      if (!c) return yield* new Conflict({ message: `${it.id} has no check named "${check}"` });
      if (c.state === "running") return yield* new Conflict({ message: `"${check}" is still running` });
      const base = `https://github.com/${it.repo}/`;
      const job = c.url.startsWith(base) ? /^actions\/runs\/\d+\/job\/(\d+)$/.exec(c.url.slice(base.length))?.[1] : undefined;
      const run = c.url.startsWith(base) ? /^runs\/(\d+)$/.exec(c.url.slice(base.length))?.[1] : undefined;
      if (!job && !run) return yield* new Conflict({ message: `"${check}" isn't a check run GitHub can run again` });
      return yield* this.write({
        id: it.id,
        none: "rerunning isn't available in this desk",
        locks: this.approving,
        key: `${it.id} rerun`,
        busy: `already rerunning a check on ${it.id}`,
        send: (w) => (job ? w.rerunJob(it.repo, Number(job)) : w.rerequestCheck(it.repo, Number(run))),
        refused: "GitHub didn't run it again: ",
        kind: "rerun",
        said: () => `reran "${check}" on ${it.id} for the coordinator`,
        after: () => Effect.sync(() => ({ check })),
      });
    });
  }

  // Why it's back on top and since when: the coordinator's words when it handed it back, else the desk's why.
  private handedBack(id: string, handed: boolean, why: string, since: string): { reason: string; at: string } {
    const stored = handed ? this.merging(id).handback : undefined;
    return stored ? { reason: stored.reason, at: stored.at } : { reason: why, at: since };
  }

  // A PR in Merging as its row says it: what's between it and a merge.
  private mergingFacts(e: Entry, me: string) {
    const it = e.item;
    const { approved_by, changes_by } = verdicts(it, e.analysis.signals.me.author ? me : it.author); // on theirs, your approval counts
    return {
      state: it.state,
      base: it.base,
      stacked: e.analysis.signals.pr.stacked,
      review_optional: e.analysis.signals.pr.review_optional,
      merge_method: it.merge_method ?? null,
      ci: it.ci,
      failing: it.checks_failed ?? [],
      approved_by,
      changes_by,
      waiting_on: it.review_requests.map((r) => (r.type === "team" ? `@${r.reviewer}` : r.reviewer)),
      threads_unresolved: it.threads_unresolved,
      mergeable: it.mergeable,
      draft: it.draft,
      rebase: !!this.merging(it.id).rebase,
      theirs: !e.analysis.signals.me.author && !adoptable(it, e.analysis.attribution),
      blocked_by: e.analysis.signals.pr.blocked ? { ref: e.analysis.signals.pr.blocker, waits: e.analysis.signals.pr.blocker_waits } : null,
      requires_closed: e.analysis.signals.pr.requires_closed,
    };
  }

  // Your PRs in Merging ready to merge past STUCK_READY and still open: something kept the coordinator from merging, so each
  // comes back to you, whatever the reason. It never merges anything itself.
  handBackStuckReady(): void {
    if (!this.loaded || this.stopped) return;
    const snap = this.snapshot();
    const me = this.me().toLowerCase();
    const now = this.now();
    const was = this.store.kv("ready_since") ?? {};
    const next: Record<string, string> = {};
    for (const e of snap.entries.values()) {
      if (!e.inflight || e.item.kind !== "pr" || e.item.state !== "open") continue;
      if (waitsOn(this.mergingFacts(e, me)) !== "ready to merge") continue;
      const since = was[e.item.id] ?? now.toISOString();
      const held = now.getTime() - Date.parse(since);
      if (held < STUCK_READY) next[e.item.id] = since;
      else this.sendBack(e.item.id, `ready to merge for ${spanOf(held)}, the coordinator hasn't merged it`, "desk");
    }
    this.store.putKv("ready_since", next);
  }

  // Each agent seat that can't run with work waiting on it, as the coordinator sees it.
  stuckSeats(): (Stuck & { name: string })[] {
    const seats: [string, Coordinator][] = [
      ["merging", this.coordinator],
      ["agent", this.yourAgent],
      ...[...this.itemAgents].map(([id, c]): [string, Coordinator] => [id, c]),
    ];
    return seats.flatMap(([seat, c]) => {
      const s = c.stuck();
      return s ? [{ seat, name: c.seat.name, ...s }] : [];
    });
  }

  // The stuck seats as the desk's own notes leading Urgent: never stored, gone once a run succeeds.
  stuckNotes(): Note[] {
    const since = this.store.kv("stuck") ?? {};
    return this.stuckSeats().map(({ seat, error, waiting }): Note => {
      const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
      const text =
        seat === "merging"
          ? `Merging is stuck: your agent can't run (${plural(waiting, "PR")} waiting)`
          : `Your agent${seat === "agent" ? "" : ` for ${seat}`} is stuck: it can't run (${plural(waiting, "ask")} waiting)`;
      const at = since[seat]?.since ?? this.now().toISOString();
      return { id: `stuck-${seat}`, at, text, remind_at: null, reminded_at: null, section: "urgent", stuck: { seat, error, waiting } };
    });
  }

  // Tells you once when a seat gets stuck, and again every STUCK_REMIND while it stays so; quiet hours hold it back.
  watchStuck(): void {
    if (this.stopped) return;
    const was = this.store.kv("stuck") ?? {};
    const now = this.now();
    const next: Record<string, { since: string; told: string | null }> = {};
    for (const n of this.stuckNotes()) {
      const seat = n.stuck!.seat;
      const kept = was[seat] ?? { since: now.toISOString(), told: null };
      const due = !kept.told || now.getTime() - Date.parse(kept.told) >= STUCK_REMIND;
      const tell = due && this.mayNotify();
      if (tell) this.notify(kept.told ? "Still stuck" : "Your agent can't run", `${n.text}: ${n.stuck!.error}`);
      next[seat] = { since: kept.since, told: tell ? now.toISOString() : kept.told };
    }
    if (JSON.stringify(next) === JSON.stringify(was)) return;
    this.store.putKv("stuck", next);
    this.changed();
  }

  // inbox_hand_back: the coordinator can't realistically get it merged. The PR leaves Merging for your desk with the line as its
  // why, on top. Nothing goes to GitHub.
  handBack(ref: string, why: string): Effect.Effect<{ reason: string }, RefError | BadRequest | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const e = yield* this.inflightEntry(ref);
      const reason = yield* this.line(why, "reason");
      this.sendBack(e.item.id, reason, "agent");
      return { reason };
    });
  }

  // What a hand-back does once it's checked. `by`: the desk itself hands back a PR nobody's asked to review (handBackUnasked).
  private sendBack(id: string, reason: string, by: "agent" | "desk"): void {
    const before = this.store.state(id);
    const at = this.now().toISOString();
    this.store.putState({ ...before, inflight_at: null });
    this.store.logAction(id, "takeback", before, at, by);
    this.store.set(`sitter:${id}`, { ...this.merging(id), handback: { reason, at } });
    this.log(`${by === "desk" ? "the desk" : "an agent"} handed ${id} back: ${reason}`);
    this.changed();
    this.notifyNew();
  }

  // A PR in Merging nobody's asked to review (its request taken back, say): the coordinator can't get it reviewed, so it
  // comes back to you to ask someone; not in a repo that needs no review. In Merging it's your open PR, and UNASKED is one
  // line already: nothing to check.
  handBackUnasked(): void {
    if (!this.loaded) return;
    for (const e of this.snapshot().entries.values()) {
      const pr = e.analysis.signals.pr;
      if (e.inflight && e.status === "active" && this.stuckUnasked(e) && !pr.blocked && !pr.review_optional)
        this.sendBack(e.item.id, UNASKED, "desk");
    }
  }

  // Your PRs a board lists or Merging has: log when one becomes blocked by another PR or stops being, which wakes the
  // coordinator for Merging's ("unblocked: sentry#129460 merged") and words a held hand-back. The first run only fills kv `blocked`.
  trackBlocked(): void {
    if (!this.loaded) return;
    const snap = this.snapshot();
    const prev = this.store.kv("blocked");
    const listed = new Set<string>();
    for (const b of snap.boards.values()) for (const id of b.result.placements.keys()) listed.add(id);
    const now = this.now().toISOString();
    const next: Record<string, Blocked[string]> = {};
    const events: NewEvent[] = [];
    for (const e of snap.entries.values()) {
      const it = e.item;
      const pr = e.analysis.signals.pr;
      if (it.kind !== "pr" || it.state !== "open" || !e.analysis.signals.me.author || !(listed.has(it.id) || e.inflight)) continue;
      const was = prev?.[it.id];
      if (pr.blocked) {
        next[it.id] = { since: was?.since ?? (prev ? now : it.created_at), by: pr.blocker };
        if (prev && !was) events.push({ at: now, item_id: it.id, kind: "blocked", actor: "", data: { by: pr.blocker } });
      } else if (was) {
        const merged = snap.deps.get(it.id)?.merged.findLast((m) => m.at > was.since)?.ref ?? "";
        const closed = pr.requires_closed.join(", ");
        events.push({ at: now, item_id: it.id, kind: "unblocked", actor: "", data: { was: was.by, merged, closed } });
      }
    }
    this.store.putKv("blocked", next);
    if (!events.length) return;
    this.record("desk", events);
    this.changed(); // a held hand-back's why reads the unblocked event
  }

  // Your PR nobody's asked to review, past the moments a workflow or CODEOWNERS takes to ask someone.
  stuckUnasked(e: Entry): boolean {
    const sig = e.analysis.signals;
    return sig.me.author && sig.pr.unasked && !sig.pr.review_optional && sig.item.updated_hours >= UNASKED_AFTER; // no review needed: nothing's stuck
  }

  // pr.unasked as your draft will read once it's ready: nobody was asked while it was a draft either. Ready for review
  // then isn't done: it stays on your desk, for Add reviewers.
  private unaskedOnceReady(draft: Item): boolean {
    return analyze({ ...draft, draft: false }, this.ctx ?? NO_CONTEXT, this.loaded!.config, this.now()).signals.pr.unasked;
  }

  // POST /api/review/:id/reviewers: who reviews your ready PR nobody's asked (Ask reviewers in its review), one of the desk's
  // GitHub writes, on your click. Your part is done, so it leaves your desk until someone reviews.
  // keep: one picked in the review's sidebar, added to who's asked; the PR stays where it is on your desk.
  askReviewers(ref: string, ask: { users: string[]; teams: string[] }, keep = false): Effect.Effect<void, WriteError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.pr(ref);
      const id = e.item.id;
      if (!e.analysis.signals.me.author) return yield* new Conflict({ message: `${id} isn't your PR` });
      if (e.item.state !== "open" || e.item.draft) return yield* new Conflict({ message: `${id} isn't open and ready for review` });
      if (!ask.users.length && !ask.teams.length) return yield* new BadRequest({ message: "pick someone to ask" });
      const n = ask.users.length + ask.teams.length;
      return yield* this.write({
        id,
        none: "asking for reviews isn't available in this desk",
        locks: this.approving,
        busy: `already asking on ${id}`,
        send: (w) => w.requestReviews(e.item.node_id, ask.users, ask.teams),
        refused: "GitHub didn't ask for the reviews: ",
        kind: "request_reviews",
        said: () => `asked ${n} reviewer${n === 1 ? "" : "s"} on ${id} on GitHub`,
        after: () => (keep ? Effect.void : this.doneAfterWrite(id)),
        always: this.refreshed(id),
      });
    });
  }

  // POST /api/review/:id/reviewer: one reviewer of your open PR, from its review's sidebar, on your click. remove takes off
  // someone asked who hasn't reviewed yet (the REST unrequest, for that login); rerequest asks someone who reviewed again
  // (that login alone). A team's ask stays the team's; the PR stays where it is on your desk.
  reviewerAct(ref: string, login: string, act: "remove" | "rerequest"): Effect.Effect<void, WriteError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.pr(ref);
      const it = e.item;
      const id = it.id;
      if (!e.analysis.signals.me.author) return yield* new Conflict({ message: `${id} isn't your PR` });
      if (it.state !== "open") return yield* new Conflict({ message: `${id} isn't open` });
      const who = login.toLowerCase();
      const asked = it.review_requests.find((r) => r.type === "user" && r.reviewer.toLowerCase() === who);
      const reviewed = rerequestable(it).find((l) => l.toLowerCase() === who);
      if (act === "remove" && !asked) return yield* new Conflict({ message: `${login} isn't asked to review ${id}` });
      if (act === "rerequest" && (!reviewed || it.draft)) return yield* new Conflict({ message: `${login} can't be asked again on ${id}` });
      const name = asked?.reviewer ?? reviewed ?? login;
      const remove = act === "remove";
      return yield* this.write({
        id,
        none: "changing reviewers isn't available in this desk",
        locks: this.approving,
        busy: `already changing reviewers on ${id}`,
        send: (w) => (remove ? w.unrequest(it.repo, it.number, name) : w.rerequest(it.node_id, [name])),
        refused: remove ? "GitHub didn't remove the reviewer: " : "GitHub didn't ask again: ",
        kind: remove ? "unrequest" : "rerequest",
        said: () => (remove ? `removed ${name} as a reviewer of ${id} on GitHub` : `asked ${name} again to review ${id} on GitHub`),
        after: () => Effect.void,
        always: this.refreshed(id),
      });
    });
  }

  // Whatever GitHub said to a write, the PR is read again; inside the write's region, so never on an interruption. Waited
  // for, so the window sees a PR that stays on your desk as the write left it (ready, with Add reviewers).
  private refreshed(id: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      const refresh = this.runner.fork("refresh", this.gh.refresh(id), id);
      return refresh ? Effect.asVoid(Fiber.await(refresh)) : Effect.void;
    });
  }

  asks(item?: string): Ask[] {
    const all = decodeEach(AskSchema, this.store.get("asks"));
    return item === undefined ? all : all.filter((a) => a.item_id === item);
  }

  // Your chat as it stands: the asks since New chat (only those about `item`, given one), what your agent is doing and how it runs.
  chat(item?: string): AsksView {
    const all = this.asks();
    // The last ask before this chat's New chat (an item's own, or the general one's), or none: then every ask kept is this chat's.
    const after = (key: string) => {
      const id = str(this.store.get(key));
      return id ? all.findIndex((a) => a.id === id) + 1 : 0;
    };
    const from = after(item ? `chat_after:${item}` : "chat_after");
    const models = this.agentModels();
    const seat = this.agentOf(item ?? null);
    return {
      ...(models && { models }),
      on: this.settings["agent.coordinator"],
      session: item ? itemAgentName(item) : AGENT_NAME,
      asks: all.slice(from).filter((a) => item === undefined || a.item_id === item),
      coordinator: seat.view(),
      options: seat.options(),
      ...(item && this.pushable(item) && { pushes: this.pushGrant(item) }),
    };
  }

  // POST /api/asks/new, from the desk's window: a new chat with your agent, or with another one, which becomes your agent as
  // Settings → Agent's choice does. Its session starts afresh on your next ask; asks the old one hadn't answered are let go.
  // About an item, only that item's agent starts afresh, and only its unanswered asks are let go.
  newChat(id: string | undefined, mcpUrl: string, item?: string): Effect.Effect<AsksView, BadRequest | Conflict | Upstream | FsError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.settings["agent.coordinator"]) return yield* new Conflict({ message: "your agent is off: Settings → Agent" });
      if (id !== undefined && id !== this.agent()) {
        if (!AGENTS.some((a) => a.id === id))
          return yield* new BadRequest({ message: `unknown agent: ${id} (claude-code, codex or opencode)` });
        const a = (yield* this.agentChecks(true)).find((x) => x.id === id)!;
        if (a.fix)
          return yield* new Conflict({ message: `${a.name} ${a.installed ? "isn't logged in" : "isn't installed"}. Run ${a.fix}` });
        // The outgoing agent's chat ends too: coming back to it is a new chat, as picking it says.
        this.yourAgent.fresh();
        const saved = yield* this.putSettings({ set: { "agent.harness": id } });
        if (!saved.ok) return yield* new Conflict({ message: saved.errors.map((e) => e.message).join("; ") });
        yield* this.connectAgent(mcpUrl);
        this.log(`your agent is ${a.name}, picked in its chat`);
      }
      const all = this.asks();
      // The general New chat restarts your agent alone: each item's agent has its own.
      const mine = (a: Ask) => a.item_id === (item ?? null);
      for (const a of all) if (!a.answer && mine(a)) this.jobs.drop("ask", a.id);
      const kept = all.filter((a) => a.answer !== null || !mine(a));
      this.store.set("asks", kept);
      if (item === undefined) {
        this.yourAgent.fresh();
        this.store.set("chat_after", kept.at(-1)?.id ?? null);
      } else {
        this.agentOf(item).fresh();
        this.store.set(`chat_after:${item}`, kept.findLast(mine)?.id ?? null);
      }
      this.changed();
      return this.chat(item);
    });
  }

  // What an ask is about, in the desk's words; without GitHub context every PR reads someone else's, which fails closed.
  askAbout(id: string | null): AskAbout | null {
    const e = id ? this.snapshot().entries.get(id) : undefined;
    if (!e) return null;
    const it = e.item;
    // Someone else's PR in Merging is still theirs: the coordinator only merges it.
    const whose =
      it.kind === "issue" ? "issue" : e.analysis.signals.me.author ? "mine" : adoptable(it, e.analysis.attribution) ? "bot" : "theirs";
    return {
      url: it.url,
      whose,
      merging: e.inflight,
      state: it.state,
      ...(whose === "theirs" && this.pushGrant(it.id) && { pushes: true }),
    };
  }

  // Someone else's open PR whose branch lives in its own repo (not a fork) and that the desk knows: one you may allow pushes to.
  pushable(id: string): boolean {
    const e = this.snapshot().entries.get(id);
    const it = e?.item;
    if (!e || it?.kind !== "pr" || it.state !== "open" || !it.head_ref || it.head_repo !== it.repo) return false;
    return !e.analysis.signals.me.author && !adoptable(it, e.analysis.attribution);
  }

  // Your grant for its agent to push to someone else's PR (kv push_grant:<id>): only while it's still pushable().
  pushGrant(id: string): boolean {
    return !!this.store.kvAt("push_grant:", id) && this.pushable(id);
  }

  // POST and DELETE /api/items/:id/push, from the desk's window only; an Allow on its agent's question too.
  setPushGrant(ref: string, on: boolean): Effect.Effect<{ pushes: boolean }, RefError | Conflict> {
    return Effect.gen({ self: this }, function* () {
      const id = yield* this.resolve(ref);
      if (!on) this.store.unset(`push_grant:${id}`);
      else if (!this.pushable(id))
        return yield* new Conflict({ message: "only someone else's open PR, with its branch in its own repo, takes a push grant" });
      else this.store.putKvAt("push_grant:", id, { at: this.now().toISOString(), by: "you" });
      this.log(`pushes to ${id} ${on ? "allowed" : "no longer allowed"}`);
      this.changed();
      return { pushes: on };
    });
  }

  // GET /api/asks/:id (inbox_ask): where an ask is, and the only branch a change it asks for may be pushed to.
  askPlace(id: string): Effect.Effect<AskPlace, Unavailable | NotFound> {
    return Effect.gen({ self: this }, function* () {
      yield* this.requireConfig();
      const ask = this.asks().find((x) => x.id === id);
      if (!ask) return yield* new NotFound({ message: `no ask "${id}"` });
      const about = this.askAbout(ask.item_id);
      const it = about && ask.item_id ? this.snapshot().entries.get(ask.item_id)?.item : undefined;
      const pr = it?.kind === "pr" ? it : null;
      const granted = !!pr && !!about?.pushes;
      const mayPush =
        !!pr &&
        (granted || ((about?.whose === "mine" || about?.whose === "bot") && pr.state === "open" && !!pr.head_ref && !!pr.head_repo));
      // Make PR with fix: only while the issue is open and its pre-review still has the fix.
      const r = ask.fix && it?.kind === "issue" && it.state === "open" ? this.issueReview(it.id) : null;
      const d = pr ? Option.getOrNull(yield* Effect.option(this.item(pr.id))) : null;
      const deep = pr ? (this.store.kvAt("deep:", pr.id)?.review ?? null) : null;
      return {
        ask,
        about,
        head: pr ? pr.head_oid || null : null,
        base: pr ? pr.base || null : null,
        push: mayPush ? { repo: pr.head_repo!, branch: pr.head_ref!, ...(granted && { granted: true as const }) } : null,
        fix: r?.fixable && !r.injection && r.base && it ? { repo: it.repo, base: r.base } : null,
        shown: pr
          ? {
              ai: d?.ai ? { ...d.ai, stale: d.ai_stale } : null,
              deep: deep ? { ...deep, stale: deep.head_oid !== pr.head_oid } : null,
            }
          : null,
      };
    });
  }

  // POST /api/ask, from the desk's window: your words to the coordinator, about the item (and thread or lines) you were on.
  // What cmd.exe can't pass is refused before anything is kept; once told, the ask and its rollback run to the end.
  ask(b: {
    text: string;
    item_id?: string | undefined;
    thread_id?: string | undefined;
    thread_url?: string | undefined;
    lines?: AskLines | undefined;
    fix?: boolean; // fixIssue()'s: never from the window's own words
    note?: AskNote; // askNote()'s
  }): Effect.Effect<Ask, Conflict | RefError | BadRequest | Upstream> {
    return Effect.gen({ self: this }, function* () {
      if (!this.settings["agent.coordinator"]) return yield* new Conflict({ message: "your agent is off: Settings → Agent" });
      const bad = (message: string) => new BadRequest({ message });
      const onNote = b.item_id && isNoteRef(b.item_id) ? this.notes().find((n) => noteRef(n.id) === b.item_id) : undefined;
      if (b.item_id && isNoteRef(b.item_id) && !onNote?.from)
        return yield* new NotFound({ message: `no automation's note "${b.item_id}"` });
      const ref = b.item_id && !onNote ? yield* this.resolve(b.item_id) : null; // before the snapshot, which needs the config
      const item = ref ? this.snapshot().entries.get(ref)!.item : null;
      const l = b.lines;
      if (l) {
        if (!item) return yield* bad("lines are on a PR's diff: send its item_id");
        if (item.kind !== "pr") return yield* bad("lines are on a PR's diff");
        if (b.thread_id || b.thread_url) return yield* bad("an ask is on a thread or on lines, not both");
        if (!/^[0-9a-f]{40}$/.test(l.head)) return yield* bad("lines need head: the 40-character commit they were read at");
        // inbox_ask hands the name to a shell, quoted: what could break a line or read as something else is refused, not stripped.
        // oxlint-disable-next-line no-control-regex -- control characters are what it refuses
        const odd = /[\u0000-\u001f\u2028\u2029]/.test(l.path) || l.path.replaceAll(INVISIBLE, "") !== l.path;
        if (!l.path || l.path.length > 1000 || odd) return yield* bad("lines need path: a file name with no control characters");
      }
      if (b.thread_url && !/^https:\/\/github\.com\/\S+$/.test(b.thread_url)) return yield* bad("thread_url must be a GitHub URL");
      const a: Ask = {
        id: randomBytes(4).toString("hex"),
        at: this.now().toISOString(),
        text: yield* this.paragraphs(b.text, "ask", MAX_ASK),
        item_id: item?.id ?? (onNote ? noteRef(onNote.id) : null),
        thread_id: item && b.thread_id ? b.thread_id : null,
        thread_url: item && b.thread_url ? b.thread_url : null,
        // Rebuilt, so keys the window didn't mean to send never reach the store.
        lines: l
          ? {
              path: l.path,
              line: l.line,
              side: l.side,
              ...(l.start && { start: { line: l.start.line, side: l.start.side } }),
              head: l.head,
              ...(l.note && { note: true }),
            }
          : null,
        ...(b.fix && item?.kind === "issue" && { fix: true }),
        ...(b.note && { note: b.note }),
        ...(onNote && { note: this.askedNote(onNote, true) }),
        answer: null,
      };
      const line = askLine(a, this.askAbout(a.item_id));
      const seat = this.agentFor(a.item_id);
      const started = !!seat.saved();
      const send = Effect.gen({ self: this }, function* () {
        const told = yield* seat.tell(line).pipe(Effect.mapError((e) => new BadRequest({ message: e.message })));
        this.store.set("asks", [...this.asks(), a].slice(-ASKS_KEPT));
        this.jobs.queue("ask", a.id, a.item_id, true);
        this.changed();
        // Like Wake it: a coordinator that won't start says so now, rather than the ask waiting for an answer that never comes.
        if (started) return a;
        yield* told;
        if (seat.saved()) return a;
        seat.untell(line);
        this.store.set(
          "asks",
          this.asks().filter((x) => x.id !== a.id),
        );
        this.jobs.drop("ask", a.id);
        this.changed();
        return yield* this.didntStart(seat);
      });
      return yield* Effect.uninterruptible(send);
    });
  }

  // Questions asked before options said what follows had plain options and no links.
  inquiries(): Inquiry[] {
    return decodeEach(KeptInquirySchema, this.store.get("inquiries")).map((q) =>
      Object.assign(q, { options: q.options.map((o) => (typeof o === "string" ? { answer: o, next: "" } : o)), links: q.links ?? [] }),
    );
  }

  inquiry(id: string): Effect.Effect<Inquiry, NotFound> {
    return Effect.suspend((): Effect.Effect<Inquiry, NotFound> => {
      const q = this.inquiries().find((x) => x.id === id);
      return q ? Effect.succeed(q) : Effect.fail(new NotFound({ message: `no inquiry "${id}"` }));
    });
  }

  // GET /api/inquiries/:id: the question, with its item's card wherever the desk shows it (the queue, Merging, a stack).
  inquiryView(id: string): Effect.Effect<InquiryView, NotFound> {
    return Effect.gen({ self: this }, function* () {
      const q = yield* this.inquiry(id);
      // Not on the desk, or the desk can't say yet: its ref still links to GitHub.
      const card = q.item_id
        ? yield* this.item(q.item_id).pipe(
            Effect.map((d): Card | null => d.card),
            Effect.catch(() => Effect.succeed(null)),
          )
        : null;
      return { ...q, card };
    });
  }

  // inbox_inquire: an agent session's question for you, a row on your main page and a notification, until you answer it. You
  // decide from its page alone, so it's refused without the context, what each answer leads to, and a link to what it's about.
  inquire(b: {
    question: string;
    from: string;
    context: string;
    options?: InquiryOption[] | undefined;
    links?: InquiryLink[] | undefined;
    item?: string | undefined;
  }): Effect.Effect<Inquiry, BadRequest | RefError> {
    return Effect.gen({ self: this }, function* () {
      // Refused, not cut: what's past the limit is often what an answer costs.
      const one = (text: string, what: string, max: number) =>
        Effect.filterOrFail(
          this.line(text, what, Infinity),
          (t) => t.length <= max,
          () => new BadRequest({ message: `keep the ${what} under ${max} characters` }),
        );
      const from = yield* one(b.from, "from", 60);
      const question = yield* one(b.question, "question", 300);
      // oxlint-disable-next-line no-control-regex -- paragraphs stay, anything else invisible goes, bidi marks too
      const context = b.context.replaceAll(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
      if (context.length < MIN_CONTEXT)
        return yield* new BadRequest({
          message: `context is too thin to decide from (${context.length} of at least ${MIN_CONTEXT} characters): say what you're doing, what you found, what the choice turns on, and why your pick`,
        });
      if (context.length > MAX_CONTEXT) return yield* new BadRequest({ message: `keep the context under ${MAX_CONTEXT} characters` });
      const options = b.options ?? [];
      if (options.length > 6) return yield* new BadRequest({ message: "at most 6 options" });
      const links = b.links ?? [];
      if (links.length > MAX_LINKS) return yield* new BadRequest({ message: `at most ${MAX_LINKS} links` });
      if (!b.item && !links.length)
        return yield* new BadRequest({ message: "link what it's about: the PR or issue as item, or links to what you read" });
      const q: Inquiry = {
        id: randomBytes(4).toString("hex"),
        at: this.now().toISOString(),
        from,
        question,
        context,
        options: yield* Effect.forEach(options, (o) =>
          Effect.all({ answer: one(o.answer, "option", 80), next: one(o.next, `"next" of "${o.answer}"`, 400) }),
        ),
        links: yield* Effect.forEach(links, (l) => Effect.all({ label: one(l.label, "link's label", 80), url: linkUrl(l.url) })),
        item_id: b.item ? yield* this.itemId(b.item) : null,
        answer: null,
      };
      // An agent asking to push to someone else's PR: your Allow, from the window, sets its grant.
      const id = q.item_id;
      if (id && q.question.startsWith("Allow pushes to") && q.options.some((o) => o.answer === ALLOW) && this.pushable(id)) q.push = true;
      // Only answered ones age out: a question still waiting on you never goes unseen.
      const all = [...this.inquiries(), q];
      const answered = all.filter((x) => x.answer);
      const drop = new Set(answered.slice(0, Math.max(0, all.length - INQUIRIES_KEPT)));
      this.store.set(
        "inquiries",
        all.filter((x) => !drop.has(x)),
      );
      this.log(`${q.from} asks: ${q.question}`);
      this.changed();
      if (this.mayNotify()) this.notify(isCoordinator(q.from) ? "Your agent asks" : `${q.from} asks`, q.question);
      return q;
    });
  }

  // Claude's recommendation for a note an automation held: a question on your main page whose answer the desk acts on.
  recommend(from: string, says: string, why: string, fix: Recommendation, url: string | undefined): Inquiry {
    const AGREES: Record<Recommendation["do"], string> = {
      fix: "Puts the note on your desk with these fields, through the automation's rules",
      type: `Saves the new type to ${from}, as an agent's change you approved, and releases every held note it fits`,
      prompt: `Saves the new instruction to ${from}; its next run reads this one again`,
      drop: "Drops the note: it won't be raised again",
    };
    const q: Inquiry = {
      id: randomBytes(4).toString("hex"),
      at: this.now().toISOString(),
      from: agentName(this.agent()),
      question: says,
      context: why,
      options: [
        { answer: AGREE, next: AGREES[fix.do] },
        { answer: DISAGREE, next: "Drops this recommendation and the held note: it won't be raised again" },
      ],
      links: url ? [{ label: "The note's link", url }] : [],
      item_id: null,
      answer: null,
      fix,
    };
    this.store.set("inquiries", [...this.inquiries(), q]);
    this.log(`${q.from} recommends, for ${from}: ${says}`);
    this.changed();
    if (this.mayNotify()) this.notify(`${q.from} recommends`, says);
    return q;
  }

  // A recommendation acted on, or whose held note went: it leaves your desk, and nothing is owed on it.
  dropInquiry(id: string): void {
    const all = this.inquiries();
    if (!all.some((q) => q.id === id)) return;
    this.store.set(
      "inquiries",
      all.filter((q) => q.id !== id),
    );
    this.changed();
  }

  // POST /api/inquiries/:id/answer, from the desk's window: your answer, for the agent to read; it leaves your desk.
  answerInquiry(id: string, text: string, dismissed = false) {
    return Effect.gen({ self: this }, function* () {
      const q = yield* this.inquiry(id);
      if (q.answer) return yield* new Conflict({ message: "already answered" });
      const answer = dismissed ? "" : text.trim();
      if (!dismissed && !answer) return yield* new BadRequest({ message: "the answer is empty" });
      if (answer.length > MAX_ASK) return yield* new BadRequest({ message: `keep an answer under ${MAX_ASK} characters` });
      const at = this.now().toISOString();
      // A recommendation's answer is the desk's to act on: done, it's gone, and nobody is owed it.
      if (q.fix) {
        yield* this.automations.verdict({ ...q, fix: q.fix }, answer, dismissed);
        this.dropInquiry(id);
        return { ...q, answer: { text: answer, at, dismissed } };
      }
      if (q.push && q.item_id && answer === ALLOW)
        yield* this.setPushGrant(q.item_id, true).pipe(
          Effect.catch((e) =>
            Effect.sync(() => {
              this.log(`couldn't allow pushes to ${q.item_id}: ${e.message}`);
            }),
          ),
        );
      const done: Inquiry = { ...q, answer: { text: answer, at, dismissed, ...(!dismissed && { read_at: null }) } };
      this.store.set(
        "inquiries",
        this.inquiries().map((x) => (x.id === id ? done : x)),
      );
      // Nothing pushes it to a session that stopped waiting: it's owed until whoever asked reads it. A dismissal owes nothing.
      if (!dismissed) this.jobs.queue("answer", id, q.item_id);
      this.changed();
      // Your answer is what wakes the coordinator (it ends its turn once it asks); what cmd.exe can't pass is only logged.
      if (isCoordinator(q.from) && this.settings["agent.coordinator"]) {
        const asked = `your question ${q.id} ("${q.question}")`;
        const line = dismissed ? `I dismissed ${asked}: decide yourself.` : `My answer to ${asked}: "${answer.replaceAll(/\s+/g, " ")}"`;
        // tell() keeps the line and wakes it; nothing here waits for that run.
        // Back to whichever seat asked it.
        const seat =
          q.from === AGENT_NAME
            ? this.yourAgent
            : q.from.startsWith(`${AGENT_NAME} \u00b7 `)
              ? this.agentFor([...this.itemAgents].find(([, c]) => c.seat.name === q.from)?.[0] ?? q.item_id)
              : this.coordinator;
        const tell = seat.tell(line).pipe(
          Effect.asVoid,
          Effect.catch((e) =>
            Effect.sync(() => {
              this.log(`coordinator: couldn't pass on your answer to ${q.id}: ${e.message}`);
            }),
          ),
        );
        this.runner.fork("coordinator", tell);
      }
      return done;
    });
  }

  notes(): Note[] {
    return decodeEach(NoteSchema, this.store.get("notes"));
  }

  // A note waiting in an "after" chain is on no list; one at a chain's head carries it. A note shows its automation's icon
  // as it is now, over its run's pick, so one set later reaches the notes it raised before; a typed note's facts are read
  // by its automation's type as it is now too.
  notesView(snap: Snapshot): NotesView {
    const v = placeNotes(
      this.notes().filter((n) => !snap.chains.head.has(noteRef(n.id))),
      this.now().toISOString(),
    );
    const own = this.automations.own();
    const icons = new Map(own.map((a) => [a.id, a.icon]));
    const types = new Map(own.map((a) => [a.id, typeOf(a)]));
    const withSteps = (ns: Note[]) =>
      ns.map((n) => {
        const waiting = snap.steps.get(noteRef(n.id));
        const icon = (n.from && icons.get(n.from.id)) ?? n.icon;
        const facts = n.fields ? factsOf((n.from && types.get(n.from.id)) ?? null, n.fields) : [];
        return { ...n, ...(icon && { icon }), ...(facts.length > 0 && { facts }), ...(waiting && { waiting }) };
      });
    return {
      due: withSteps(v.due),
      urgent: [...this.stuckNotes(), ...withSteps(v.urgent)],
      open: withSteps(v.open),
      fyi: withSteps(v.fyi),
      later: withSteps(v.later),
    };
  }

  // POST /api/notes and /api/notes/:id: a note to yourself, written or changed. Its reminder is a time ("1h", "tomorrow",
  // "monday", a date or an ISO time, as a snooze reads it) or "" for none; a changed time notifies again when it comes. Its
  // section is where you put it on the Inbox; left out, a new one goes to Standard and a changed one stays where it was.
  saveNote(id: string | null, b: { text: string; remind: string; section?: string }): Effect.Effect<Note, NotFound | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const text = b.text.trim();
      if (!text) return yield* new BadRequest({ message: "the note is empty" });
      if (text.length > MAX_ASK) return yield* new BadRequest({ message: `keep a note under ${MAX_ASK} characters` });
      const now = this.now();
      const remind_at = b.remind
        ? (yield* parseUntil(b.remind, now).pipe(
            Effect.mapError(() => new BadRequest({ message: `can't read the reminder "${b.remind}": pick a time to come` })),
          )).toISOString()
        : null;
      const put = INBOX_SECTIONS.find((x) => x === b.section);
      if (b.section !== undefined && !put)
        return yield* new BadRequest({ message: `"${b.section}" isn't a section: urgent, standard or fyi` });
      const old = id ? this.notes().find((n) => n.id === id) : undefined;
      if (id && !old) return yield* new NotFound({ message: `no note "${id}"` });
      const section = put ?? old?.section;
      // Moved or reminded, it goes where the desk puts notes; only new words keep where you dragged it.
      const same = (section ?? "standard") === (old?.section ?? "standard") && remind_at === old?.remind_at;
      const kept = old && (same ? old : dropPlace(old));
      const note: Note = kept
        ? { ...kept, text, remind_at, reminded_at: remind_at === kept.remind_at ? kept.reminded_at : null, ...(section && { section }) }
        : { id: randomBytes(4).toString("hex"), at: now.toISOString(), text, remind_at, reminded_at: null, ...(section && { section }) };
      this.store.set("notes", old ? this.notes().map((n) => (n.id === note.id ? note : n)) : [...this.notes(), note]);
      this.changed();
      return note;
    });
  }

  // An automation's run raised it: in the section it or its rule said, with the automation's buttons as they are now.
  raiseNote(
    from: { id: string; name: string },
    b: {
      text: string;
      body?: string;
      original?: string;
      url?: string;
      section?: InboxSection;
      buttons?: NoteButton[];
      icon?: string;
      fields?: Record<string, unknown>;
    },
  ): Note {
    const note: Note = {
      id: randomBytes(4).toString("hex"),
      at: this.now().toISOString(),
      text: b.text,
      remind_at: null,
      reminded_at: null,
      ...(b.section && b.section !== "standard" && { section: b.section }),
      from,
      ...(b.body && { body: b.body }),
      ...(b.original && { original: b.original }),
      ...(b.url && { url: b.url }),
      ...(b.buttons?.length && { buttons: b.buttons }),
      ...(b.icon && { icon: b.icon }),
      ...(b.fields && { fields: b.fields }),
    };
    this.store.set("notes", [...this.notes(), note]);
    this.changed();
    return note;
  }

  // POST /api/notes/:id/ask: a note's Ask button, from the window: your agent is asked the button's prompt (your words, set
  // with the automation) about the note, which inbox_ask gives it as data; handed on, the note is done.
  askNote(id: string, button: number): Effect.Effect<Ask, NotFound | BadRequest | Conflict | RefError | Upstream> {
    return Effect.gen({ self: this }, function* () {
      const n = this.notes().find((x) => x.id === id);
      if (!n) return yield* new NotFound({ message: `no note "${id}"` });
      const b = n.buttons?.[button];
      if (b?.do !== "ask" || !b.prompt) return yield* new BadRequest({ message: "that button doesn't ask your agent anything" });
      const a = yield* this.ask({ text: b.prompt, note: this.askedNote(n, false) });
      yield* Effect.ignore(this.doneNote(id));
      return a;
    });
  }

  // The note as an ask keeps it; from its own page (`own`), with its automation's MCP servers, which its agent may act through.
  askedNote(n: Note, own: boolean): AskNote {
    const mcp = own ? this.noteMcp(noteRef(n.id)) : [];
    return {
      text: n.text,
      ...(n.body && { body: n.body }),
      ...(n.original && { original: n.original }),
      ...(n.url && { url: n.url }),
      ...(n.from && { from: n.from }),
      ...(n.fields && { fields: n.fields }),
      ...(mcp.length > 0 && { mcp }),
    };
  }

  // A note's own agent's MCP servers: its automation's, as it names them now; none for anything else.
  noteMcp(item: string): string[] {
    if (!isNoteRef(item)) return [];
    const from = this.notes().find((n) => noteRef(n.id) === item)?.from;
    return (from && this.automations.all().find((a) => a.id === from.id)?.mcp) ?? [];
  }

  // GET /api/notes/:id (inbox_item for a note): as the opened note shows it, its automation's facts read.
  noteView(id: string): Effect.Effect<Note, NotFound> {
    return Effect.suspend(() => {
      const n = this.notes().find((x) => x.id === id);
      if (!n) return Effect.fail(new NotFound({ message: `no note "${id}"` }));
      const a = n.from && this.automations.own().find((x) => x.id === n.from?.id);
      const facts = n.fields ? factsOf(a ? typeOf(a) : null, n.fields) : [];
      const icon = a?.icon ?? n.icon;
      const mcp = a?.mcp ?? [];
      return Effect.succeed({ ...n, ...(icon && { icon }), ...(facts.length > 0 && { facts }), ...(mcp.length > 0 && { mcp }) });
    });
  }

  // POST /api/notes/:id/done: it leaves your desk for good.
  doneNote(id: string): Effect.Effect<void, NotFound> {
    return Effect.suspend((): Effect.Effect<void, NotFound> => {
      if (!this.notes().some((n) => n.id === id)) return Effect.fail(new NotFound({ message: `no note "${id}"` }));
      this.store.set(
        "notes",
        this.notes().filter((n) => n.id !== id),
      );
      this.store.unset(`after:${noteRef(id)}`);
      this.retireAgents(); // its own agent goes with it
      this.changed();
      this.notifyNew(); // what came after it is next
      return Effect.void;
    });
  }

  // Each reminder whose time came notifies once, and the Inbox redraws with it in Urgent.
  remindDue(): void {
    if (this.stopped) return;
    const now = this.now().toISOString();
    const due = this.notes().filter((n) => n.remind_at && n.remind_at <= now && !n.reminded_at);
    if (!due.length) return;
    this.store.set(
      "notes",
      this.notes().map((n) => (due.some((d) => d.id === n.id) ? Object.assign(n, { reminded_at: now }) : n)),
    );
    // A time you picked yourself: quiet hours don't hold it back.
    if (this.settings["notify.enabled"]) for (const n of due) this.notify("Reminder", n.text);
    this.changed();
  }

  // GET /api/inquiries/unread (inbox_inquiry with no id): your answers nobody has picked up yet, in the order they were asked.
  unreadAnswers(): Inquiry[] {
    return this.inquiries().filter((q) => q.answer?.read_at === null);
  }

  // POST /api/inquiries/:id/read (inbox_inquiry gave whoever asked your answer) and the wake that gives your agent its own:
  // when it was first read, which ends its job in Claude's work.
  answerRead(id: string): Effect.Effect<Inquiry, NotFound> {
    return Effect.map(this.inquiry(id), (q) => {
      if (q.answer?.read_at !== null) return q;
      const read: Inquiry = { ...q, answer: { ...q.answer, read_at: this.now().toISOString() } };
      this.store.set(
        "inquiries",
        this.inquiries().map((x) => (x.id === id ? read : x)),
      );
      this.jobs.done("answer", id);
      this.changed();
      return read;
    });
  }

  // The loop's: your answer sat unread past its wait, so you're told, once; Merging keeps saying so for a day.
  answerUnread(q: Inquiry): void {
    const who = isCoordinator(q.from) ? "your agent" : q.from;
    this.jobs.fail("answer", q.id, "that session has probably ended");
    this.log(`your answer to ${q.from} (question ${q.id}) hasn't been picked up`);
    if (this.mayNotify())
      this.notify("Answer not picked up", `Your answer to ${who} hasn't been picked up, so that session has probably ended.`);
  }

  // inbox_answer: the coordinator's answer to one of your asks, in your chat with it in the desk, and a notification.
  answer(id: string, text: string): Effect.Effect<Ask, NotFound | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const all = this.asks();
      const a = all.find((x) => x.id === id);
      if (!a) return yield* new NotFound({ message: `no ask "${id}"` });
      const done: Ask = { ...a, answer: { text: yield* this.paragraphs(text, "answer", MAX_ANSWER), at: this.now().toISOString() } };
      this.store.set(
        "asks",
        all.map((x) => (x === a ? done : x)),
      );
      this.jobs.done("ask", id);
      this.agentOf(a.item_id).answered(id);
      this.changed();
      const said = lead(done.answer!.text);
      if (!a.answer) {
        const words = said ? yield* this.line(said, "answer") : "It answered your ask.";
        const about = this.askLabel(a);
        this.receipt("Your agent", about ? `${about}: ${words}` : words);
      }
      return done;
    });
  }

  // What an ask was about, in a notification: a note by its first words (its ref means nothing to you), else the item's ref.
  askLabel(a: Ask): string {
    if (!a.item_id || !isNoteRef(a.item_id)) return a.item_id ?? "";
    const text = a.note?.text ?? this.notes().find((n) => noteRef(n.id) === a.item_id)?.text ?? "your note";
    const first = text.split("\n")[0]!.trim();
    return first.length > 60 ? `${first.slice(0, 59)}\u2026` : first;
  }

  // POST /api/review/:id/reply: your reply to one of the PR's conversations, on your click. One of the desk's GitHub writes.
  reply(ref: string, convoId: string, body: string): Effect.Effect<{ url: string }, WriteError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.pr(ref);
      const id = e.item.id;
      const text = body.trim();
      if (e.item.state !== "open") return yield* new Conflict({ message: `can't reply on ${id}: it's ${e.item.state}` });
      if (!text) return yield* new BadRequest({ message: "the reply is empty" });
      if (text.length > MAX_REPLY) return yield* new BadRequest({ message: `keep a reply under ${MAX_REPLY} characters` });
      if (!this.writer) return yield* new Conflict({ message: "replying isn't available in this desk" });
      const list = yield* this.convos.list(id).pipe(Effect.mapError(upstream("couldn't read the PR's conversations: ")));
      const c = list.find((x) => x.id === convoId);
      if (!c) return yield* new NotFound({ message: `no conversation "${convoId}" on ${id}` });
      const after = ({ url }: { url: string }) =>
        Effect.gen({ self: this }, function* () {
          // Answering was all it asked of you, and nobody else waits on you there: it's done.
          const last = !list.some((x) => x.waiting_on_you && x.id !== convoId);
          const only = this.replyOnly(e) && !this.snapshot().unasked.has(id); // with nobody asked, Add reviewers still waits
          yield* this.convos.drop(id);
          if (only && last) yield* this.doneAfterWrite(id);
          this.changed();
          this.refreshAfter(id);
          return { url };
        });
      return yield* this.write({
        id,
        none: "replying isn't available in this desk",
        locks: this.sending,
        key: convoId,
        busy: "already sending that reply",
        send: (w) => (c.kind === "thread" ? w.reply(c.id, text) : w.comment(e.item.node_id, text)),
        refused: "GitHub didn't take the reply: ",
        kind: c.kind === "thread" ? "reply" : "comment",
        said: ({ url }) => `replied on ${id} to ${c.comments.at(-1)?.author ?? ""}${url ? ` (${url})` : ""}`,
        after,
      });
    });
  }

  // POST /api/review/:id/comment: your comment on the PR (Comment in its review) or the issue (Comment on it opened
  // in place), on your click. One of the desk's GitHub writes; it's yours done, so it leaves your desk until someone answers.
  comment(ref: string, body: string): Effect.Effect<{ url: string }, WriteError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const found = yield* this.resolve(ref);
      const e = this.snapshot().entries.get(found)!;
      const id = e.item.id;
      const text = body.trim();
      if (e.item.state !== "open") return yield* new Conflict({ message: `can't comment on ${id}: it's ${e.item.state}` });
      if (!text) return yield* new BadRequest({ message: "the comment is empty" });
      if (text.length > MAX_REPLY) return yield* new BadRequest({ message: `keep a comment under ${MAX_REPLY} characters` });
      return yield* this.write({
        id,
        none: "commenting isn't available in this desk",
        locks: this.sending,
        busy: "already sending a comment there",
        send: (w) => w.comment(e.item.node_id, text),
        refused: "GitHub didn't take the comment: ",
        kind: "comment",
        said: ({ url }) => `commented on ${id}${url ? ` (${url})` : ""}`,
        after: ({ url }) =>
          Effect.gen({ self: this }, function* () {
            yield* this.convos.drop(id);
            yield* this.doneAfterWrite(id);
            this.refreshAfter(id);
            return { url };
          }),
      });
    });
  }

  // POST /api/review/:id/inline: your comment on a line (or a range ending at it) of the diff, on your press, pinned to the
  // commit the review showed so its line numbers are the ones you read. Part of reviewing, not its end: the PR stays put.
  inlineComment(ref: string, at: InlineAt, body: string, head: string): Effect.Effect<{ url: string }, WriteError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.pr(ref);
      const id = e.item.id;
      const text = body.trim();
      if (e.item.state !== "open") return yield* new Conflict({ message: `can't comment on ${id}: it's ${e.item.state}` });
      if (!text) return yield* new BadRequest({ message: "the comment is empty" });
      if (text.length > MAX_REPLY) return yield* new BadRequest({ message: `keep a comment under ${MAX_REPLY} characters` });
      const side = (s: "new" | "old") => (s === "old" ? "LEFT" : "RIGHT");
      const thread: InlineThread = {
        path: at.path,
        line: at.line,
        side: side(at.side),
        ...(at.start &&
          !(at.start.line === at.line && at.start.side === at.side) && { startLine: at.start.line, startSide: side(at.start.side) }),
        body: text,
      };
      return yield* this.write({
        id,
        none: "commenting isn't available in this desk",
        locks: this.sending,
        key: `${id} ${at.path}:${at.line}`,
        busy: "already sending a comment there",
        send: (w) => w.inlineComment(e.item.node_id, head, thread),
        refused: "GitHub didn't take the comment: ",
        kind: "inline_comment",
        said: ({ url }) => `commented on ${id} at ${at.path}:${at.line}${url ? ` (${url})` : ""}`,
        after: ({ url }) =>
          Effect.gen({ self: this }, function* () {
            yield* this.convos.drop(id);
            this.changed();
            this.refreshAfter(id);
            return { url };
          }),
      });
    });
  }

  // POST /api/review/:id/ready: your own draft's "Ready for review", one of the desk's GitHub writes, on your click,
  // then a review request to whoever you picked with it (node ids from reviewers()). Asking them failing leaves it ready.
  // `done`: it left your desk. Ready with nobody asked to review it is still yours, so it stays, for Add reviewers.
  markReady(ref: string, ask?: { users: string[]; teams: string[] }): Effect.Effect<{ done: boolean }, WriteError | ReviewersNotAsked> {
    return Effect.gen({ self: this }, function* () {
      yield* this.notStopped();
      const e = yield* this.pr(ref);
      const id = e.item.id;
      if (!e.analysis.signals.me.author) return yield* new Conflict({ message: `${id} isn't your PR` });
      if (e.item.state !== "open" || !e.item.draft) return yield* new Conflict({ message: `${id} isn't an open draft` });
      const after = (_: void, writer: GitHubWriter) =>
        Effect.gen({ self: this }, function* () {
          const users = ask?.users ?? [];
          const teams = ask?.teams ?? [];
          const n = users.length + teams.length;
          if (n > 0) {
            yield* writer.requestReviews(e.item.node_id, users, teams).pipe(
              Effect.mapError(
                (err) =>
                  new ReviewersNotAsked({
                    message: `Marked it ready, but GitHub didn't ask for the reviews: ${err.message}`,
                    cause: err,
                  }),
              ),
            );
            this.store.logWrite(id, "request_reviews", this.now().toISOString());
            this.log(`asked ${n} reviewer${n === 1 ? "" : "s"} on ${id} on GitHub`);
          }
          const done = n > 0 || !this.unaskedOnceReady(e.item);
          if (done) yield* this.doneAfterWrite(id);
          return { done };
        });
      return yield* this.write({
        id,
        none: "marking ready isn't available in this desk",
        locks: this.approving,
        busy: `already marking ${id} ready`,
        send: (w) => w.ready(e.item.node_id),
        refused: "GitHub didn't mark it ready: ",
        kind: "ready",
        said: () => `marked ${id} ready for review on GitHub`,
        after,
        always: this.refreshed(id),
      });
    });
  }

  // GET /api/file/:id?path=: a file of the PR as its head commit has it, for its review's "more lines"; null when GitHub
  // won't give it (binary, too big, gone). Kept by commit, so a file is read once.
  private blobs = new Map<string, string | null>();
  fileAt(ref: string, file: string): Effect.Effect<{ text: string | null }, RefError | BadRequest | Upstream> {
    return Effect.gen({ self: this }, function* () {
      const it = (yield* this.pr(ref)).item;
      if (!file) return yield* new BadRequest({ message: "need path" });
      if (!it.head_oid) return { text: null };
      const key = `${it.repo}@${it.head_oid}:${file}`;
      if (this.blobs.has(key)) return { text: this.blobs.get(key)! };
      const text = yield* this.gh.api.blob(it.repo, it.head_oid, file).pipe(Effect.mapError(upstream("")));
      if (this.blobs.size >= 200) this.blobs.delete(this.blobs.keys().next().value!);
      this.blobs.set(key, text);
      return { text };
    });
  }

  // GET /api/reviewers/:id?q=: who you can ask to review your PR, GitHub's suggestions first; what GitHub fails with is passed on.
  reviewers(ref: string, q: string): Effect.Effect<Reviewer[], RefError | BadRequest | Conflict | Upstream> {
    return Effect.gen({ self: this }, function* () {
      const e = yield* this.pr(ref);
      if (!e.analysis.signals.me.author) return yield* new Conflict({ message: `${e.item.id} isn't your PR` });
      const me = this.me().toLowerCase();
      const list = yield* this.reviewerList(e.item, q.trim());
      return list.filter((r) => r.team || r.login.toLowerCase() !== me);
    });
  }

  // GitHub's answers to who you can ask, kept a while per PR and search: each takes it a second, and the picker asks as you
  // type. A search on its way is shared, and one a shorter search answered in full is narrowed here instead.
  private reviewerAnswers = new Map<string, { at: number; list: Reviewer[] }>();
  private reviewerRuns = new Shared<Reviewer[], Upstream>(this, "reviewers");

  private reviewerList(it: Item, q: string): Effect.Effect<Reviewer[], Upstream> {
    return Effect.suspend(() => {
      const kept = (s: string) => {
        const a = this.reviewerAnswers.get(`${it.id}\n${s}`);
        return a && this.now().getTime() - a.at < REVIEWERS_KEEP_MS ? a.list : undefined;
      };
      const hit = kept(q);
      if (hit) return Effect.succeed(hit);
      const needle = q.toLowerCase();
      for (let n = q.length - 1; n >= 0; n--) {
        const shorter = kept(q.slice(0, n));
        // Under GitHub's page sizes (20 people, 10 teams), it holds every match.
        if (shorter && shorter.filter((r) => !r.team).length < 20 && shorter.filter((r) => r.team).length < 10)
          return Effect.succeed(shorter.filter((r) => r.login.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle)));
      }
      return Deferred.await(this.fetchReviewers(it, q));
    });
  }

  private fetchReviewers(it: Item, q: string): Deferred.Deferred<Reviewer[], Upstream> {
    const key = `${it.id}\n${q}`;
    const fetch = this.gh.api.reviewers(it.repo, it.number, q).pipe(
      Effect.mapError(upstream("")),
      Effect.tap((list) =>
        Effect.sync(() => {
          if (this.reviewerAnswers.size >= 500) this.reviewerAnswers.delete(this.reviewerAnswers.keys().next().value!);
          this.reviewerAnswers.delete(key);
          this.reviewerAnswers.set(key, { at: this.now().getTime(), list });
        }),
      ),
    );
    return this.reviewerRuns.start(key, fetch);
  }

  // Your open PRs nobody's asked to review, drafts too: GitHub's suggestions fetched before you open the picker.
  private warmReviewers(): void {
    const snap = this.snapshot();
    for (const e of snap.entries.values()) {
      const it = e.item;
      if (it.kind !== "pr" || it.state !== "open" || !e.analysis.signals.me.author) continue;
      if (!it.draft && !e.analysis.signals.pr.unasked) continue;
      const a = this.reviewerAnswers.get(`${it.id}\n`);
      if (!a || this.now().getTime() - a.at >= REVIEWERS_KEEP_MS / 2) this.fetchReviewers(it, "");
    }
  }

  // ---------------------------------------------------------------- config

  // The hard and final rules in plain words (plainWhy): a board named in two spaces says which.
  getConfig(): ConfigDoc {
    const text = this.configText;
    const cfg = this.loaded?.config;
    const boards = cfg?.boards ?? [];
    const label = (b: BoardConfig) =>
      boards.filter((x) => x.name === b.name).length > 1
        ? `${b.name} (${cfg!.spaces.find((x) => x.id === b.space)?.name ?? b.space})`
        : b.name;
    const hard = boards.flatMap((b) =>
      b.rules.flatMap((r) =>
        (r.hard || r.final) && r.bucket !== "judge"
          ? [
              {
                board: label(b),
                bucket: r.bucket,
                when: r.when,
                why: plainWhy(r.why ?? ""),
                ...(r.final && { final: true }),
                weight: weightOf(r),
              },
            ]
          : [],
      ),
    );
    const builtins = boards.flatMap((b, i): BuiltInBoard[] => {
      const source = b.source ?? "github";
      const set = b.builtin === undefined ? undefined : this.connectors.find((c) => c.id === source)?.rules[b.builtin];
      if (!set || b.builtin === undefined) return [];
      const rules = set.rules.map(({ id, when, bucket, why, hard: h, final, weight }) => {
        const own = b.rules.find((r) => r.id === id && r.own !== undefined)?.own;
        return {
          id,
          when,
          bucket,
          why: plainWhy(why),
          ...(h && { hard: true }),
          ...(final && { final: true }),
          weight: weightOf(weight === undefined ? {} : { weight }),
          on: !b.off?.includes(id),
          yours: own !== undefined,
          ...(own !== undefined && { path: `boards[${i}].rules[${own}]` }),
        };
      });
      return [{ board: b.id, name: label(b), source, set: b.builtin, set_name: set.name, rules }];
    });
    return { path: this.configPath, text, hash: textHash(text), errors: this.configErrors, hard, builtins };
  }

  // Switches one of a board's built-in rules on or off: its `off` in config.toml, saved as an edit of yours would be.
  switchRule(
    board: string,
    rule: string,
    on: boolean,
    base?: string,
  ): Effect.Effect<{ ok: boolean; errors: ConfigError[] }, Stale | FsError | BadRequest> {
    return Effect.gen({ self: this }, function* () {
      const text = switchBuiltIn(this.configText, board, rule, on);
      if (text === null)
        return yield* new BadRequest({ message: `can't switch ${rule} on ${board} here: edit its off list in config.toml` });
      return yield* this.putConfig(text, base ?? this.configText);
    });
  }

  preview(text: string): PreviewResult {
    const { loaded, errors } = parseConfig(text, this.settings, this.connectors);
    if (!loaded) return { errors, boards: [] };
    const cur = this.loaded ? this.snapshot() : null;
    const next = this.compute(loaded, -1);
    return {
      errors,
      boards: loaded.boards.map((b) => {
        const id = b.config.id;
        const after = next.boards.get(id)!;
        const before = cur?.boards.get(id);
        const counts = countsOf(after.result);
        const moved: PreviewResult["boards"][number]["moved"] = [];
        for (const bucket of keysOf(after.result.order)) {
          for (const x of after.result.order[bucket]) {
            const prev = before?.result.placements.get(x)?.bucket ?? null;
            if (prev !== bucket) moved.push({ id: x, title: next.entries.get(x)!.item.title, from: prev, to: bucket });
          }
        }
        return {
          id,
          name: b.config.name,
          counts,
          before: before ? countsOf(before.result) : null,
          moved: moved.slice(0, 50),
          unfetched: after.unfetched,
        };
      }),
    };
  }

  // `base`: the text you started from, or its hash from GET /api/config.
  putConfig(text: string, base?: string): Effect.Effect<{ ok: boolean; errors: ConfigError[] }, Stale | FsError> {
    return Effect.gen({ self: this }, function* () {
      if (base !== undefined && base !== this.configText && base !== textHash(this.configText))
        return yield* new Stale({ message: "config.toml changed on disk since you opened it; reload to see it, then reapply your edit" });
      const { loaded, errors } = parseConfig(text, this.settings, this.connectors);
      if (!loaded) return { ok: false, errors };
      yield* replaceFile(this.configPath, text);
      yield* this.reloadConfig(true);
      return { ok: true, errors: [] };
    });
  }

  // The packaged app downloads the newer release and restarts into it, where it can (UpdateView.install).
  update(): Effect.Effect<UpdateView, Conflict> {
    return this.updates.install();
  }

  // The tray's and the dock's count: an agent's question waiting on you counts as now.
  // The menu bar and dock's count, the window's (inboxCount()): Urgent with the questions and sessions that need you, as `now`; Standard as `today`.
  status(): Effect.Effect<{ now: number; today: number; new: number; text: string }, Unavailable> {
    return Effect.map(this.queue(), (v) => {
      const stuck = v.notes.urgent.filter((n) => n.stuck).length;
      const now = stuck + v.inbox.urgent.length + v.inquiries.length + v.sessions.filter((s) => s.status === "active").length;
      const today = v.inbox.standard.length;
      const fresh = [...v.inbox.urgent, ...v.inbox.standard].filter((c) => c.new).length;
      const parts = [`${now + today}`, fresh ? `+${fresh}` : ""].filter(Boolean);
      return { now, today, new: fresh, text: now || today ? `desk ${parts.join(" ")}` : "" };
    });
  }
}

function countsOf(r: BoardResult): Record<Bucket, number> {
  return {
    now: r.order.now.length,
    today: r.order.today.length,
    blocked: r.order.blocked.length,
    later: r.order.later.length,
    fyi: r.order.fyi.length,
    hide: r.order.hide.length,
  };
}

// A date's day where the desk runs, as "2026-11-19".
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function statusOf(s: StateRow, activityAt: string, now: Date): Status {
  if (s.muted) return "muted";
  if (s.done_at && activityAt <= (s.acked_at ?? s.done_at)) return "done";
  if (s.snooze_when) return "snoozed"; // compute() ends it once it happens
  if (s.snooze_until && now.toISOString() < s.snooze_until && !(s.snooze_on_activity && activityAt > (s.acked_at ?? s.snoozed_at ?? "")))
    return "snoozed";
  return "active";
}

// A question's link: https, the one scheme the desktop app's window opens; nothing a click would run.
function linkUrl(url: string): Effect.Effect<string, BadRequest> {
  const u = URL.parse(url.trim());
  if (!u) return Effect.fail(new BadRequest({ message: `not a link: ${url.slice(0, 80)}` }));
  if (u.protocol !== "https:") return Effect.fail(new BadRequest({ message: `a link is https, not ${u.protocol}` }));
  if (u.href.length > 2_000) return Effect.fail(new BadRequest({ message: "keep a link under 2000 characters" }));
  return Effect.succeed(u.href);
}

// A notification's words: the answer's first paragraph outside a ``` block, without ** or backticks.
function lead(text: string): string {
  const out: string[] = [];
  let fence = false;
  for (const l of text.split("\n")) {
    // The chat's rule: any ``` line opens a block, only a bare ``` closes it.
    if (fence ? l.trim() === "```" : l.trimStart().startsWith("```")) {
      if (out.length) break;
      fence = !fence;
    } else if (!fence && l.trim()) out.push(l);
    else if (!fence && out.length) break;
  }
  return out
    .join(" ")
    .replaceAll(/\*\*|`/g, "")
    .trim();
}

export function parseUntil(until: string, now: Date): Effect.Effect<Date, BadRequest> {
  const t = untilTime(until, now);
  return t
    ? Effect.succeed(t)
    : Effect.fail(
        new BadRequest({ message: `can't read snooze time "${until}"; use 1h, 3h, 2d, tomorrow, monday, activity or a future ISO time` }),
      );
}
