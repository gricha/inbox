// The desk's permalinks: inbox://item/<owner>/<repo>/<number> for a PR or an issue, inbox://question/<id> for an agent's
// question, inbox://doc/<id> for a review document (src/doc.ts), inbox://project/<owner>/<repo>/<number> for a project (src/projects.ts,
// by its id), and inbox://inbox, inbox://blocked, inbox://fyi, inbox://merging and inbox://archive for the pages. Copy link
// copies them, the desktop app opens them, and every ref reads an item's, as it does the desk's own http links
// (http://localhost:47823/#/review/<id>); inbox_inquiry reads a question's.
import { Result } from "effect";

// Each page's name in a link, its words, and its route in the window (web/src/route.ts).
const PAGES = {
  inbox: { name: "Inbox", hash: "#/" },
  blocked: { name: "Blocked", hash: "#/blocked" },
  fyi: { name: "FYI", hash: "#/later" },
  merging: { name: "Merging", hash: "#/inflight" },
  archive: { name: "Archive", hash: "#/archive" },
} as const;
type Page = keyof typeof PAGES;
export type Place = { page: Page } | { item: string } | { question: string } | { doc: string } | { project: string };

const isPage = (s: string): s is Page => Object.hasOwn(PAGES, s);
const GITHUB_ID = /^([\w.-]+)\/([\w.-]+)#(\d+)$/;
// The desk's http links: this machine's, or its tailnet address (https://<machine>.<tailnet>.ts.net) from another device.
const DESK_HOST = String.raw`(?:localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.[\w-]+\.ts\.net)`;
const DESK_LINK = new RegExp(String.raw`^(?:inbox:|https?:\/\/${DESK_HOST}(?:[:/#]|$))`, "i");
const decode = (s: string): string | null => {
  const r = Result.try({ try: () => decodeURIComponent(s), catch: () => null });
  return Result.isSuccess(r) && r.success ? r.success : null;
};

export function permalink(p: Place): string {
  if ("page" in p) return `inbox://${p.page}`;
  if ("question" in p) return `inbox://question/${p.question}`;
  if ("doc" in p) return `inbox://doc/${p.doc}`;
  const [kind, id] = "project" in p ? ["project", p.project] : ["item", p.item];
  const m = GITHUB_ID.exec(id);
  return m ? `inbox://${kind}/${m[1]!}/${m[2]!}/${m[3]!}` : `inbox://${kind}/${encodeURIComponent(id)}`;
}

// The window's route to it: an item's opens a PR's review, or an issue in place on its page; a question's, its page.
export function hashOf(p: Place): string {
  if ("page" in p) return PAGES[p.page].hash;
  if ("doc" in p) return `#/doc/${p.doc}`;
  if ("project" in p) return `#/project/${encodeURIComponent(p.project)}`;
  return "question" in p ? `#/inquiry/${p.question}` : `#/item/${encodeURIComponent(p.item)}`;
}

// What a link names: an inbox:// permalink, or the desk's own http link (localhost, any port, or its tailnet address); null for anything else.
export function placeOf(link: string): Place | null {
  const s = link.trim();
  const app = /^inbox:\/\/([^?#]*?)\/?$/i.exec(s);
  if (app) {
    const path = app[1]!;
    const lower = path.toLowerCase();
    if (isPage(lower)) return { page: lower };
    const gh = /^item\/([\w.-]+)\/([\w.-]+)\/(\d+)$/i.exec(path);
    if (gh) return { item: `${gh[1]!}/${gh[2]!}#${gh[3]!}` };
    const asked = /^question\/([\w-]+)$/i.exec(path);
    if (asked) return { question: asked[1]! };
    const doc = /^doc\/([0-9a-f]{16})$/i.exec(path);
    if (doc) return { doc: doc[1]!.toLowerCase() };
    const project = /^project\/([\w.-]+)\/([\w.-]+)\/(\d+)$/i.exec(path);
    if (project) return { project: `${project[1]!}/${project[2]!}#${project[3]!}` };
    // Another source's id has its "source:" (a bare id is GitHub's), in one piece.
    const other = /^item\/([^/]+)$/i.exec(path)?.[1];
    const id = other ? decode(other) : null;
    return id?.includes(":") ? { item: id } : null;
  }
  const web = new RegExp(String.raw`^https?:\/\/${DESK_HOST}(?::\d+)?\/?(?:#(.*))?$`, "i").exec(s);
  if (!web) return null;
  const route = web[1] ?? "";
  if (route === "" || route === "/") return { page: "inbox" };
  const page = Object.keys(PAGES)
    .filter(isPage)
    .find((p) => PAGES[p].hash === `#${route}`);
  if (page) return { page };
  const asked = /^\/inquiry\/([\w-]+)$/.exec(route);
  if (asked) return { question: asked[1]! };
  const doc = /^\/doc\/([0-9a-f]{16})$/.exec(route);
  if (doc) return { doc: doc[1]! };
  const project = /^\/project\/(.+)$/.exec(route)?.[1];
  const pid = project ? decode(project) : null;
  if (pid) return { project: pid };
  const item = /^\/(?:review|item)\/(.+)$/.exec(route)?.[1];
  const id = item ? decode(item) : null;
  return id ? { item: id } : null;
}

// A ref that's a desk link: the id of the item it names, or the words refusing one that names none (a page's, or junk);
// null for any other ref, which the connectors read.
export function linkRef(ref: string): { id: string } | { refused: string } | null {
  const s = ref.trim();
  if (!DESK_LINK.test(s)) return null;
  const p = placeOf(s);
  if (p && "item" in p) return { id: p.item };
  if (p && "question" in p) return { refused: `"${s}" is a question's link, not an item's: inbox_inquiry reads it` };
  if (p && "project" in p) return { refused: `"${s}" is a project's link, not an item's: inbox_project reads it` };
  if (p && "doc" in p) return { refused: `"${s}" is a review document's link, not an item's: GET /api/docs/${p.doc} reads it` };
  if (p) return { refused: `"${s}" is the ${PAGES[p.page].name} page's link, not an item's: give a PR's or an issue's` };
  return { refused: `can't read "${s}"; an item's link is inbox://item/owner/repo/123` };
}

// An item's id: owner/repo#123, split at its #.
export const itemIdOf = (repo: string, n: number | string): string => `${repo}#${n}`;
export function parseItemId(id: string): { repo: string; number: string } {
  const at = id.lastIndexOf("#");
  return at < 0 ? { repo: id, number: "" } : { repo: id.slice(0, at), number: id.slice(at + 1) };
}

// A GitHub link to a PR or an issue (any tab of it) as its id; any other ref as it is.
export const normRef = (ref: string): string =>
  ref.replace(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:pull|issues)\/(\d+).*$/, (_, o: string, r: string, n: string) =>
    itemIdOf(`${o}/${r}`, n),
  );
