import "../../test/helpers/no-agent.ts";
import { SETTINGS_PARTS } from "../src/settings-parts.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSetting, DEFAULTS, settingDef } from "../../src/settings.ts";
import type {
  ActivityEvent,
  Card,
  PlacedEntry,
  Check,
  Conversation,
  HunkTag,
  JudgeStatus,
  QueueView,
  ReviewHunk,
  ReviewOrder,
  SettingValue,
} from "../../src/types.ts";
import {
  age,
  ago,
  factText,
  clearedText,
  eventText,
  fromName,
  githubTip,
  modelName,
  orgsLine,
  setAiName,
  shortId,
  shortRef,
  snoozeOptions,
  tilde,
  when,
  sizeOf,
  byOf,
} from "../src/format.ts";
import {
  weightText,
  acceleratorOf,
  authProblem,
  DISABLED,
  draftOf,
  hotkeyHelp,
  macKeys,
  judgeStatusText,
  onePause,
  judgeStepText,
  lineOf,
  parseList,
  quietTimes,
  changeAsk,
  SHOWN,
  valueOf,
  type KeyLike,
} from "../src/settingValues.ts";
import { automationOf, beside, pageOf, parseRoute, routeHash, settingsBack, settingsPart, partName, SETTINGS_VIEWS } from "../src/route.ts";
import {
  cardFacts,
  DEFAULT_OPEN,
  groupsOf,
  inboxCount,
  navigable,
  PAGE_GROUPS,
  withoutRows,
  resumeCommand,
  attachCommand,
  says,
  stops,
  treeGuides,
  whereIs,
} from "../src/groups.ts";
import {
  currentFile,
  diffRows,
  drawUpTo,
  inlineAt,
  lineName,
  linesLabel,
  resolvedHead,
  threadsOn,
  pathTree,
  oldFromNew,
  wholeFor,
} from "../src/diffLines.ts";
import { checkDot, checkGroups } from "../src/checks.ts";
import { hashOf } from "../../src/links.ts";
import { bulkMenu, fyiShown, logLine, nextOf, pickRange, pickToggle } from "../src/groups.ts";
import {
  filterOf,
  filterPeople,
  filterRest,
  githubRef,
  kindButtons,
  matches,
  parseFilter,
  shownKind,
  toggleShow,
  withPeople,
} from "../src/filter.ts";
import { afterText, chainLabel, stepGuides, stepOf, toggled, waitingSteps } from "../src/groups.ts";
import { remindTime } from "../src/groups.ts";
import type { WaitingStep } from "../../src/types.ts";
import { isTestPath, onLines, sections, tagTip, traditional, walk } from "../../src/sections.ts";
import { keepDraft, keptDraft } from "../src/drafts.ts";

const card = (id: string, extra: Partial<Card> = {}): Card => {
  const [repo = "", n] = id.split("#");
  return {
    id,
    kind: "pr",
    repo,
    number: Number(n),
    title: `title ${id}`,
    url: "",
    author: "dana",
    author_bot: false,
    by: "dana",
    bucket: "now",
    why: "",
    board: "b",
    boards: ["b"],
    chips: [],
    ci: "green",
    review: "required",
    draft: false,
    created_at: "",
    updated_at: "",
    activity_at: "",
    waiting_since: "",
    new: false,
    pinned: false,
    status: "active",
    snooze_until: null,
    snooze_when: null,
    verdict: null,
    resolved: null,
    resolved_at: null,
    inflight: false,
    ...extra,
  };
};

const queue = (): QueueView => ({
  inquiries: [],
  notes: { due: [], urgent: [], open: [], fyi: [], later: [] },
  sessions: [],
  sections: {
    now: [card("acme/api#1")],
    today: [card("acme/web#2", { author: "priya" })],
    blocked: [],
    later: [card("acme/api#3")],
    fyi: [],
  },
  hidden: [card("acme/api#4")],
  cleared: [card("acme/api#5", { status: "muted" })],
  resolved: [card("acme/api#6", { resolved: "merged", why: "merged" })],
  paused: null,
  stacks: {},
  inbox: { urgent: [card("acme/api#1")], standard: [card("acme/web#2", { author: "priya" })], fyi: [card("acme/api#3")] },
  first_pass: null,
});

test("routes round-trip through the hash", () => {
  assert.deepEqual(parseRoute(""), { name: "queue" });
  assert.deepEqual(parseRoute("#/focus"), { name: "queue" });
  assert.deepEqual(parseRoute("#/settings"), { name: "settings", section: "queue" });
  assert.deepEqual(parseRoute("#/rules"), { name: "settings", section: "rules" });
  assert.equal(routeHash({ name: "settings", section: "rules" }), "#/settings/rules");
  assert.deepEqual(parseRoute(routeHash({ name: "settings", section: "app" })), { name: "settings", section: "app" });
  assert.equal(routeHash({ name: "queue" }), "#/");
  assert.deepEqual(parseRoute("#/settings/"), { name: "settings", section: "queue" });
  assert.deepEqual(parseRoute("#/inflight"), { name: "inflight" });
  assert.equal(routeHash({ name: "inflight" }), "#/inflight");
  assert.deepEqual(parseRoute(routeHash({ name: "archive" })), { name: "archive" });
  assert.equal(routeHash({ name: "note", id: "n4" }), "#/note/n4");
  assert.deepEqual(parseRoute("#/note/n4"), { name: "note", id: "n4" });
  assert.equal(pageOf({ name: "note", id: "n4" }, "archive"), "queue");
  const wide = { roomy: true, crowded: false, folded: false, chat: false, peek: false };
  assert.equal(beside({ ...wide, route: { name: "note", id: "n4" } }), "open", "the list beside it, as a review has");
});

test("the old links still open their pages under the new names: #/later, the FYI page that's gone, is the Inbox, its FYI section", () => {
  assert.deepEqual(parseRoute("#/later"), { name: "queue" });
  assert.deepEqual(parseRoute("#/archive"), { name: "archive" });
  assert.deepEqual(parseRoute("#/waiting"), { name: "blocked" });
});

test("Settings' old section ids land on the part their settings live in now", () => {
  const part = (id: string) => parseRoute(`#/settings/${id}`);
  assert.deepEqual(part("notify"), { name: "settings", section: "queue" });
  assert.deepEqual(part("review"), { name: "settings", section: "github" });
  assert.deepEqual(part("appearance"), { name: "settings", section: "app" });
  assert.deepEqual(part("handoff"), { name: "settings", section: "github" });
  // Rules are still a place of its own, Your policy's old link lands on Agent, and every part's id goes round the hash unchanged.
  assert.deepEqual(part("rules"), { name: "settings", section: "rules" });
  assert.deepEqual(part("policy"), { name: "settings", section: "agent" });
  for (const section of ["github", "agent", "queue", "automations", "app"])
    assert.deepEqual(parseRoute(routeHash({ name: "settings", section })), { name: "settings", section });
  assert.equal(pageOf(part("notify"), "queue"), null);
});

test("Searches and rules is a view inside Settings: it goes back to the part its Edit row is in", () => {
  assert.equal(settingsBack("rules"), "github");
  for (const part of ["github", "agent", "queue", "automations", "app", "policy", "nowhere"]) assert.equal(settingsBack(part), null);
  assert.deepEqual(parseRoute(routeHash({ name: "settings", section: "rules" })), { name: "settings", section: "rules" });
  assert.equal(pageOf({ name: "settings", section: "rules" }, "queue"), null);
  assert.deepEqual(Object.keys(SETTINGS_VIEWS), ["rules"]);
  assert.equal(SETTINGS_VIEWS.rules?.name, "Searches and rules");
});

test("a rule's weight in plain words", () => {
  assert.deepEqual(
    [10, 9, 8, 6, 5, 3, 2, 0].map((w) => weightText(w).replaceAll("\u00a0", " ")),
    [
      "firm, 10 of 10",
      "firm, 9 of 10",
      "strong, 8 of 10",
      "strong, 6 of 10",
      "a lean, 5 of 10",
      "a lean, 3 of 10",
      "a hint, 2 of 10",
      "a hint, 0 of 10",
    ],
  );
});

test("an automation opens as a view inside Settings, from its own link, and goes back to Automations", () => {
  const route = parseRoute("#/settings/automations/warden-issues");
  assert.deepEqual(route, { name: "settings", section: "automations/warden-issues" });
  assert.equal(routeHash(route), "#/settings/automations/warden-issues");
  assert.deepEqual(parseRoute("#/settings/automations/warden-issues/"), route);
  assert.equal(automationOf("automations/warden-issues"), "warden-issues");
  assert.equal(settingsBack("automations/warden-issues"), "automations");
  assert.equal(pageOf(route, "queue"), null);
  // The part itself, and a second step anywhere else, aren't an automation's view.
  for (const section of ["automations", "github", "rules", "github/warden-issues"]) assert.equal(automationOf(section), null);
  assert.equal(settingsBack("github/warden-issues"), null);
  assert.deepEqual(parseRoute("#/settings/automations/a/b"), { name: "queue" });
});

test("Settings' parts are the sidebar's items, each a route: the core's, then the plugins'; old links land on their part", () => {
  assert.deepEqual(
    SETTINGS_PARTS.map((p) => `${p.plugin ? "plugin " : ""}${p.id}`),
    ["queue", "automations", "agent", "usage", "app", "network", "plugin github", "plugin sessions", "plugin mcp"],
  );
  const part = (hash: string) => {
    const r = parseRoute(hash);
    return r.name === "settings" ? settingsPart(r.section) : null;
  };
  // The sidebar's Settings opens the first part; each part's link is its own; an old tab, section or view still lands.
  assert.equal(part("#/settings"), "queue");
  for (const p of SETTINGS_PARTS) assert.equal(part(`#/settings/${p.id}`), p.id);
  assert.equal(part("#/settings/notify"), "queue");
  assert.equal(part("#/settings/tailscale"), "network");
  assert.equal(part("#/settings/lan"), "network");
  assert.equal(part("#/settings/review"), "github");
  assert.equal(part("#/settings/appearance"), "app");
  assert.equal(part("#/settings/rules"), "github");
  assert.equal(part("#/rules"), "github");
  assert.equal(part("#/settings/policy"), "agent");
  assert.equal(part("#/settings/criteria"), "automations");
  assert.equal(part("#/settings/automations/warden-issues"), "automations");
  // A plugin's own automation opens from its plugin's part and goes back to it.
  const builtIn = parseRoute("#/settings/automations/github.pick-reviewer");
  assert.deepEqual(builtIn, { name: "settings", section: "automations/github.pick-reviewer" });
  assert.equal(routeHash(builtIn), "#/settings/automations/github.pick-reviewer");
  assert.equal(automationOf("automations/github.pick-reviewer"), "github.pick-reviewer");
  assert.equal(settingsBack("automations/github.pick-reviewer"), "github");
  assert.equal(settingsBack("automations"), null); // a part, not a view: Esc goes to the Inbox
  // The page head names the part.
  assert.deepEqual(["queue", "agent", "automations", "app", "network", "github"].map(partName), [
    "Inbox and notifications",
    "Agent",
    "Automations",
    "This device",
    "Network",
    "GitHub",
  ]);
});

