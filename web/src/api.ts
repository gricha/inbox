// The window's only HTTP layer: each call is an Effect that fails with one of the UI's own tagged errors below, decoded
// from the desk's error answer ({ error, tag, candidates?, reason? }, docs/effect.md → The wire). Components run them
// through runUi and answer for each failure themselves: a toast, a line on the page, the down banner.
import { Cause, Data, Effect, Exit } from "effect";
import { refusalOf, type ErrorBody } from "../../src/errors.ts";
import type {
  BrandIcon,
  SessionView,
  ItemRule,
  TypeCheck,
  InboxSection,
  Action,
  AgentStatus,
  McpAdd,
  McpView,
  SetupView,
  AiReview,
  InlineAt,
  Ask,
  AskLines,
  AsksView,
  ConfigDoc,
  ConfigError,
  FieldDoc,
  GitHubAction,
  InflightView,
  Automation,
  AutomationBody,
  AutomationView,
  CriteriaView,
  Criterion,
  CriterionBody,
  Inquiry,
  Note,
  InquiryView,
  ItemDetail,
  ItemState,
  OmarchyTheme,
  Overview,
  PreviewResult,
  ProjectView,
  QueueView,
  Reviewer,
  PairCode,
  RemoteView,
  ReviewView,
  SettingsView,
  SettingValue,
  UpdateView,
  UsageView,
} from "../../src/types.ts";
import { report } from "./sentry.ts";

// ---------------------------------------------------------------- what an API call fails with

// The desk server isn't there: the request never got an answer, or the answer isn't JSON (the dev proxy's error page,
// the desk's "UI is starting" page). The down banner, and polling until it's back.
export class DeskUnreachable extends Data.TaggedError("DeskUnreachable")<{ readonly cause?: unknown }> {
  override get message(): string {
    return "desk server not reachable";
  }
}

// The desk is up but has nothing to show yet: its first sync (a 503 "starting"). A banner, and polling.
export class DeskStarting extends Data.TaggedError("DeskStarting")<{ readonly message: string }> {}

// The desk's rules have errors, so it never loaded (a 503 "config"): the notice that links to Settings → GitHub → Searches and rules.
export class DeskConfigBroken extends Data.TaggedError("DeskConfigBroken")<{ readonly message: string }> {}

// A 409: the state refuses it. kind is the desk's tag; Stale (what you edited changed meanwhile) is what Rules recovers
// from. candidates: the items an ambiguous ref matched.
class DeskConflict extends Data.TaggedError("DeskConflict")<{
  readonly message: string;
  readonly kind: "AmbiguousRef" | "Stale" | "Busy" | "Conflict";
  readonly candidates?: readonly string[];
}> {}

// Ready for review landed on GitHub, asking the reviewers didn't (the wire's ReviewersNotAsked): half done, so the item
// stays gone.
class DeskReviewersNotAsked extends Data.TaggedError("DeskReviewersNotAsked")<{ readonly message: string }> {}

// Any other refusal (what you sent, not found, GitHub refused, a bug on the desk): its words, verbatim, in a toast.
class DeskRequestFailed extends Data.TaggedError("DeskRequestFailed")<{
  readonly message: string;
  readonly status: number;
  readonly kind: ErrorBody["tag"];
}> {}

// A 2xx whose body doesn't parse (cut short, not JSON after all): the parser's words, as before.
class DeskBadResponse extends Data.TaggedError("DeskBadResponse")<{ readonly status: number; readonly cause: unknown }> {
  override get message(): string {
    return this.cause instanceof Error ? this.cause.message : String(this.cause);
  }
}

export type ApiError =
  DeskUnreachable | DeskStarting | DeskConfigBroken | DeskConflict | DeskReviewersNotAsked | DeskRequestFailed | DeskBadResponse;

// ---------------------------------------------------------------- this window's own

// Neither the Clipboard API nor the textarea fallback copied it.
export class ClipboardUnavailable extends Data.TaggedError("ClipboardUnavailable")<{ readonly cause?: unknown }> {
  override get message(): string {
    return "clipboard unavailable";
  }
}