test("a permalink's route names its item, and an issue opens in place on the page and group that list it", () => {
  // The route the desktop app sends a link to, as src/links.ts writes it.
  assert.deepEqual(parseRoute(hashOf({ item: "acme/api#7" })), { name: "item", id: "acme/api#7" });
  assert.equal(routeHash({ name: "item", id: "acme/api#7" }), "#/item/acme%2Fapi%237");
  assert.equal(pageOf({ name: "item", id: "acme/api#7" }, "archive"), "queue");
  // A question's link goes straight to its page.
  assert.deepEqual(parseRoute(hashOf({ question: "1c0ffee2" })), { name: "inquiry", id: "1c0ffee2" });
  const ses = { name: "session", id: "session:5f1c2a90-7d3e" } as const;
  assert.equal(routeHash(ses), "#/session/session%3A5f1c2a90-7d3e");
  assert.deepEqual(parseRoute(routeHash(ses)), ses);
  // A review document's, to its page, on the Inbox.
  assert.deepEqual(parseRoute(hashOf({ doc: "0123456789abcdef" })), { name: "doc", id: "0123456789abcdef" });
  assert.equal(pageOf({ name: "doc", id: "0123456789abcdef" }, "archive"), "queue");
  const q = queue();
  q.inbox.standard.push(...Array.from({ length: 12 }, (_, i) => card(`acme/web#${30 + i}`, { kind: "issue" })));
  assert.deepEqual(whereIs(q, "acme/web#41"), { page: "queue", group: "standard" }, "past Standard's fold");
  assert.deepEqual(whereIs(q, "acme/api#3"), { page: "queue", group: "fyi" }, "what was sorted away is the Inbox's FYI");
  // What the FYI page listed besides: hidden, snoozed and muted, now in the Archive, each its own group.
  assert.deepEqual(whereIs(q, "acme/api#4"), { page: "archive", group: "hidden" });
  assert.deepEqual(whereIs(q, "acme/api#5"), { page: "archive", group: "cleared" });
  assert.deepEqual(whereIs(q, "acme/api#6"), { page: "archive", group: "archive" });
  assert.equal(whereIs(q, "acme/api#99"), null);
});

test("Copy resume command resumes a run's session in the automations folder beside settings.json", () => {
  const id = "8a2d0c4b-77e1-4f2a-b0c3-5d9e1f6a2b44";
  assert.equal(resumeCommand("/Users/me/.inbox/settings.json", id), `cd /Users/me/.inbox/automations && claude --resume ${id}`);
  // The mock says it isn't a file; DESK_HOME can be anywhere, spaces and all.
  assert.equal(
    resumeCommand("/Users/me/.inbox/settings.json (mock, in memory)", id),
    `cd /Users/me/.inbox/automations && claude --resume ${id}`,
  );
  assert.equal(resumeCommand("/tmp/my desk/settings.json", id), `cd '/tmp/my desk/automations' && claude --resume ${id}`);
  assert.equal(
    resumeCommand("/Users/me/.inbox/settings.json", id, "codex"),
    `cd /Users/me/.inbox/automations && codex resume ${id}`,
    "a Codex run's",
  );
  assert.equal(
    resumeCommand("/Users/me/.inbox/settings.json", "ses_e3686c48"),
    "cd /Users/me/.inbox/automations && claude --resume ses_e3686c48",
  );
  assert.equal(
    resumeCommand("/Users/me/.inbox/settings.json", "ses_e3686c48", "opencode"),
    "cd /Users/me/.inbox/automations && opencode --session ses_e3686c48",
    "an OpenCode run's",
  );
  assert.deepEqual(
    [attachCommand("c0ffee01", "Claude"), attachCommand(id, "Codex"), attachCommand("ses_e3686c48", "OpenCode")],
    ["claude attach c0ffee01", `codex resume ${id}`, "opencode --session ses_e3686c48"],
  );
  assert.equal(resumeCommand("/tmp/it's/settings.json", id), String.raw`cd '/tmp/it'\''s/automations' && claude --resume ${id}`);
  assert.equal(
    resumeCommand(String.raw`C:\Users\me\.inbox\settings.json`, id),
    String.raw`cd C:\Users\me\.inbox\automations && claude --resume ${id}`,
  );
  assert.equal(
    resumeCommand(String.raw`C:\Users\Jo Smith\.inbox\settings.json`, id),
    String.raw`cd "C:\Users\Jo Smith\.inbox\automations" && claude --resume ${id}`,
  );
});

test("Searches and rules' row says where each org's items start, the catch-all's as everything else, whatever it's called", () => {
  const o = (org: string, space: string | null) => ({ org, space });
  assert.equal(orgsLine([], "Personal"), null);
  assert.equal(orgsLine([o("acme", "Work"), o("me", "Personal")], "Personal"), "acme goes to Work, everything else to Personal.");
  assert.equal(
    orgsLine([o("acme", "Work"), o("getsentry", "Work"), o("me", "Personal"), o("sentry-ops", "Ops")], "Personal"),
    "acme and getsentry go to Work, sentry-ops to Ops, everything else to Personal.",
  );
  assert.equal(orgsLine([o("acme", "Work"), o("me", "Home")], "Home"), "acme goes to Work, everything else to Home.");
  assert.equal(orgsLine([o("a", "Work"), o("b", "Work"), o("c", "Work")], null), "a, b and c go to Work.");
  assert.equal(orgsLine([o("me", "Personal"), o("friend", "Personal")], "Personal"), "Everything goes to Personal.");
  assert.equal(orgsLine([o("acme", "Work"), o("me", null)], null), "acme goes to Work, me is in no space.");
});

test("GitHub's status row's tooltip has your teams and the rate limit, only what's known", () => {
  const reset_at = new Date(Date.now() + 3_600_000).toISOString();
  assert.equal(githubTip({ teams: [], rate_limit: null }), "");
  assert.equal(githubTip({ teams: ["backend", "ml-team"], rate_limit: null }), "Your teams: @backend, @ml-team.");
  assert.equal(githubTip({ teams: [], rate_limit: { remaining: 870, reset_at } }), `870 GitHub requests left until ${when(reset_at)}.`);
  assert.equal(
    githubTip({ teams: ["backend"], rate_limit: { remaining: 12, reset_at } }),
    `Your teams: @backend. 12 GitHub requests left until ${when(reset_at)}.`,
  );
});

test("Settings draws a row only where it does something, and greys quiet hours while notifications are off", () => {
  const values = (set: Record<string, SettingValue> = {}): Record<string, SettingValue> => ({
    ...(DEFAULTS as unknown as Record<string, SettingValue>),
    ...set,
  });
  const drawn = (key: string, v: Record<string, SettingValue>, app?: { platform: string }) => SHOWN[key]?.(v, app) ?? true;
  const APP = ["app.hotkey", "app.open_at_login", "app.menu_bar_count", "app.source"];
  // In a browser This device holds only the theme; in the app all its rows, the menu bar's count only on macOS.
  for (const k of APP) assert.equal(drawn(k, values()), false, k);
  for (const k of APP) assert.equal(drawn(k, values(), { platform: "darwin" }), true, k);
  for (const platform of ["linux", "win32"]) {
    assert.equal(drawn("app.menu_bar_count", values(), { platform }), false);
    for (const k of APP.filter((x) => x !== "app.menu_bar_count")) assert.equal(drawn(k, values(), { platform }), true, k);
  }
  assert.equal(drawn("agent.coordinator_bypass", values()), true);
  assert.equal(drawn("agent.coordinator_bypass", values({ "agent.coordinator": false })), false);
  assert.equal(drawn("queue.quiet_days", values()), true);
  const greyed = (key: string, v: Record<string, SettingValue>) => DISABLED[key]?.(v) ?? false;
  assert.equal(greyed("notify.quiet", values()), false);
  assert.equal(greyed("notify.quiet", values({ "notify.enabled": false })), true);
  assert.equal(greyed("notify.enabled", values({ "notify.enabled": false })), false);
  // Every key they name is a setting, so a renamed one can't slip out of them unseen.
  for (const k of [...Object.keys(SHOWN), ...Object.keys(DISABLED)]) assert.ok(settingDef(k), k);
});

test("the page the sidebar marks: a review's is where it was opened from, a question's the Inbox, Settings none", () => {
  assert.equal(pageOf({ name: "queue" }, "archive"), "queue");
  assert.equal(pageOf({ name: "inquiry", id: "q1" }, "archive"), "queue");
  assert.equal(pageOf({ name: "session", id: "session:s1" }, "archive"), "queue");
  assert.equal(pageOf({ name: "review", id: "acme/api#1" }, "archive"), "archive");
  assert.equal(pageOf({ name: "blocked" }, "queue"), "blocked");
  assert.equal(pageOf({ name: "settings", section: "github" }, "queue"), null);
});

test("the list beside a review or a question: from 1160px, folded by you or by the chat under 1600px, unless you opened it", () => {
  const review = { name: "review", id: "acme/api#1" } as const;
  const at = (o: Partial<Parameters<typeof beside>[0]>) =>
    beside({ route: review, roomy: true, crowded: false, folded: false, chat: false, peek: false, ...o });
  assert.equal(at({}), "open");
  assert.equal(at({ route: { name: "inquiry", id: "q1" } }), "open");
  assert.equal(at({ route: { name: "queue" } }), null);
  assert.equal(at({ route: { name: "session", id: "session:s1" } }), null, "a session's page has the window to itself");
  assert.equal(at({ route: { name: "settings", section: "github" } }), null);
  assert.equal(at({ roomy: false }), null);
  assert.equal(at({ roomy: false, folded: true }), null); // no rail either
  assert.equal(at({ folded: true }), "rail");
  assert.equal(at({ chat: true }), "open"); // 1600px and wider: room for both
  assert.equal(at({ chat: true, crowded: true }), "rail");
  assert.equal(at({ chat: true, crowded: true, peek: true }), "open");
  assert.equal(at({ crowded: true }), "open");
  assert.equal(at({ folded: true, chat: true, crowded: true, peek: true }), "rail");
});

test("the Inbox counts what's on it, the agents' questions and the sessions that need you", () => {
  const q = queue();
  assert.equal(inboxCount(q), 2);
  q.inquiries = [{ id: "q1" } as QueueView["inquiries"][number]];
  assert.equal(inboxCount(q), 3);
  // A row you acted on and a question you answered leave the count at once.
  assert.equal(inboxCount(q, new Set([q.inbox.urgent[0]!.id]), new Set(["q1"])), 1);
  // A session that needs you counts; one you marked done, or are taking off, doesn't.
  const session = (id: string, status: QueueView["sessions"][number]["status"]) => ({ id, status }) as QueueView["sessions"][number];
  q.sessions = [session("session:a", "active"), session("session:b", "done")];
  assert.equal(inboxCount(q), 4);
  assert.equal(inboxCount(q, new Set(["session:a"])), 3);
});

test("settings fields: text to value and back", () => {
  const def = (key: string) => settingDef(key)!;
  assert.deepEqual(parseList(" a \n\n b\n"), ["a", "b"]);
  assert.deepEqual(valueOf(def("github.bots"), "acme-junior\n  ci-helper \n"), ["acme-junior", "ci-helper"]);
  assert.equal(draftOf(["a", "b"]), "a\nb");
  assert.equal(draftOf([]), "");
  assert.equal(valueOf(def("github.poll_seconds"), " 120 "), 120);
  // Blank or junk numbers go to the server as null so it can say why.
  assert.equal(JSON.stringify(valueOf(def("github.poll_seconds"), "")), "null");
  assert.equal(JSON.stringify(valueOf(def("github.poll_seconds"), "1e")), "null");
  assert.equal(valueOf(def("notify.quiet"), " 19:00-09:00 "), "19:00-09:00");
  assert.equal(valueOf(def("handoff.prompt"), "line one\n  indented\n"), "line one\n  indented\n");
  assert.equal(draftOf(90), "90");
});

test("quiet hours read as two times, off as none, and the times saved back are the string checkSetting takes", () => {
  assert.deepEqual(quietTimes("19:00-09:00"), ["19:00", "09:00"]);
  assert.deepEqual(quietTimes(" 9:30-17:05 "), ["09:30", "17:05"]); // a field takes "09:30", not the "9:30" the pattern allows
  assert.equal(quietTimes(""), null);
  assert.equal(quietTimes("evenings"), null);
  assert.equal(checkSetting("notify.quiet", quietTimes("9:30-17:05")!.join("-")), null);
  assert.equal(checkSetting("notify.quiet", ""), null); // off
});

test("the shortcut's line: off, working from any app, or why the app couldn't take it", () => {
  const ok = { accelerator: "Control+Alt+D", ok: true };
  assert.deepEqual(hotkeyHelp("", null), { text: "Off.", bad: false });
  assert.deepEqual(hotkeyHelp("", ok), { text: "Off.", bad: false }, "what's saved, before the app lets go of the old one");
  assert.equal(hotkeyHelp("Control+Alt+D", null), null, "the app hasn't answered: the setting's own help");
  assert.equal(hotkeyHelp("Alt+K", ok), null, "the app hasn't taken the new one yet");
  assert.deepEqual(hotkeyHelp("Control+Alt+D", ok), { text: "Works from any app.", bad: false });
  assert.deepEqual(hotkeyHelp("Control+Alt+D", { ...ok, ok: false, error: "another app has this shortcut" }), {
    text: "Couldn't use Control+Alt+D: another app has this shortcut.",
    bad: true,
  });
  assert.deepEqual(hotkeyHelp("Control+Alt+D", { ...ok, ok: false }), {
    text: "Couldn't use Control+Alt+D: another app has it.",
    bad: true,
  });
  // On a Mac, in its words.
  assert.deepEqual(hotkeyHelp("Control+Alt+D", { ...ok, ok: false }, true), {
    text: "Couldn't use Control+Option+D: another app has it.",
    bad: true,
  });
  assert.equal(macKeys("Control+Alt+D"), "Control+Option+D");
  assert.equal(macKeys("CommandOrControl+Shift+K"), "Command+Shift+K");
  assert.equal(macKeys("CmdOrCtrl+Ctrl+Alt+Space"), "Command+Control+Option+Space");
  assert.equal(macKeys(""), "");
});

test("a key combo becomes an Electron accelerator", () => {
  const k = (code: string, mods: Partial<KeyLike> = {}): KeyLike => ({
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });
  // On a Mac in its words, which Electron takes too; elsewhere Alt and Super.
  assert.equal(acceleratorOf(k("KeyD", { ctrlKey: true, altKey: true }), true), "Control+Option+D");
  assert.equal(acceleratorOf(k("KeyD", { ctrlKey: true, altKey: true }), false), "Control+Alt+D");
  assert.equal(acceleratorOf(k("KeyK", { metaKey: true, shiftKey: true }), true), "Command+Shift+K");
  assert.equal(acceleratorOf(k("KeyK", { metaKey: true }), false), "Super+K");
  assert.equal(acceleratorOf(k("Digit1", { altKey: true }), true), "Option+1");
  assert.equal(acceleratorOf(k("F12", { ctrlKey: true }), true), "Control+F12");
  assert.equal(acceleratorOf(k("Space", { ctrlKey: true, shiftKey: true }), true), "Control+Shift+Space");
  assert.equal(acceleratorOf(k("ArrowUp", { altKey: true }), false), "Alt+Up");
  assert.equal(acceleratorOf(k("Slash", { metaKey: true }), true), "Command+/");
  // Not yet a combo: only modifiers, no modifier, Shift alone, or a key Electron can't take.
  assert.equal(acceleratorOf(k("ControlLeft", { ctrlKey: true }), true), null);
  assert.equal(acceleratorOf(k("KeyD"), true), null);
  assert.equal(acceleratorOf(k("KeyD", { shiftKey: true }), true), null);
  assert.equal(acceleratorOf(k("F25", { ctrlKey: true }), true), null);
  assert.equal(acceleratorOf(k("Numpad1", { ctrlKey: true }), true), null);
  // Whatever it builds, the server's pattern accepts.
  const re = new RegExp(settingDef("app.hotkey")!.pattern!);
  for (const a of ["Control+Option+D", "Control+Alt+D", "Command+Shift+K", "Control+Shift+Space", "Alt+Up", "Command+/", "Control+F12"])
    assert.ok(re.test(a), a);
});

test("auth problems are told apart from other GitHub errors", () => {
  assert.ok(authProblem("GitHub rejected the token (HTTP 401): run `gh auth login`"));
  assert.ok(authProblem("no GitHub token: set GITHUB_TOKEN or run `gh auth login` (exit 1)"));
  assert.ok(!authProblem("GitHub HTTP 502"));
  assert.ok(!authProblem("1 search(es) failed: author not found"));
});

const archive = (gs: ReturnType<typeof groupsOf>) => gs.filter((g) => g.key === "archive");
const archived = (gs: ReturnType<typeof groupsOf>) => gs.filter((g) => PAGE_GROUPS.archive.includes(g.key));
const main = (gs: ReturnType<typeof groupsOf>) => gs.filter((g) => PAGE_GROUPS.queue.includes(g.key));

test("the Inbox is its sections as the desk sent them: Urgent, Standard and FYI, each in its order", () => {
  const q = queue();
  q.inbox = {
    urgent: [card("acme/web#19", { section: "urgent", reason: "Handed back" }), card("acme/api#21", { section: "urgent" })],
    standard: [card("acme/api#23"), card("acme/api#22")],
    fyi: [card("acme/web#24")],
  };
  assert.deepEqual(PAGE_GROUPS.queue, ["urgent", "standard", "fyi"]);
  const gs = main(groupsOf(q, DEFAULT_OPEN, ""));
  assert.deepEqual(
    gs.map((g) => [g.label, g.open, g.cards.map((c) => c.id)]),
    [
      ["Urgent", true, ["acme/web#19", "acme/api#21"]],
      ["Standard", true, ["acme/api#23", "acme/api#22"]],
      ["FYI", true, ["acme/web#24"]],
    ],
  );
  // ⌘[ and ⌘] walk them in that order.
  assert.deepEqual(
    navigable(gs, new Set()).map((c) => c.id),
    ["acme/web#19", "acme/api#21", "acme/api#23", "acme/api#22", "acme/web#24"],
  );
});

test("#/waiting still opens Blocked, at #/blocked", () => {
  assert.deepEqual(parseRoute("#/blocked"), { name: "blocked" });
  assert.deepEqual(parseRoute("#/waiting"), { name: "blocked" });
  assert.equal(routeHash({ name: "blocked" }), "#/blocked");
});

test("Blocked is one group from sections.blocked, open, in the desk's order; acting on a row takes it off", () => {
  const q = queue();
  const first = card("acme/billing#1", { bucket: "blocked", why: "blocked by api#9, which waits on a review from kai" });
  q.sections.blocked = [first, card("acme/billing#2", { bucket: "blocked", why: "blocked by api#9" })];
  assert.deepEqual(PAGE_GROUPS.blocked, ["blocked"]);
  const g = groupsOf(q, DEFAULT_OPEN, "").filter((x) => PAGE_GROUPS.blocked.includes(x.key));
  assert.deepEqual(
    g.map((x) => [x.key, x.label, x.open, x.variant, x.cards.map((c) => [c.id, c.why])]),
    [
      [
        "blocked",
        "Blocked",
        true,
        "blocked",
        [
          ["acme/billing#1", "blocked by api#9, which waits on a review from kai"],
          ["acme/billing#2", "blocked by api#9"],
        ],
      ],
    ],
  );
  assert.deepEqual(
    withoutRows(q, new Set(["acme/billing#1"])).sections.blocked.map((c) => c.id),
    ["acme/billing#2"],
    "done on it takes it off, as on Later: it comes back when what it waits on merges",
  );
  assert.ok(!navigable(main(groupsOf(q, DEFAULT_OPEN, "")), new Set()).some((c) => c.bucket === "blocked"), "not on the main page");
});

test("the Inbox and the Archive are pages of their own: the Inbox's sections open with it, the Archive's own group too, the rest when asked; filtering opens matches", () => {
  const groups = groupsOf(queue(), DEFAULT_OPEN, "");
  assert.deepEqual(
    groups.map((g) => [g.key, g.open, g.total]),
    [
      ["urgent", true, 1],
      ["standard", true, 1],
      ["fyi", true, 1],
      ["archive", true, 1],
      ["cleared", false, 1],
      ["hidden", false, 1],
      ["blocked", true, 0],
    ],
  );
  assert.deepEqual(PAGE_GROUPS.archive, ["archive", "cleared", "hidden"]);
  assert.equal(groups.find((g) => g.key === "archive")?.variant, "archive");
  assert.deepEqual(
    navigable(archive(groups), new Set()).map((c) => c.id),
    ["acme/api#6"],
    "what resolved is in the Archive",
  );
  assert.deepEqual(
    navigable(main(groups), new Set()).map((c) => c.id),
    ["acme/api#1", "acme/web#2", "acme/api#3"],
  );
  assert.deepEqual(
    navigable(main(groups), new Set(["acme/api#1"])).map((c) => c.id),
    ["acme/web#2", "acme/api#3"],
  );
  assert.deepEqual(
    navigable(archived(groupsOf(queue(), { ...DEFAULT_OPEN, cleared: true }, "")), new Set()).map((c) => c.id),
    ["acme/api#6", "acme/api#5"],
  );

  const filtered = groupsOf(queue(), DEFAULT_OPEN, "api#5");
  assert.deepEqual(
    navigable(archived(filtered), new Set()).map((c) => c.id),
    ["acme/api#5"],
  );
  assert.deepEqual(navigable(main(filtered), new Set()), []);
  // Opened by the filter, not by you: the toggle is off-limits until the filter clears.
  assert.deepEqual([filtered.find((g) => g.key === "cleared")?.open, filtered.find((g) => g.key === "cleared")?.forced], [true, true]);
  assert.equal(groupsOf(queue(), { ...DEFAULT_OPEN, cleared: true }, "api#5").find((g) => g.key === "cleared")?.forced, false);
  assert.deepEqual(
    navigable(groupsOf(queue(), DEFAULT_OPEN, "PRIYA"), new Set()).map((c) => c.id),
    ["acme/web#2"],
  );
  assert.deepEqual(groupsOf(null, DEFAULT_OPEN, ""), []);
});