// ELK threw on a diagram, or never answered: it's drawn as text instead.
export class LayoutFailed extends Data.TaggedError("LayoutFailed")<{ readonly cause?: unknown }> {
  override get message(): string {
    return "the diagram couldn't be laid out";
  }
}

// ---------------------------------------------------------------- calls

// Saving over a base that changed is the only 409 these answer, whatever tag the desk sends.
const STALE = new Set(["PUT /api/config", "PUT /api/config/builtin"]);

// body: the refusal's JSON, or null when it didn't parse.
function refusal(status: number, body: unknown, statusText: string, stale: boolean): ApiError {
  const { tag, error, candidates, reason } = refusalOf(status, body);
  const message = error ?? (statusText || String(status));
  const more = candidates ? { candidates } : {};
  if (status === 409 && stale) return new DeskConflict({ message, kind: "Stale", ...more });
  if (tag === "AmbiguousRef" || tag === "Stale" || tag === "Busy" || tag === "Conflict")
    return new DeskConflict({ message, kind: tag, ...more });
  if (tag === "Unavailable") return reason === "config" ? new DeskConfigBroken({ message }) : new DeskStarting({ message });
  if (tag === "ReviewersNotAsked") return new DeskReviewersNotAsked({ message });
  return new DeskRequestFailed({ message, status, kind: tag });
}

function call<T>(method: string, path: string, body?: unknown): Effect.Effect<T, ApiError> {
  return Effect.suspend(() => {
    // One signal for the request and its body, so an interrupt while the body's still arriving stops the download too.
    const stop = new AbortController();
    return Effect.gen(function* () {
      const res = yield* Effect.tryPromise({
        try: () =>
          fetch(path, {
            method,
            ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
            signal: stop.signal,
          }),
        catch: (cause) => new DeskUnreachable({ cause }),
      });
      if (!(res.headers.get("content-type") ?? "").includes("json")) return yield* new DeskUnreachable({});
      const json = Effect.tryPromise({
        try: (): Promise<unknown> => res.json(),
        catch: (cause) => new DeskBadResponse({ status: res.status, cause }),
      });
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/consistent-type-assertions -- the desk's own answer, typed by src/types.ts on both ends
      if (res.ok) return (yield* json) as T;
      // A refusal whose body doesn't parse still says what it is by its status.
      const answer = yield* json.pipe(Effect.orElseSucceed(() => null));
      return yield* Effect.fail(refusal(res.status, answer, res.statusText, STALE.has(`${method} ${path}`)));
    }).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          stop.abort();
        }),
      ),
    );
  });
}

// Where the window runs an Effect: each failure it expects is answered inside (a toast, a line on the page), so what gets
// here is a bug, logged and reported. An interrupt (an effect's cleanup, StrictMode's unmount) is quiet. Nobody waits on
// it. A read passes its effect's signal; a write passes none, so leaving the page never cuts one short.
export function runUi<A>(effect: Effect.Effect<A>, options?: { readonly signal?: AbortSignal }): void {
  Effect.runCallback(effect, {
    ...options,
    onExit: (exit) => {
      if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return;
      console.error(Cause.pretty(exit.cause));
      report(Cause.squash(exit.cause));
    },
  });
}