test("every row of each section shows, Urgent before Standard: the cursor stops on each", () => {
  const standard = ["acme/web#10", "acme/web#11", "acme/web#12", "acme/web#13", "acme/web#14", "acme/web#15"].map((id) =>
    card(id, { bucket: "today", author: id }),
  );
  const urgent = ["acme/api#1", "acme/api#2", "acme/api#7", "acme/api#8", "acme/api#9"].map((id) => card(id));
  const v = { ...queue(), inbox: { urgent, standard, fyi: [] } };
  const t = (g: ReturnType<typeof groupsOf>) => g.find((x) => x.key === "standard")!;
  const all = groupsOf(v, DEFAULT_OPEN, "");
  assert.deepEqual(
    [t(all).cards.map((c) => c.id), t(all).total],
    [standard.map((c) => c.id), 6],
    "as the desk sent them: it orders them, the page only shows them",
  );
  assert.deepEqual(
    stops(main(all), new Set()),
    [...urgent, ...standard].map((c) => c.id),
  );
  assert.deepEqual(
    t(groupsOf(v, DEFAULT_OPEN, "web#1")).cards.map((c) => c.id),
    standard.map((c) => c.id),
    "every match shows while filtering",
  );
});

test("the selected card's facts leave out what the card already says", () => {
  const pr = card("acme/api#1", {
    chips: ["CI red", "conflict", "3 unresolved", "+62 −7"],
    ci: "red",
    preflight: { state: "ready", risk: "medium", notes: 5 },
    demoted: "3 from B are urgent already",
  });
  // Problems and size are on every card, so the facts skip them.
  assert.deepEqual(cardFacts(pr, "me"), [
    "by dana",
    "3 unresolved threads",
    "medium risk",
    "5 notes on the changes",
    "3 from B are urgent already",
  ]);
  // A sorted-away row shows its note already.
  assert.ok(!cardFacts(pr, "me", true).includes("3 from B are urgent already"));
  const { demoted: _demoted, ...kept } = pr;
  const { preflight: _preflight, ...bare } = kept;
  assert.ok(says("conflicts with main", "merge conflict"));
  assert.ok(!says("asked you directly", "merge conflict"));
  // A rule's why in its own words says the same problem: a sorted-away row shows it once.
  assert.ok(says("merge conflict", "conflicts with main"));
  assert.ok(says("red CI on main", "CI failing"));
  assert.ok(says("CI failing", "CI went red"));
  assert.ok(says("new commits after you requested changes", "changes requested"));
  assert.ok(says("has 2 approvals", "approved"));
  assert.ok(!says("CI failing", "CI passing"));
  assert.ok(!says("waiting on reviewers", "optional check failing"));
  assert.ok(!says("required by CODEOWNERS", "CI failing"));
  assert.deepEqual(cardFacts({ ...kept, why: "3 unresolved threads", author: "me" }, "me"), ["medium risk", "5 notes on the changes"]);
  assert.deepEqual(
    cardFacts(
      {
        ...kept,
        chips: ["1 unresolved", "approved"],
        ci: "green",
        preflight: { state: "stale", risk: "high", notes: 2 },
      },
      "me",
    ),
    ["by dana", "CI passing", "approved", "1 unresolved thread"],
  );
  assert.deepEqual(cardFacts({ ...bare, chips: ["draft"], ci: "pending" }, "me"), ["by dana", "CI running", "draft"]);
  assert.deepEqual(cardFacts(card("acme/api#2", { kind: "issue", ci: "none", author: "nina" }), "me"), ["by nina"]);
  // A team-only ask says so when the why doesn't; "approved and green" already says CI passes; the coordinator says why.
  assert.deepEqual(
    cardFacts(card("acme/api#3", { why: "close collaborator", team_ask: "CODEOWNERS ping to @ml-team", ci: "green" }), "me"),
    ["by dana", "CODEOWNERS ping to @ml-team", "CI passing"],
  );
  assert.ok(
    !cardFacts(card("acme/api#4", { why: "CODEOWNERS ping to @ml-team", team_ask: "CODEOWNERS ping to @ml-team" }), "me").some((f) =>
      f.includes("@"),
    ),
  );
  assert.deepEqual(
    cardFacts(card("acme/api#5", { author: "me", why: "approved and green: merge it", ci: "green", chips: ["approved"] }), "me"),
    [],
  );
  // Who placed it, before any demotion: the why is a hard rule's, Claude's, or the rule's until Claude answers.
  assert.deepEqual(cardFacts({ ...pr, placed_by: "claude" }, "me").slice(-2), ["sorted by Claude", "3 from B are urgent already"]);
  assert.deepEqual(cardFacts(card("acme/api#7", { ci: "none", placed_by: "hard" }), "me"), ["by dana", "placed by a hard rule"]);
  assert.deepEqual(cardFacts(card("acme/api#8", { ci: "none", placed_by: "pending" }), "me"), ["by dana", "not sorted by Claude yet"]);
});

test("the file you're in: the last whose top passed the line, and the last file at the page's end", () => {
  assert.equal(currentFile([-900, -200, 60, 400, 700], 96), 2);
  assert.equal(currentFile([120, 400], 96), 0, "nothing past the line yet: the first");
  // Scrolled to the end, short last files never reach the line.
  assert.equal(currentFile([-900, -200, 60, 400, 700], 96, true), 4);
  assert.equal(currentFile([], 96, true), 0);
});

test("the review reads in the desk's order: a file's hunks next to each other at one level are one section", () => {
  const hunk = (id: string, path: string, level: ReviewHunk["level"], why: string | null, notes: number[] = []): ReviewHunk => ({
    id,
    path,
    file: path === "a.ts" ? 0 : 1,
    header: "@@ -1,3 +1,4 @@",
    patch: "@@ -1,3 +1,4 @@\n+x",
    mark: `m-${id}`,
    additions: 1,
    deletions: 0,
    level,
    rank: null,
    why,
    notes,
  });
  const ranked: ReviewOrder = {
    ranked: true,
    chunks: [
      hunk("h3", "b.ts", "look", "unchecked input", [1]),
      hunk("h1", "a.ts", "skim", "rename"),
      hunk("h2", "a.ts", "skim", "rename"),
    ],
    unread: [hunk("h5", "b.ts", "unread", "its file was too long to read whole")],
    skipped: [hunk("h6", "b.ts", "skip", null)],
    rest: [
      { path: "a.lock", file: 0, why: "lockfile or generated", hunks: [hunk("h4", "a.lock", "skip", null)], notes: [], mark: "m-a.lock" },
    ],
    notes: [1, 0],
  };
  const { list, rest } = sections(ranked);
  assert.deepEqual(
    list.map((s) => [s.path, s.level, s.hunks.map((h) => h.id), s.notes]),
    [
      ["b.ts", "look", ["h3"], [1]],
      ["a.ts", "skim", ["h1", "h2"], []],
      ["b.ts", "unread", ["h5"], []],
      ["b.ts", "skip", ["h6"], []],
      ["a.lock", "skip", ["h4"], []],
    ],
  );
  assert.equal(rest, 4, "what Claude left out is in view; the fold starts at what the desk folds");
  // Without a ranking: file by file, and a file with no text diff is no fold of its own.
  const plain = sections({
    ranked: false,
    chunks: [hunk("h1", "a.ts", null, null, [0]), hunk("h2", "a.ts", null, null), hunk("h3", "b.ts", null, null)],
    unread: [],
    skipped: [],
    rest: [{ path: "logo.png", file: 2, why: "no text diff: binary or too large", hunks: [], notes: [2], mark: "m-logo.png" }],
    notes: [0, 2],
  });
  assert.deepEqual(
    plain.list.map((s) => [s.path, s.level, s.hunks.length, s.notes, s.marks]),
    [
      ["a.ts", null, 2, [0], ["m-h1", "m-h2"]],
      ["b.ts", null, 1, [], ["m-h3"]],
      ["logo.png", null, 0, [2], ["m-logo.png"]],
    ],
    "marking a section viewed marks its hunks, or a file with none by its own mark",
  );
  assert.deepEqual(
    list.map((s) => s.marks),
    [["m-h3"], ["m-h1", "m-h2"], ["m-h5"], ["m-h6"], ["m-h4"]],
  );
});

test("the walk-through is one list: each step's sections, then what no step covers, then the desk's fold, every hunk once", () => {
  const hunk = (id: string, path: string, level: ReviewHunk["level"]): ReviewHunk => ({
    id,
    path,
    file: path === "a.ts" ? 0 : 1,
    header: "@@ -1,3 +1,4 @@",
    patch: "@@ -1,3 +1,4 @@\n+x",
    mark: `m-${id}`,
    additions: 1,
    deletions: 0,
    level,
    rank: null,
    why: null,
    notes: [],
  });
  const [h1, h2, h3, h5, h6] = [
    hunk("h1", "a.ts", "skim"),
    hunk("h2", "a.ts", "skim"),
    hunk("h3", "b.ts", "look"),
    hunk("h5", "b.ts", "unread"),
    hunk("h6", "b.ts", "skim"),
  ];
  const o: ReviewOrder = {
    ranked: true,
    chunks: [h3, h1, h2, h6],
    unread: [h5],
    skipped: [],
    rest: [{ path: "a.lock", file: 0, why: "lockfile or generated", hunks: [hunk("h4", "a.lock", "skip")], notes: [], mark: "m-a.lock" }],
    notes: [],
    steps: [
      { title: "The type", body: "b", check: "c", hunks: [h1, h2, h3] },
      { title: "Its callers", body: "", check: "", hunks: [h6] },
    ],
    beyond: [h5],
  };
  const w = walk(o);
  assert.deepEqual(
    w.list.map((s) => [s.path, s.level, s.hunks.map((h) => h.id)]),
    [
      ["a.ts", "skim", ["h1", "h2"]],
      ["b.ts", "look", ["h3"]],
      ["b.ts", "skim", ["h6"]],
      ["b.ts", "unread", ["h5"]],
      ["a.lock", "skip", ["h4"]],
    ],
    "a step's sections never merge into the next step's",
  );
  assert.deepEqual(
    w.steps.map((st) => [st.at, st.title]),
    [
      [0, "The type"],
      [2, "Its callers"],
    ],
  );
  assert.deepEqual([w.beyond, w.rest], [3, 4]);
  assert.equal(new Set(w.list.map((s) => s.key)).size, w.list.length, "keys stay unique");
  assert.deepEqual(
    w.list.flatMap((s) => s.hunks.map((h) => h.id)).toSorted(),
    sections(o)
      .list.flatMap((s) => s.hunks.map((h) => h.id))
      .toSorted(),
  );
});

test("Code changes is every file in the PR's order, all its hunks in diff order, then the desk's fold", () => {
  const hunk = (id: string, path: string, file: number, level: ReviewHunk["level"]): ReviewHunk => ({
    id,
    path,
    file,
    header: "@@ -1,3 +1,4 @@",
    patch: "@@ -1,3 +1,4 @@\n+x",
    mark: `m-${id}`,
    additions: 1,
    deletions: 0,
    level,
    rank: null,
    why: "w",
    notes: id === "h3" ? [0] : [],
  });
  const o: ReviewOrder = {
    ranked: true,
    chunks: [hunk("h3", "b.ts", 1, "look"), hunk("h2", "a.ts", 0, "skim")],
    unread: [hunk("h4", "b.ts", 1, "unread")],
    skipped: [hunk("h1", "a.ts", 0, "skip")],
    rest: [
      { path: "c.lock", file: 2, why: "lockfile or generated", hunks: [hunk("h5", "c.lock", 2, "skip")], notes: [], mark: "m-c.lock" },
    ],
    notes: [0],
  };
  const t = traditional(o);
  assert.deepEqual(
    t.list.map((s) => [s.path, s.level, s.hunks.map((h) => h.id), s.notes, s.marks]),
    [
      ["a.ts", null, ["h1", "h2"], [], ["m-h1", "m-h2"]],
      ["b.ts", null, ["h3", "h4"], [0], ["m-h3", "m-h4"]],
      ["c.lock", "skip", ["h5"], [], ["m-h5"]],
    ],
  );
  assert.equal(t.rest, 2);
});

test("your tags: hunks with different tags never share a section, and a file in Code changes shows only what all its hunks have", () => {
  const TYPES: HunkTag = { id: "types-only", name: "Types only", bg: "#e6f4ea", fg: "#176847", by: "review" };
  const COMMENTS: HunkTag = { id: "comments-only", name: "Comments only", by: "rule" };
  const hunk = (id: string, tags?: ReviewHunk["tags"]): ReviewHunk => ({
    id,
    path: "a.ts",
    file: 0,
    header: "@@ -1,3 +1,4 @@",
    patch: "@@ -1,3 +1,4 @@\n+x",
    mark: `m-${id}`,
    additions: 1,
    deletions: 0,
    level: "skim",
    rank: null,
    why: "w",
    notes: [],
    ...(tags && { tags }),
  });
  const o: ReviewOrder = {
    ranked: true,
    chunks: [hunk("h1", [TYPES]), hunk("h2", [TYPES]), hunk("h3", [TYPES, COMMENTS]), hunk("h4")],
    unread: [],
    skipped: [],
    rest: [],
    notes: [],
  };
  const tagsOf = (list: { hunks: ReviewHunk[]; tags: NonNullable<ReviewHunk["tags"]> }[]) =>
    list.map((s) => [s.hunks.map((h) => h.id), s.tags.map((t) => t.id)]);
  assert.deepEqual(tagsOf(sections(o).list), [
    [["h1", "h2"], ["types-only"]],
    [["h3"], ["types-only", "comments-only"]],
    [["h4"], []],
  ]);
  assert.deepEqual(tagsOf(traditional(o).list), [[["h1", "h2", "h3", "h4"], []]], "h4 has none: the file doesn't");
  assert.deepEqual(tagsOf(traditional({ ...o, chunks: o.chunks.slice(0, 3) }).list), [[["h1", "h2", "h3"], ["types-only"]]]);
  assert.equal(tagTip(TYPES), "Types only · the AI review");
  assert.equal(tagTip(COMMENTS), "Comments only · your rule");
});

test("test files are told apart from the code they test", () => {
  for (const p of [
    "test/review.test.ts",
    "web/test/view.test.ts",
    "src/__tests__/a.ts",
    "pkg/foo_test.go",
    "tests/test_api.py",
    "a.spec.tsx",
    "spec/models/user_spec.rb",
  ])
    assert.equal(isTestPath(p), true, p);
  for (const p of ["src/review.ts", "src/testing.ts", "contest/a.ts", "src/latest.ts", "docs/testing-guide.md"])
    assert.equal(isTestPath(p), false, p);
});

test("a note on a hunk's lines goes on the diff; one on none of them is about the whole file", () => {
  const h = [{ header: "@@ -10,3 +12,5 @@ function plan()" }];
  assert.equal(onLines(h, { side: "new", line: 12 }), true);
  assert.equal(onLines(h, { side: "new", line: 16 }), true);
  assert.equal(onLines(h, { side: "new", line: 17 }), false);
  assert.equal(onLines(h, { side: "old", line: 12 }), true);
  assert.equal(onLines(h, { side: "old", line: 13 }), false);
  assert.equal(onLines(h, { side: "new", line: 0 }), false, "line 0: the file itself");
  assert.equal(onLines([{ header: "@@ -0,0 +1 @@" }], { side: "new", line: 1 }), true, "a count of one is left out");
});

test("a pick in the gutter is GitHub's line and side, earlier row first, a range only within a hunk", () => {
  // Rows: old 10/new 12 (context), old 11 (removed), new 13, new 14 (added), old 12/new 15; then a second hunk.
  const hunks = [{ patch: "@@ -10,3 +12,4 @@ fn()\n ctx\n-gone\n+one\n+two\n tail" }, { patch: "@@ -40,1 +43,2 @@\n keep\n+late" }];
  const at = (start: number, side: "additions" | "deletions", end = start, endSide?: "additions" | "deletions") =>
    inlineAt("a.ts", hunks, { start, side, end, ...(endSide && { endSide }) });
  assert.deepEqual(at(13, "additions"), { path: "a.ts", line: 13, side: "new" });
  assert.deepEqual(at(11, "deletions"), { path: "a.ts", line: 11, side: "old" });
  assert.deepEqual(at(12, "additions"), { path: "a.ts", line: 12, side: "new" }, "a context line by its new number");
  assert.deepEqual(at(10, "deletions"), { path: "a.ts", line: 10, side: "old" }, "or its old one");
  assert.deepEqual(at(11, "deletions", 14, "additions"), {
    path: "a.ts",
    line: 14,
    side: "new",
    start: { line: 11, side: "old" },
  });
  assert.deepEqual(at(14, "additions", 11, "deletions"), at(11, "deletions", 14, "additions"), "dragged up: the same range");
  assert.deepEqual(at(14, "additions", 44, "additions"), { path: "a.ts", line: 44, side: "new" }, "across hunks: the last line");
  assert.equal(at(30, "additions"), null, "not a line of the diff");
  assert.equal(at(13, "deletions"), null, "13 isn't an old line here");
});

test("unsent words are kept per PR until they're sent or cleared; an empty box keeps nothing", () => {
  const at = { path: "a.ts", line: 3, side: "new" as const };
  keepDraft("acme/api#1", { at, thread: null, head: "abc", text: "half a thought" });
  assert.deepEqual(keptDraft("acme/api#1"), { at, thread: null, head: "abc", text: "half a thought" });
  assert.equal(keptDraft("acme/api#2"), null);
  keepDraft("acme/api#1", { at, thread: null, head: "abc", text: "   " });
  assert.equal(keptDraft("acme/api#1"), null, "cleared to nothing");
  keepDraft("acme/api#1", { at, thread: "PRRT_1", head: "abc", text: "reply" });
  keepDraft("acme/api#1", null);
  assert.equal(keptDraft("acme/api#1"), null, "sent or cancelled");
});

test("threads show on the lines they're on; outdated ones, other files' and PR comments don't", () => {
  const t = (id: string, o: Partial<Conversation>): Conversation => ({
    id,
    kind: "thread",
    path: "a.ts",
    line: 13,
    side: "new",
    outdated: false,
    resolved: false,
    state: null,
    comments: [],
    waiting_on_you: false,
    url: "",
    take: null,
    ...o,
  });
  const all = [
    t("on", {}),
    t("old-side", { line: 11, side: "old" }),
    t("off", { line: 30 }),
    t("outdated", { outdated: true }),
    t("other", { path: "b.ts" }),
    t("pr", { kind: "comment", path: null, line: null, side: null }),
  ];
  assert.deepEqual(
    threadsOn(all, "a.ts", [{ header: "@@ -10,3 +12,4 @@" }]).map((c) => c.id),
    ["on", "old-side"],
  );
});

test("withoutRows drops an item from every active group but keeps cleared and resolved", () => {
  const v = withoutRows(queue(), new Set(["acme/api#1", "acme/api#4"]));
  assert.equal(v.sections.now.length, 0);
  assert.equal(v.inbox.urgent.length, 0);
  assert.equal(v.hidden.length, 0);
  assert.equal(v.cleared.length, 1);
  assert.equal(withoutRows(queue(), new Set(["acme/api#6"])).resolved.length, 1);
});

test("events read as plain words", () => {
  const e = (kind: ActivityEvent["kind"], actor = "", data: ActivityEvent["data"] = {}): ActivityEvent => ({
    seq: 1,
    at: "",
    source: "github",
    item_id: "acme/api#1",
    kind,
    actor,
    data,
  });
  assert.deepEqual(
    [
      e("new", "dana"),
      e("review_requested", "alice", { reviewer: "me", type: "user" }),
      e("review_requested", "", { reviewer: "ml-team", type: "team" }),
      e("request_removed", "", { reviewer: "ml-team", type: "team" }),
      e("request_removed", "", { reviewer: "me", type: "user" }),
      e("reviewed", "alice", { state: "approved" }),
      e("reviewed", "bob", { state: "changes_requested" }),
      e("pushed", "dana"),
      e("ci", "", { from: "green", to: "red" }),
      e("ci", "", { from: "red", to: "pending" }),
      e("commented", "carol"),
      e("merged", "dana"),
      e("mentioned", "", { reason: "team_mention" }),
      e("assigned"),
      e("resolved", "alice", { reason: "approved by alice" }),
      e("unresolved", "", { was: "approved by alice" }),
    ].map((x) => eventText(x, "dana")),
    [
      "first seen",
      "alice asked you",
      "asked @ml-team",
      "request to @ml-team removed",
      "request to you removed",
      "alice approved",
      "bob requested changes",
      "you pushed",
      "CI went red",
      "CI started",
      "carol commented",
      "you merged it",
      "your team was mentioned",
      "assigned to you",
      "resolved: approved by alice",
      "came back (was approved by alice)",
    ],
  );
});

test("a resolved PR's header says what resolved it once: the line takes its cause out of Recent activity", () => {
  let seq = 0;
  const e = (kind: ActivityEvent["kind"], actor = "", data: ActivityEvent["data"] = {}): ActivityEvent => ({
    seq: ++seq,
    at: "",
    source: "github",
    item_id: "acme/api#1",
    kind,
    actor,
    data,
  });
  const merged = [e("resolved", "", { reason: "merged" }), e("merged", "li-wei"), e("ci", "", { to: "red" }), e("merged", "old")];
  const m = resolvedHead(merged, "merged", "me");
  assert.equal(m.line, "Resolved: merged by li-wei");
  assert.deepEqual(
    m.events.map((x) => x.seq),
    [3, 4],
    "only the newest merge goes",
  );
  assert.equal(resolvedHead([e("merged", "me")], "merged", "Me").line, "Resolved: merged by you");
  assert.equal(resolvedHead([e("closed")], "closed", "me").line, "Resolved: closed", "nobody named, nobody said");

  const approved = [e("reviewed", "Carol", { state: "approved" }), e("reviewed", "dan", { state: "approved" }), e("commented", "carol")];
  const a = resolvedHead(approved, "approved by carol", "me");
  assert.equal(a.line, "Resolved: approved by carol");
  assert.deepEqual(
    a.events.map((x) => x.actor),
    ["dan", "carol"],
  );
  assert.deepEqual(
    resolvedHead(
      [e("request_removed", "", { reviewer: "ml-team", type: "team" }), e("new", "kofi")],
      "no longer requested",
      "me",
    ).events.map((x) => x.kind),
    ["new"],
  );
  const mine = [e("resolved", "me", { reason: "you approved" }), e("commented", "sam")];
  assert.deepEqual(resolvedHead(mine, "you approved", "me"), { line: "Resolved: you approved", events: [mine[1]] });
});

const TOML = `poll_seconds = 60

[signals]
bots = ["a"]

[[boards]]
id = "one"
queries = [
  "q1",
]

[[boards.rules]]
when = "x"
bucket = "now"

[[boards]]
id = "two"
caps = { now = 3 }

[[boards.rules]]
when = "a"
bucket = "now"

[[boards.rules]] # second
when = "b"
bucket = "soon"
`;