export const api = {
  overview: () => call<Overview>("GET", "/api/overview"),
  queue: () => call<QueueView>("GET", "/api/queue"),
  item: (id: string) => call<ItemDetail>("GET", `/api/item?id=${encodeURIComponent(id)}`),
  project: (id: string) => call<ProjectView>("GET", `/api/projects/${encodeURIComponent(id)}`),
  writeDesign: (id: string) => call<{ ok: true; running: string }>("POST", `/api/projects/${encodeURIComponent(id)}/design`, {}),
  markDesign: (id: string, reviewed: boolean) =>
    call<{ ok: true; reviewed: string | null }>("POST", `/api/projects/${encodeURIComponent(id)}/reviewed`, { reviewed }),
  // A PR or an issue the desk doesn't have, from a pasted link: fetched and pinned (inbox add). Nothing goes to GitHub.
  add: (id: string) => call<{ ok: true; item: ItemDetail; undo_seq: number }>("POST", "/api/add", { id }),
  act: (id: string, action: Action, until?: string) =>
    call<{ ok: true; state: ItemState; undo_seq: number }>("POST", "/api/act", { id, action, until }),
  // A row dragged on the Inbox (or moved up or down from its menu): between the rows of its kind named, in that section.
  place: (id: string, section: InboxSection, at: { after?: string; before?: string }) =>
    call<{ ok: true; undo_seq: number }>("POST", "/api/place", { id, section, ...at }),
  // ahead: before you open it, so the desk starts no AI review or read for it.
  review: (id: string, ahead = false) => call<ReviewView>("GET", `/api/review/${encodeURIComponent(id)}${ahead ? "?ahead=1" : ""}`),
  deepReview: (id: string) => call<{ ok: true; running: string }>("POST", `/api/review/${encodeURIComponent(id)}/deep`, {}),
  aiReview: (id: string, force = false) => call<{ ok: true; ai: AiReview }>("POST", `/api/review/${encodeURIComponent(id)}/ai`, { force }),
  // The calls that write to GitHub: the review's Approve and replies, and Ready for review on your own draft.
  approve: (id: string, head_oid: string) =>
    call<{ ok: true; url: string; stays: boolean }>("POST", `/api/review/${encodeURIComponent(id)}/approve`, { head_oid }),
  comment: (id: string, body: string) => call<{ ok: true; url: string }>("POST", `/api/review/${encodeURIComponent(id)}/comment`, { body }),
  // head_oid: the commit the review showed, so the line numbers are the ones you read.
  inline: (id: string, at: InlineAt, body: string, head_oid: string) =>
    call<{ ok: true; url: string }>("POST", `/api/review/${encodeURIComponent(id)}/inline`, { ...at, body, head_oid }),
  reply: (id: string, convo: string, body: string) =>
    call<{ ok: true; url: string }>("POST", `/api/review/${encodeURIComponent(id)}/reply`, { id: convo, body }),
  // With the reviewers you picked (node ids), asked right after it's marked ready.
  ready: (id: string, ask?: { users: string[]; teams: string[] }) =>
    call<{ ok: true; done: boolean }>("POST", `/api/review/${encodeURIComponent(id)}/ready`, ask ?? {}),
  // keep: added from the review's sidebar, so it stays on your desk.
  askReviewers: (id: string, ask: { users: string[]; teams: string[] }, keep = false) =>
    call<{ ok: true }>("POST", `/api/review/${encodeURIComponent(id)}/reviewers`, { ...ask, keep }),
  // One reviewer of your open PR, from its review's sidebar: off it (asked, not reviewed yet), or asked again (reviewed).
  reviewer: (id: string, login: string, act: "remove" | "rerequest") =>
    call<{ ok: true }>("POST", `/api/review/${encodeURIComponent(id)}/reviewer`, { login, act }),
  // Hunks you've read, by their marks: folded on every open until a push rewrites one. Nothing goes to GitHub.
  viewed: (id: string, marks: string[], viewed: boolean) =>
    call<{ ok: true }>("POST", `/api/review/${encodeURIComponent(id)}/viewed`, { marks, viewed }),
  inquiry: (id: string) => call<InquiryView>("GET", `/api/inquiries/${encodeURIComponent(id)}`),
  // A session that needs you: Kick or Resume starts it again where it left off, Open follows its own link.
  kickSession: (id: string) => call<{ ok: true; args: string[] }>("POST", `/api/sessions/${encodeURIComponent(id)}/kick`),
  openSession: (id: string) => call<{ ok: true; url: string }>("POST", `/api/sessions/${encodeURIComponent(id)}/open`),
  // Its page; your message as its next turn, and your answer to what it asks, while the desk runs it.
  sessionView: (id: string) => call<SessionView>("GET", `/api/sessions/${encodeURIComponent(id)}/view`),
  // answer: allow or deny the call it waits on, naming the one shown; none, a message.
  sendSession: (id: string, text: string, answer?: { allow: boolean; call: string }) =>
    call<{ ok: true; started: boolean }>("POST", `/api/sessions/${encodeURIComponent(id)}/message`, { text, ...answer }),
  answerSession: (id: string, ask: string, a: { allow: boolean; answers?: Record<string, string>; message?: string }) =>
    call<{ ok: true }>("POST", `/api/sessions/${encodeURIComponent(id)}/answer`, { ask, ...a }),
  automations: () => call<AutomationView[]>("GET", "/api/automations"),
  brandIcon: (slug: string) => call<BrandIcon>("GET", `/api/icons/brand/${encodeURIComponent(slug)}`),
  criteria: () => call<CriteriaView>("GET", "/api/criteria"),
  usage: (days: number | null) => call<UsageView>("GET", days ? `/api/usage?days=${days}` : "/api/usage"),
  setCriterion: (id: string, b: CriterionBody) =>
    call<{ ok: true; criterion: Criterion }>("PUT", `/api/criteria/${encodeURIComponent(id)}`, b),
  switchCriterion: (id: string, on: boolean) =>
    call<{ ok: true; criterion: Criterion }>("PUT", `/api/criteria/${encodeURIComponent(id)}/on`, { on }),
  deleteCriterion: (id: string) => call<{ ok: true }>("DELETE", `/api/criteria/${encodeURIComponent(id)}`),
  setAutomation: (id: string, b: AutomationBody) =>
    call<{ ok: true; automation: Automation }>("PUT", `/api/automations/${encodeURIComponent(id)}`, b),
  switchAutomation: (id: string, on: boolean) =>
    call<{ ok: true; automation: Automation }>("PUT", `/api/automations/${encodeURIComponent(id)}/on`, { on }),
  deleteAutomation: (id: string) => call<{ ok: true }>("DELETE", `/api/automations/${encodeURIComponent(id)}`),
  runAutomation: (id: string) => call<{ ok: true; running: string }>("POST", `/api/automations/${encodeURIComponent(id)}/run`),
  checkType: (type: string, rules: ItemRule[]) => call<TypeCheck>("POST", "/api/automations/check", { type, rules }),
  // A note to yourself, new or changed; remind: "" for none, else a time ("1h", "tomorrow", an ISO time).
  saveNote: (id: string | null, b: { text: string; remind: string; section?: InboxSection }) =>
    call<{ ok: true; note: Note }>("POST", id ? `/api/notes/${encodeURIComponent(id)}` : "/api/notes", b),
  // An automation's note as its page shows it: its facts read, and its automation's MCP servers.
  noteView: (id: string) => call<Note>("GET", `/api/notes/${encodeURIComponent(id)}`),
  doneNote: (id: string) => call<{ ok: true }>("POST", `/api/notes/${encodeURIComponent(id)}/done`),
  // An automation's note's Ask button, by its place: your agent is asked, and the note is done.
  askNote: (id: string, button: number) => call<{ ok: true; ask: Ask }>("POST", `/api/notes/${encodeURIComponent(id)}/ask`, { button }),
  // What a step of an "after" chain waits on; [] is Stop waiting.
  after: (item: string, after: string[]) => call<{ ok: true; item: string; after: string[] }>("POST", "/api/after", { item, after }),
  // Your answer to an agent's question, or leaving it unanswered.
  answerInquiry: (id: string, b: { text: string } | { dismiss: true }) =>
    call<{ ok: true; inquiry: Inquiry }>("POST", `/api/inquiries/${encodeURIComponent(id)}/answer`, b),
  file: (id: string, path: string) =>
    call<{ text: string | null }>("GET", `/api/file/${encodeURIComponent(id)}?path=${encodeURIComponent(path)}`),
  reviewers: (id: string, q: string) => call<Reviewer[]>("GET", `/api/reviewers/${encodeURIComponent(id)}?q=${encodeURIComponent(q)}`),
  // The More menu's: close, draft, ready, merge, reopen, request changes (with a body, pinned to the head you read).
  github: (id: string, action: GitHubAction, more: { head_oid?: string; body?: string } = {}) =>
    call<{ ok: true; url: string }>("POST", "/api/github", { id, action, ...more }),
  inflight: () => call<InflightView>("GET", "/api/inflight"),
  // With an ask it stopped without answering: that ask goes to it again.
  wakeCoordinator: (ask?: string, seat?: string) =>
    call<{ ok: true }>("POST", "/api/coordinator/wake", { ...(ask && { ask }), ...(seat && { seat }) }),
  sendNow: (ask: string) => call<{ ok: true }>("POST", `/api/asks/${encodeURIComponent(ask)}/now`),
  pushes: (item: string, on: boolean) =>
    call<{ ok: true; pushes: boolean }>(on ? "POST" : "DELETE", `/api/items/${encodeURIComponent(item)}/push`),
  asks: (item?: string) => call<AsksView>("GET", item ? `/api/asks?item=${encodeURIComponent(item)}` : "/api/asks"),
  newChat: (agent?: string, item?: string) => call<AsksView>("POST", "/api/asks/new", { ...(agent && { agent }), ...(item && { item }) }),
  ask: (b: { text: string; item_id?: string; thread_id?: string; thread_url?: string; lines?: AskLines }) =>
    call<{ ok: true; ask: Ask }>("POST", "/api/ask", b),
  analyzeIssue: (id: string, trust = false) =>
    call<{ ok: true }>("POST", `/api/issue/${encodeURIComponent(id)}/analyze`, trust ? { trust } : {}),
  fixIssue: (id: string) => call<{ ok: true; ask: Ask }>("POST", `/api/issue/${encodeURIComponent(id)}/fix`, {}),
  blockAuthor: (id: string, on: boolean) =>
    call<{ ok: true; author: string }>("POST", `/api/issue/${encodeURIComponent(id)}/${on ? "block" : "unblock"}`, {}),
  undo: (seq?: number) => call<{ ok: true; id: string; action?: string }>("POST", "/api/undo", seq ? { seq } : {}),
  sync: () => call<{ ok: true }>("POST", "/api/sync", {}),
  look: () => call<{ ok: true }>("POST", "/api/look", {}),
  update: () => call<UpdateView>("POST", "/api/update", {}),
  config: () => call<ConfigDoc>("GET", "/api/config"),
  preview: (text: string) => call<PreviewResult>("POST", "/api/config/preview", { text }),
  // A stale base fails with DeskConflict "Stale".
  saveConfig: (text: string, base?: string) => call<{ ok: boolean; errors: ConfigError[] }>("PUT", "/api/config", { text, base }),
  switchRule: (board: string, rule: string, on: boolean, base?: string) =>
    call<{ ok: boolean; errors: ConfigError[] }>("PUT", "/api/config/builtin", { board, rule, on, base }),
  fields: () => call<FieldDoc[]>("GET", "/api/fields"),
  settings: () => call<SettingsView>("GET", "/api/settings"),
  // Invalid values write nothing; `errors` says which keys and why.
  saveSettings: (patch: { set?: Record<string, SettingValue>; reset?: string[] }) =>
    call<{ ok: boolean; errors: ConfigError[]; settings: SettingsView }>("PUT", "/api/settings", patch),
  agents: () => call<AgentStatus>("GET", "/api/agents"),
  remote: () => call<RemoteView>("GET", "/api/remote"),
  pairCode: () => call<PairCode>("POST", "/api/pair/code", {}),
  revokeDevice: (id: string) => call<{ ok: true }>("DELETE", `/api/devices/${encodeURIComponent(id)}`),
  connectAgent: () => call<AgentStatus>("POST", "/api/agents/connect", {}),
  // Settings → MCP servers: your agent's own; a check asks Claude Code for each one's state.
  mcp: () => call<McpView>("GET", "/api/mcp"),
  checkMcp: () => call<McpView>("POST", "/api/mcp/check", {}),
  addMcp: (b: McpAdd) => call<McpView>("POST", "/api/mcp", b),
  removeMcp: (name: string) => call<McpView>("DELETE", `/api/mcp/${encodeURIComponent(name)}`),
  // The first-run page: its state, Retry (GitHub and the agents asked again), and picking your agent.
  setup: () => call<SetupView>("GET", "/api/setup"),
  checkSetup: () => call<SetupView>("POST", "/api/setup/check", {}),
  chooseAgent: (agent: string) => call<SetupView>("POST", "/api/setup", { agent }),
  omarchy: () => call<OmarchyTheme | null>("GET", "/api/omarchy"),
};