test("lineOf finds the line for config error paths", () => {
  const lines = TOML.split("\n");
  const at = (path: string) => {
    const n = lineOf(TOML, path);
    return n === null ? null : lines[n];
  };
  assert.equal(at("poll_seconds"), "poll_seconds = 60");
  assert.equal(at("signals.bots"), 'bots = ["a"]');
  assert.equal(at("boards[0].queries"), "queries = [");
  assert.equal(at("boards[1].rules[1].bucket"), 'bucket = "soon"');
  assert.equal(at("boards[1].rules[0].when"), 'when = "a"');
  assert.equal(at("boards[1].caps.now"), "caps = { now = 3 }");
  assert.equal(at("boards[1].rules[1]"), "[[boards.rules]] # second");
  // Missing key: falls back to the closest table found.
  assert.equal(at("boards[1].filter"), "[[boards]]");
  assert.equal(at("boards[7].rules[0].when"), null);
  assert.equal(at("line 3"), "[signals]");
});

test("formatting", () => {
  const now = Date.parse("2026-10-27T12:00:00Z");
  assert.equal(age("2026-10-27T11:20:00Z", now), "40m");
  assert.equal(age("2026-10-27T07:00:00Z", now), "5h");
  assert.equal(age("2026-10-24T12:00:00Z", now), "3d");
  // Days up to 45, then whole months.
  assert.equal(age(new Date(now - 45 * 86_400_000).toISOString(), now), "45d");
  assert.equal(age(new Date(now - 46 * 86_400_000).toISOString(), now), "1mo");
  assert.equal(age(new Date(now - 794 * 86_400_000).toISOString(), now), "26mo");
  // Rounded before the switch to days: 47.6h and 48.3h both read "2d".
  assert.equal(age(new Date(now - 47.6 * 3_600_000).toISOString(), now), "2d");
  assert.equal(age(new Date(now - 48.3 * 3_600_000).toISOString(), now), "2d");
  assert.equal(age(new Date(now - 47.4 * 3_600_000).toISOString(), now), "47h");
  assert.equal(ago(new Date(now - 47.6 * 3_600_000).toISOString(), now), "2d ago");
  assert.equal(tilde("/Users/greg/.inbox/config.toml"), "~/.inbox/config.toml");
  assert.equal(ago("2026-10-27T11:59:20Z", now), "40s ago");
  assert.equal(ago("2026-10-27T12:00:05Z", now), "0s ago");
  assert.equal(shortRef({ repo: "getsentry/seer", number: 9085 }), "seer#9085");
  assert.equal(shortId("getsentry/seer#9085"), "seer#9085");
  assert.equal(clearedText(card("a/b#1", { status: "snoozed", snooze_until: null })), "snoozed until activity");
  assert.equal(clearedText(card("a/b#1", { status: "muted" })), "muted");
  assert.equal(clearedText(card("a/b#1", { status: "snoozed", snooze_when: "ci" })), "snoozed until CI passes");
  // The times keep 1 to 5; what the item can wait on follows from 6.
  assert.deepEqual(
    snoozeOptions(card("a/b#1", { wake_on: ["ci", "push"] }))
      .map((o) => `${o.key} ${o.label}`)
      .slice(4),
    ["5 Until activity", "6 Until CI passes", "7 Until new commits"],
  );
  // Times read as the snooze menu writes them.
  const sat = new Date(2026, 9, 31, 9, 0).toISOString();
  assert.match(clearedText(card("a/b#1", { status: "snoozed", snooze_until: sat })), /^snoozed until .*\b9:00 or new activity$/);
});

test("lineName and linesLabel name lines as the chat shows them; fromName shows the coordinator as your agent", () => {
  const head = "a".repeat(40);
  const path = "src/planner/plan.ts";
  assert.equal(lineName({ path, line: 23, side: "new" }), "plan.ts:23");
  assert.equal(linesLabel({ path, line: 23, side: "new", start: { line: 20, side: "new" }, head }), "plan.ts:20\u201323");
  assert.equal(linesLabel({ path, line: 18, side: "old", start: { line: 17, side: "old" }, head }), "plan.ts:17\u201318, removed");
  assert.equal(linesLabel({ path, line: 23, side: "new", start: { line: 17, side: "old" }, head }), "plan.ts:17\u201323");
  assert.equal(linesLabel({ path, line: 23, side: "new", head, note: true }), "Claude's note on plan.ts:23");
  assert.equal(fromName("Inbox coordinator"), "Your agent");
  assert.equal(fromName("Inbox coordinator", false), "your agent");
  assert.equal(fromName("Review Desk coordinator"), "Your agent", "its name before the rename to Inbox");
  assert.equal(fromName("sentry: rollout"), "sentry: rollout");
});

test("an AI review names the model that wrote it the way people say it", () => {
  assert.equal(modelName("claude-opus-5[1m]"), "Opus 5");
  assert.equal(modelName("claude-sonnet-4-5-20250929"), "Sonnet 4.5");
  assert.equal(modelName("claude-opus-4-1"), "Opus 4.1");
  assert.equal(modelName("sonnet"), "Sonnet", "a review from before, by the old setting");
  assert.equal(modelName("claude-code"), "Claude Code");
  assert.equal(modelName("codex"), "Codex");
  assert.equal(modelName("claude-3-5-sonnet-20241022"), "claude-3-5-sonnet-20241022");
});

test("lineOf finds rules written as an inline array", () => {
  const t = `[[spaces]]\nid = "a"\n\n[[boards]]\nid = "one"\nrules = [\n  { when = "x", bucket = "now" },\n  { when = "y", bucket = "today" },\n]\n\n[[boards]]\nid = "two"\nrules = [\n  { when = "z" },\n]\n`;
  assert.equal(lineOf(t, "boards[0].rules[1].when"), 7);
  assert.equal(lineOf(t, "boards[1].rules[0].bucket"), 13);
  assert.equal(lineOf(t, "boards[1].id"), 11);
});

test("the judge in plain words", () => {
  const now = Date.parse("2026-10-27T12:00:00Z");
  const j: JudgeStatus = {
    state: "idle",
    off_reason: null,
    waiting: 2,
    judged: 14,
    spent: 20,
    max_per_hour: 60,
    last_at: null,
    error: null,
    retry_at: null,
  };
  assert.equal(judgeStatusText(j, now), "14 items sorted by Claude, 2 waiting. 20 of 60 this hour.");
  assert.equal(
    judgeStatusText({ ...j, state: "off", off_reason: "it's turned off" }, now),
    "Claude doesn't sort your desk: it's turned off.",
  );
  assert.equal(
    judgeStatusText({ ...j, state: "error", error: "claude CLI isn't logged in", retry_at: "2026-10-27T12:10:00Z" }, now),
    "Claude's last sorting call failed: Claude CLI isn't logged in. Next try in 10m.",
  );
  assert.equal(
    judgeStatusText({ ...j, spent: 60, retry_at: "2026-10-27T12:12:00Z" }, now),
    "14 items sorted by Claude, 2 waiting. The hour's limit is reached (60); next batch in 12m.",
  );
  // With Codex chosen (Overview.ai_agent), the words name it.
  setAiName("Codex");
  assert.equal(judgeStatusText(j, now), "14 items sorted by Codex, 2 waiting. 20 of 60 this hour.");
  assert.equal(
    judgeStatusText({ ...j, state: "off", off_reason: "it's turned off" }, now),
    "Codex doesn't sort your desk: it's turned off.",
  );
  setAiName("Claude");
  assert.equal(judgeStepText({ bucket: "today", why: "your library", pending: false }), "today, your library");
  assert.equal(judgeStepText({ bucket: "later", why: "", pending: false }), "later, keeps the rule's why");
  assert.equal(judgeStepText({ bucket: null, why: "", pending: true }), "not sorted yet, so where the rules put it");
  assert.equal(judgeStepText({ bucket: "fyi", why: "bot", pending: true }), "fyi, bot (an earlier answer; sorting it again)");
});

test("a big diff draws a screenful of files first, then the rest a chunk at a time, at least one file each", () => {
  const sec = (lines: number) => ({ hunks: [{ patch: Array.from({ length: lines }, () => "+x").join("\n") }] });
  const list = [sec(150), sec(150), sec(150), sec(2000), sec(10), sec(10)];
  assert.equal(drawUpTo(list, 0, 400), 3, "until the lines fill the budget");
  assert.equal(drawUpTo(list, 3, 400), 4, "a file bigger than the budget goes alone");
  assert.equal(drawUpTo(list, 4, 400), 6);
  assert.equal(drawUpTo(list, 6, 400), 6, "all drawn");
  assert.equal(drawUpTo([sec(5), sec(5)], 0), 2, "a small PR draws whole");
});

test("a diff's height is held at its context, added and removed lines until Pierre draws it", () => {
  const h = (patch: string) => ({ patch });
  assert.equal(diffRows([h("@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d\n\\ No newline at end of file"), h("@@ -9 +10 @@\n x\n")]), 5);
  assert.equal(diffRows([]), 0);
});

test("the Archive is what you did that took it off your desk and what resolved, newest first; snoozed and muted are its own group there", () => {
  const v = queue();
  v.cleared = [card("acme/api#7", { status: "done", done_at: "2026-11-04T10:00:00Z" }), card("acme/api#8", { status: "snoozed" })];
  v.resolved = [card("acme/api#6", { resolved: "you approved", resolved_at: "2026-11-04T11:00:00Z" })];
  const groups = groupsOf(v, DEFAULT_OPEN, "");
  assert.deepEqual(
    navigable(archive(groups), new Set()).map((c) => c.id),
    ["acme/api#6", "acme/api#7"],
  );
  assert.deepEqual(
    groups.find((g) => g.key === "cleared")?.cards.map((c) => c.id),
    ["acme/api#8"],
  );
  assert.ok(PAGE_GROUPS.archive.includes("cleared"), "the FYI page that listed them is gone");
});

test("a lapsed login that pauses the AI reviews and fails the sorting is one pause, its next try the sooner", () => {
  const why = "Claude Code isn't logged in. Run `claude auth login` in a terminal.";
  const ai = { why, until: "2026-11-09T12:30:00.000Z" };
  const judge: JudgeStatus = {
    state: "error",
    off_reason: null,
    waiting: 3,
    judged: 10,
    spent: 2,
    max_per_hour: 60,
    last_at: null,
    error: why,
    retry_at: "2026-11-09T12:26:00.000Z",
  };
  assert.deepEqual(onePause(ai, judge), { why, next: "2026-11-09T12:26:00.000Z" });
  assert.deepEqual(onePause(ai, { ...judge, retry_at: null }), { why, next: ai.until });
  assert.equal(onePause(ai, { ...judge, error: "Claude's API answered 529: overloaded." }), null, "two failures: each says its own");
  assert.equal(onePause(ai, { ...judge, state: "idle", error: null }), null, "the sorting is fine");
  assert.equal(onePause(null, judge), null, "the AI reviews aren't paused");
  assert.equal(onePause(ai), null, "the judge's status not loaded yet");
});

test("treeGuides draws Blocked's tree from its depths: a branch with more under it, its last, the line past a deeper row, none", () => {
  // web#1; web#2 and web#3 under it, web#4 under web#3 and web#5 under web#2; then a chain of its own.
  assert.deepEqual(treeGuides([0, 1, 2, 1, 2, 0, 1]), [[], ["tee"], ["rail", "end"], ["end"], ["gap", "end"], [], ["end"]]);
  assert.deepEqual(treeGuides([0, 0]), [[], []], "rows of their own draw nothing");
});

test("a chain's steps hang one level under its head, wherever the head hangs, each saying what it comes after", () => {
  assert.deepEqual(stepGuides([], 3), [["tee"], ["tee"], ["end"]]);
  // A head on Blocked with more rows under its own parent after it, and one that's the last.
  assert.deepEqual(stepGuides(["rail", "tee"], 2), [
    ["rail", "rail", "tee"],
    ["rail", "rail", "end"],
  ]);
  assert.deepEqual(stepGuides(["end"], 1), [["gap", "end"]]);
  const s: WaitingStep = {
    id: "getsentry/ops#25732",
    kind: "pr",
    ref: "ops#25732",
    repo: "getsentry/ops",
    title: "t",
    url: "",
    by: "octo",
    since: "",
    after: "seer#9693",
  };
  assert.equal(afterText(s), "After seer#9693");
  assert.equal(afterText({ ...s, draft: true }), "After seer#9693 \u00b7 Draft");
  assert.equal(chainLabel(5, false), "5 after this");
  assert.equal(chainLabel(5, true), "Hide");
  const heads = [{ waiting: [s] }, {}];
  assert.equal(stepOf("wait:getsentry/ops#25732", heads), s);
  assert.equal(stepOf("getsentry/ops#25732", heads), undefined, "a row of its own isn't a step");
  assert.deepEqual([...toggled(toggled(new Set(["a"]), "b"), "a")], ["b"]);
});

test("a step you stopped waiting stays off its chain until the desk's view drops it", () => {
  const s: WaitingStep = {
    id: "acme/api#2",
    kind: "pr",
    ref: "api#2",
    repo: "acme/api",
    title: "t",
    url: "",
    by: "",
    since: "",
    after: "api#1",
  };
  const notes = { due: [], urgent: [], open: [], fyi: [], later: [] };
  const view = (waiting: WaitingStep[]) =>
    ({
      sections: { now: [{ waiting }], today: [], blocked: [], later: [], fyi: [] },
      resolved: [],
      cleared: [],
      hidden: [],
      notes,
    }) as unknown as QueueView;
  assert.deepEqual([...waitingSteps(view([s]))], ["acme/api#2"]);
  assert.deepEqual([...waitingSteps(view([]))], []);
});

test("asking your agent to change an automation or a criterion names it, its tool, and what to do with a built-in", () => {
  const own = changeAsk({ kind: "automation", id: "warden-issues", name: "Warden issues", builtIn: false }, "run it at 10 too");
  assert.match(
    own,
    /^Change my automation "Warden issues" \(id warden-issues\): run it at 10 too\n\nWith inbox_automations, read its whole definition, change only what I asked/,
  );
  const built = changeAsk({ kind: "criterion", id: "github.draft", name: "Your draft", builtIn: true }, "only when CI is green");
  assert.match(built, /^Change my urgency criterion "Your draft" \(id github.draft\): only when CI is green/);
  assert.match(built, /built in, so it can't be edited: with inbox_criteria, .*write my own criterion/);
  assert.doesNotMatch(built, /stays off/, "a criterion isn't an automation");
});

test("checks: shards of one check are one row with its worst dot, what's wrong first; one alone keeps its whole name", () => {
  const c = (name: string, state: Check["state"], optional = false): Check => ({ name, state, optional, url: "" });
  const groups = checkGroups([
    c("backend test (0)", "passing"),
    c("backend test (1)", "running"),
    c("backend test (2)", "passing"),
    c("lint", "passing"),
    c("acceptance [1/2]", "failing"),
    c("acceptance [2/2]", "skipped"),
    c("codecov", "failing", true),
    c("docs", "skipped"),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.name, g.dot, g.checks.length]),
    [
      ["acceptance", "red", 2],
      ["codecov", "amber", 1],
      ["backend test", "yellow", 3],
      ["lint", "green", 1],
      ["docs", "grey", 1],
    ],
  );
  assert.equal(checkDot(c("x", "cancelled")), "red");
});

test("oldFromNew runs a PR's patch backwards over the file after it, and gives up where they disagree", () => {
  const before = ["a", "b", "c", "d", "e", "f", "g"].join("\n") + "\n";
  const after = ["a", "B", "c", "d", "e", "g", "h"].join("\n") + "\n";
  const patch = ["@@ -1,3 +1,3 @@", " a", "-b", "+B", " c", "@@ -5,3 +5,3 @@", " e", "-f", " g", "+h"].join("\n");
  assert.equal(oldFromNew(after, patch), before);
  assert.equal(oldFromNew(after.replace("B", "X"), patch), null, "another commit's file");
  assert.equal(oldFromNew("x\n", "@@ -0,0 +1 @@\n+x"), "", "an added file was empty");
});

test("wholeFor cuts a section's files at the file's next hunk, so what's after it matches; none past a hunk it doesn't show", () => {
  const after = Array.from({ length: 30 }, (_, i) => `n${i + 1}`);
  // Two hunks: +2 lines at 5, and 1 line replaced at 20 (new numbering).
  const h1 = "@@ -4,2 +4,4 @@\n n4\n+n5\n+n6\n n7";
  const h2 = "@@ -18,3 +20,3 @@\n n20\n-was21\n+n21\n n22";
  const patch = `${h1}\n${h2}`;
  const before = oldFromNew(after.join("\n"), patch);
  assert.ok(before !== null);
  const w = { old: before, new: after.join("\n") };
  const first = wholeFor(w, patch, [h1]);
  assert.deepEqual(
    first && [first.new.split("\n").length, first.old.split("\n").length],
    [19, 17],
    "cut before the second hunk: 19 new lines, 17 old",
  );
  assert.deepEqual(wholeFor(w, patch, [h1, h2]), w, "the last hunk with the one above it: both files whole");
  assert.equal(wholeFor(w, patch, [h2]), null, "the last hunk alone: the lines above it differ, so no whole file");
  assert.equal(wholeFor(w, patch, ["@@ -1,1 +1,1 @@\n-x\n+y"]), null, "not this file's hunk");
});

test("the filter's people: author: and involves: as pills once a space follows, matched as you type them", () => {
  assert.deepEqual(parseFilter("author:dana fix involves:@pri"), {
    terms: [
      { key: "author", who: "dana", done: true },
      { key: "involves", who: "pri", done: false },
    ],
    text: "fix",
  });
  assert.equal(filterRest("author:dana fix involves:pri"), "fix involves:pri");
  assert.equal(filterRest("Author:dana "), "");
  assert.equal(filterOf([{ key: "author", who: "dana" }], "fix "), "author:dana fix ");

  const rows = [
    card("acme/api#1", { author: "dana", by: "dana", people: ["dana", "priya"] }),
    card("acme/api#7", { author: "renovate[bot]", author_bot: true, by: "priya", people: ["priya", "marco"] }),
    card("acme/web#8", { author: "me", by: "you", people: ["me", "dana"] }),
  ];
  const view = { ...queue(), inbox: { urgent: rows, standard: [], fyi: [] } };
  const ids = (f: string) => navigable(main(groupsOf(view, DEFAULT_OPEN, f, "me")), new Set()).map((c) => c.id);
  assert.deepEqual(ids("author:dana "), ["acme/api#1"]);
  assert.deepEqual(ids("author:pri"), ["acme/api#7"], "a bot's PR is by whom it was opened for");
  assert.deepEqual(ids("involves:dana "), ["acme/api#1", "acme/web#8"]);
  assert.deepEqual(ids("involves:marco api#7"), ["acme/api#7"], "with words too");
  assert.deepEqual(ids("author:you "), ["acme/web#8"]);
  assert.deepEqual(ids("involves:"), ["acme/api#1", "acme/api#7", "acme/web#8"], "a key with no one yet filters nothing");

  assert.deepEqual(filterPeople(rows, "", "me"), [
    { login: "dana", author: true },
    { login: "priya", author: true },
    { login: "marco", author: false },
    { login: "me", author: true },
  ]);
});

test("the filter's kinds of row: is:quick, is:reply and is:oneclick, one at a time from the head's buttons, the person picks and words kept", () => {
  assert.deepEqual(parseFilter("is:quick fix").terms, [{ key: "is", who: "quick", done: true }]);
  assert.equal(filterRest("is:quick author:dana fix"), "fix");

  const rows = [
    card("acme/api#1", { quick: "Quick to review: low risk, 24 lines" }),
    card("acme/api#2", { author: "priya", by: "priya" }),
    card("acme/web#3", { cta: "reply", author: "me", by: "you" }),
    card("acme/web#4", { cta: "ready", author: "me", by: "you" }),
    card("acme/web#5", { cta: "reviewers", author: "me", by: "you" }),
    card("acme/web#6", { cta: "handoff", author: "me", by: "you" }),
  ];
  const view = { ...queue(), inbox: { urgent: rows, standard: [], fyi: [] } };
  const ids = (f: string) => navigable(main(groupsOf(view, DEFAULT_OPEN, f, "me")), new Set()).map((c) => c.id);
  assert.deepEqual(ids("is:quick "), ["acme/api#1"]);
  assert.deepEqual(ids("is:reply "), ["acme/web#3"]);
  assert.deepEqual(ids("is:oneclick "), ["acme/web#4", "acme/web#5", "acme/web#6"]);
  assert.deepEqual(ids("is:quick author:priya "), [], "with a person picked too");
  assert.deepEqual(ids("is:quick is:reply "), ["acme/api#1", "acme/web#3"], "two typed: either");
  assert.equal(ids("is:qu").length, rows.length, "a kind still being typed filters nothing");

  assert.equal(shownKind("author:dana is:reply fix"), "reply");
  assert.equal(shownKind("author:dana fix"), null);
  assert.equal(toggleShow("author:dana fix", "quick"), "is:quick author:dana fix");
  assert.equal(toggleShow("is:quick author:dana fix", "reply"), "is:reply author:dana fix", "one at a time");
  assert.equal(toggleShow("is:quick fix", "quick"), "fix");
  assert.equal(withPeople("is:quick author:dana fix", [{ key: "involves", who: "pri" }]), "is:quick involves:pri fix");

  assert.deepEqual(kindButtons(rows, "", "me"), ["quick", "reply", "oneclick"]);
  assert.deepEqual(kindButtons([rows[1]!], "", "me"), [], "none where a kind has no row");
  assert.deepEqual(kindButtons([rows[1]!], "is:reply ", "me"), ["reply"], "the one that's on stays, to turn it off");
});

test("the filter by person and the head's kinds of row narrow each other, and what's on stays to turn it off", () => {
  const rows = [
    card("acme/api#1", { quick: "Quick to review: low risk, 24 lines", people: ["dana", "marco"] }),
    card("acme/api#2", { author: "priya", by: "priya", people: ["priya", "me"] }),
    card("acme/web#3", { cta: "reply", author: "me", by: "you", people: ["me", "jordan"] }),
  ];
  const everyone = filterPeople(rows, "", "me");
  assert.deepEqual(
    filterPeople(rows, "is:quick ", "me"),
    [
      { login: "dana", author: true },
      { login: "marco", author: false },
    ],
    "the kind that's on: only who's on its rows",
  );
  assert.deepEqual(filterPeople(rows, "is:qu", "me"), everyone, "a kind still being typed narrows no one");
  assert.deepEqual(filterPeople(rows, "fix ", "me"), everyone, "the search's words narrow no one");
  assert.deepEqual(
    filterPeople(rows, "is:quick author:priya involves:jordan involves:you ", "me"),
    [
      { login: "dana", author: true },
      { login: "marco", author: false },
      { login: "priya", author: true },
      { login: "jordan", author: false },
      { login: "me", author: false },
    ],
    "who's picked stays, under Author for author:, with no rows left",
  );
  assert.deepEqual(filterPeople(rows, "is:quick author:Dana ", "me"), filterPeople(rows, "is:quick ", "me"), "once, whatever its case");

  assert.deepEqual(kindButtons(rows, "author:dana ", "me"), ["quick"], "only the kinds of the picked person's rows");
  assert.deepEqual(kindButtons(rows, "involves:you ", "me"), ["reply"]);
  assert.deepEqual(kindButtons(rows, "author:priya ", "me"), []);
  assert.deepEqual(kindButtons(rows, "is:quick author:priya ", "me"), ["quick"], "the one that's on stays, to turn it off");
  assert.deepEqual(kindButtons(rows, "author:pri", "me"), ["quick", "reply"], "a person still being typed narrows nothing");
  assert.deepEqual(kindButtons(rows, "author:dana nothing ", "me"), ["quick"], "the search's words narrow nothing");
});

test("a pasted GitHub link to a PR or an issue is its id, and as the search it finds only that row", () => {
  for (const link of [
    "https://github.com/getsentry/sentry/pull/131869",
    "https://github.com/getsentry/sentry/pull/131869/changes",
    "https://github.com/getsentry/sentry/pull/131869/files#diff-abc",
    "http://www.github.com/getsentry/sentry/pull/131869?w=1",
    "  https://github.com/getsentry/sentry/pull/131869/  ",
  ])
    assert.equal(githubRef(link), "getsentry/sentry#131869", link);
  assert.equal(githubRef("https://github.com/acme/web/issues/8"), "acme/web#8");
  for (const not of [
    "https://github.com/acme/web",
    "https://github.com/acme/web/pull/",
    "https://gitlab.com/acme/web/pull/8",
    "acme/web#8 fix",
  ])
    assert.equal(githubRef(not), null, not);

  const rows = [card("acme/api#1"), card("acme/web#8"), card("acme/web#80")];
  const view = { ...queue(), inbox: { urgent: rows, standard: [], fyi: [] } };
  const ids = (f: string) => navigable(main(groupsOf(view, DEFAULT_OPEN, f, "me")), new Set()).map((c) => c.id);
  assert.deepEqual(ids("https://github.com/acme/web/pull/8/files"), ["acme/web#8"]);
  assert.deepEqual(ids("https://github.com/Acme/Web/issues/8"), ["acme/web#8"], "GitHub's names ignore case");
  assert.deepEqual(ids("https://github.com/acme/web/pull/9"), []);
});

test("pathTree nests a review's files in their folders, in reading order, a lone folder in a folder as one", () => {
  assert.deepEqual(pathTree(["web/src/a.ts", "web/src/ui/b.tsx", "web/src/a.ts", "README.md", "web/src/c.ts"]), [
    {
      name: "web/src",
      path: "web/src",
      kids: [
        { name: "a.ts", path: "web/src/a.ts" },
        { name: "ui", path: "web/src/ui", kids: [{ name: "b.tsx", path: "web/src/ui/b.tsx" }] },
        { name: "c.ts", path: "web/src/c.ts" },
      ],
    },
    { name: "README.md", path: "README.md" },
  ]);
  assert.deepEqual(
    pathTree(["docs", "docs/x.md"]).map((n) => !!n.kids),
    [false, true],
    "a file named as a folder is still a file",
  );
});

test("a PR's size is one to four bars, and its tip says the lines", () => {
  assert.deepEqual(sizeOf({ add: 4, del: 2 }), { bars: 1, label: "Tiny change: +4 \u22122" });
  assert.equal(sizeOf({ add: 20, del: 10 }).bars, 2);
  assert.equal(sizeOf({ add: 150, del: 50 }).bars, 3);
  assert.deepEqual(sizeOf({ add: 900, del: 300 }), { bars: 4, label: "Large change: +900 \u2212300" });
});

test("who a row is by: the person a bot opened it for, via the bot; the bot alone when nobody's known", () => {
  const bot = { author: "sentry-junior", author_bot: true };
  const via = (person: string, source: "line" | "model" | "none" = "line") => ({ person, agent: "sentry-junior", source });
  assert.deepEqual(byOf({ ...bot, by: "dana", attribution: via("@dana") }, "me"), { who: "dana via sentry-junior", face: "dana" });
  assert.deepEqual(byOf({ ...bot, by: "Dana Q", attribution: via("Dana Q", "model") }, "me"), {
    who: "Dana Q via sentry-junior",
    face: null,
  });
  assert.deepEqual(byOf({ ...bot, by: "you", attribution: via("@me") }, "me"), { who: "you via sentry-junior", face: "me" });
  assert.deepEqual(byOf({ ...bot, by: "sentry-junior", attribution: via("", "none") }, "me"), { who: "sentry-junior", face: null });
  assert.deepEqual(byOf({ author: "priya", author_bot: false, by: "priya" }, "me"), { who: "priya", face: "priya" });
  assert.deepEqual(byOf({ author: "renovate[bot]", author_bot: true, by: "renovate[bot]" }, "me"), { who: "renovate[bot]", face: null });
});

test("an item's log line: the kind of change, where it went, Claude's answer, and why", () => {
  const e = (o: Partial<PlacedEntry>): PlacedEntry => ({ seq: 1, at: "", changed: [], where: "standard", reason: "", ...o });
  assert.deepEqual(logLine(e({ changed: ["new"], score: 5, reason: "asked of @backend", criteria: ["Asked of your team"] })), {
    kind: "new",
    where: "Standard 5",
    judge: "",
    note: "Asked of your team",
    why: "asked of @backend",
  });
  const moved = logLine(e({ changed: ["where", "score"], where: "urgent", score: 8.2, judge: { bucket: "now", why: "dana pushed" } }));
  assert.deepEqual([moved.kind, moved.where, moved.why], ["moved", "Urgent 8.2", "dana pushed"]);
  assert.match(moved.judge, /: now$/);
  assert.equal(logLine(e({ changed: ["score"], score: 6.1 })).kind, "score");
  assert.equal(logLine(e({ changed: ["where", "status"], where: "cleared", status: "done" })).kind, "done");
  assert.equal(logLine(e({ changed: ["where", "moved"], where: "fyi", moved: "fyi" })).kind, "you moved");
  assert.deepEqual(
    [logLine(e({ changed: ["where", "resolved"], where: "resolved", resolved: "approved by dana" }))].map((x) => [x.kind, x.note]),
    [["resolved", "approved by dana"]],
  );
});

test("shift-click picks the rows between the anchor and the click, either way; ⌘-click adds or drops one", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual(pickRange(order, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(pickRange(order, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(pickRange(order, null, "c"), ["c"]);
  assert.deepEqual(pickRange(order, "gone", "c"), ["c"]);
  assert.deepEqual(pickRange(order, "a", "gone"), []);
  assert.deepEqual(pickToggle(["a"], "c"), ["a", "c"]);
  assert.deepEqual(pickToggle(["a", "c"], "a"), ["c"]);
});

test("a row that leaves gives its place to the next row still on the list, else the one before it", () => {
  const order = ["a", "b", "c", "d"];
  const none = () => false;
  assert.equal(nextOf(order, "b", none), "c");
  assert.equal(nextOf(order, "d", none), "c", "the last row's place goes to the one before");
  assert.equal(
    nextOf(order, "a", (id) => id === "b" || id === "c"),
    "d",
    "rows leaving with it are skipped",
  );
  assert.equal(
    nextOf(order, "c", (id) => id === "d"),
    "b",
  );
  assert.equal(nextOf(["a"], "a", none), null, "the list's only row leaves none");
  assert.equal(nextOf(order, "x", none), null, "a row that isn't on the list takes no place");
});

test("the menu of several picked rows offers only what all of them allow", () => {
  const a = card("o/r#1", { status: "active", section: "standard", actions: ["close"], wake_on: ["ci"] });
  const b = card("o/r#2", { status: "active", section: "standard", actions: ["close", "draft"] });
  const both = bulkMenu([a, b]);
  assert.equal(both.done, "done");
  assert.equal(both.section, "standard");
  assert.equal(both.close, true);
  assert.ok(!both.snoozes.some((o) => o.until === "ci"), "only one waits on CI");
  assert.ok(both.snoozes.length > 0);

  const split = bulkMenu([a, card("o/r#3", { status: "active", section: "fyi" })]);
  assert.equal(split.section, null);
  assert.equal(split.close, false);

  assert.equal(bulkMenu([card("o/r#4", { status: "done" }), card("o/r#5", { status: "snoozed" })]).done, "restore");
  const mixed = bulkMenu([a, card("o/r#6", { status: "done" })]);
  assert.equal(mixed.done, null);
  assert.deepEqual(mixed.snoozes, []);
});

test("a picked day's reminder starts at 9:00, or the first half hour still ahead today", () => {
  assert.equal(remindTime("2026-11-23", "2026-11-22", "21:10"), "09:00", "another day: the working day's start, not midnight");
  assert.equal(remindTime("2026-11-22", "2026-11-22", "07:15"), "09:00", "early today: still 9:00");
  assert.equal(remindTime("2026-11-22", "2026-11-22", "14:10"), "14:30", "later today: the next half hour");
  assert.equal(remindTime("2026-11-22", "2026-11-22", "23:40"), "23:30", "nothing left today");
});

test("a note's fact reads as plain text, a number and a date in this computer's locale, a day as that day here", () => {
  const was = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    const now = new Date(2026, 10, 22);
    assert.equal(factText({ label: "Due", date: "2026-11-27" }, now), "Fri, Nov 27");
    assert.equal(factText({ label: "Due", date: "2027-01-04" }, now), "Mon, Jan 4, 2027");
    assert.equal(factText({ label: "Starts", date: "2026-11-29T17:00:00Z" }, now), "Sun, Nov 29, 9:00 AM");
    assert.equal(factText({ label: "Amount", number: 1234.5 }, now), "1,234.5");
    assert.equal(factText({ label: "Sender", text: "<b>PG&E</b>" }, now), "<b>PG&E</b>");
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
});

test("FYI folds after its first five rows, its notes counted among them", () => {
  const rows = ["note:a", "note:b", "note:c", "pr1", "pr2", "pr3", "pr4", "pr5", "pr6"];
  assert.equal(fyiShown(rows, null), 5);
  assert.equal(fyiShown(rows.slice(0, 6), null), null); // a fold of one row is no fold
  assert.equal(fyiShown(rows, "pr2"), 5);
  assert.equal(fyiShown(rows, "pr3"), null); // the selected row is further down
});

test("the filter finds a project's row by its name, which is its title, and still by its PR's own title", () => {
  const row = card("acme/api#4127", {
    title: "Stream partial results from the query planner",
    project: { id: "acme/api#4127", title: "Show partial results for slow queries", open: 2, size: 2, repos: 2 },
  });
  assert.equal(matches(row, "slow queries", "me"), true);
  assert.equal(matches(row, "query planner", "me"), true);
  assert.equal(matches(row, "billing", "me"), false);
});
