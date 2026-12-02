// The agent you work in (Settings → Agent): whether it has the desk's MCP tools and the Inbox skill, and connecting it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Result } from "effect";
import { parse } from "smol-toml";
import {
  BadRequest,
  CommandFailed,
  CommandNotFound,
  CommandTimeout,
  Conflict,
  fsError,
  McpServerMissing,
  McpServerNeedsLogin,
  type FsError,
  type UnsafeArgument,
} from "./errors.ts";
import { ownersHome } from "./home.ts";
import { field, isKeyOf, isRecord, str } from "./narrow.ts";
import { claudeSpawn, runCommand } from "./review.ts";
import type { AgentStatus, McpAdd, McpServer, McpView } from "./types.ts";

const SKILL = fileURLToPath(new URL("../skills/inbox", import.meta.url));
export const SKILL_MD = path.join(SKILL, "SKILL.md");
const NAME = "inbox"; // the MCP server's name, and the skill's folder, unless something else of yours has it
const ALT = "inbox-desk"; // the skill's folder, and a server's name, beside another of yours named inbox
export const TOKEN_VAR = "INBOX_TOKEN"; // where Codex and OpenCode read a desk's token on another machine
const OLD = "review-desk"; // both, before the rename to Inbox
// The desk's MCP server's own names: an agent connected before the rename keeps the old one until the desk renames it.
export const DESK_NAMES: readonly string[] = [NAME, OLD];

// Claude Code's own config: in CLAUDE_CONFIG_DIR when that's set, as Claude Code keeps it, else the home folder.
export const claudeJson = (home = os.homedir()): string =>
  path.join(process.env.CLAUDE_CONFIG_DIR?.trim() ? process.env.CLAUDE_CONFIG_DIR : home, ".claude.json");
// Codex's: config.toml in CODEX_HOME when that's set, else ~/.codex.
export const codexConfig = (home = os.homedir()): string =>
  path.join(process.env.CODEX_HOME?.trim() ? process.env.CODEX_HOME : path.join(home, ".codex"), "config.toml");

interface Driver {
  bin: string;
  add: (name: string, url: string) => string[]; // registers the desk's MCP server for every project
  addRemote: (url: string, token: string) => string[]; // and a desk on another machine, with this machine's token
  remove?: (name: string) => string[]; // and unregisters one; OpenCode has no command for it, and its add replaces
  servers: (home: string) => unknown; // the agent's user-level MCP servers, by name
  skills: (home: string) => string;
  // Settings → MCP servers: how its CLI adds one (null: a header, or a local one, it can't keep), its words for user level
  // after `mcp add`, whether Connect hands it a desk's token (else it reads TOKEN_VAR), its check, and how to sign in to one.
  addUrl: (name: string, url: string, header: string | null) => string[] | null;
  addLocal: (name: string, argv: string[]) => string[] | null;
  userScope: string;
  keepsToken: boolean;
  check: { args: string[]; parse: (out: string) => Seen[] };
  signIn: (name: string) => string;
}

// A server as an agent's check saw it; `connector`: one your login brings (claude.ai's), which no file lists.
export interface Seen {
  name: string;
  target: string;
  status: NonNullable<McpServer["status"]>;
  connector?: boolean;
}

const DRIVERS = {
  // .claude.json's top-level mcpServers is Claude Code's user scope.
  "claude-code": {
    bin: "claude",
    add: (name, url) => ["mcp", "add", "--transport", "http", "--scope", "user", name, url],
    addRemote: (url, token) => [
      "mcp",
      "add",
      "--transport",
      "http",
      "--scope",
      "user",
      NAME,
      url,
      "--header",
      `Authorization: Bearer ${token}`,
    ],
    remove: (name) => ["mcp", "remove", "--scope", "user", name],
    servers: (home) => field(JSON.parse(fs.readFileSync(claudeJson(home), "utf8")), "mcpServers"),
    skills: (home) => path.join(home, ".claude", "skills"),
    addUrl: (name, url, header) => [
      "mcp",
      "add",
      "--transport",
      "http",
      "--scope",
      "user",
      name,
      url,
      ...(header ? ["--header", header] : []),
    ],
    addLocal: (name, argv) => ["mcp", "add", "--scope", "user", name, "--", ...argv],
    userScope: " --scope user",
    keepsToken: true,
    check: { args: ["mcp", "list"], parse: (out) => parseMcpList(out) },
    signIn: () => "run `claude`, then /mcp",
  },
  // Codex reads user skills from ~/.agents/skills (developers.openai.com/codex/skills).
  codex: {
    bin: "codex",
    add: (name, url) => ["mcp", "add", name, "--url", url],
    // Codex keeps no literal bearer token from its CLI, only the variable it reads one from.
    addRemote: (url) => ["mcp", "add", NAME, "--url", url, "--bearer-token-env-var", TOKEN_VAR],
    remove: (name) => ["mcp", "remove", name],
    servers: (home) => parse(fs.readFileSync(codexConfig(home), "utf8")).mcp_servers,
    skills: (home) => path.join(home, ".agents", "skills"),
    // Codex keeps no header from its CLI, only bearer_token_env_var in its config.
    addUrl: (name, url, header) => (header ? null : ["mcp", "add", name, "--url", url]),
    addLocal: (name, argv) => ["mcp", "add", name, "--", ...argv],
    userScope: "",
    keepsToken: false,
    check: { args: ["mcp", "list", "--json"], parse: (out) => parseCodexList(out) },
    signIn: (name) => `run \`codex mcp login ${name}\``,
  },
  // OpenCode's global config and skills (opencode.ai/docs/skills); its add writes the remote server there, replacing one of that name.
  opencode: {
    bin: "opencode",
    add: (name, url) => ["mcp", "add", name, "--url", url],
    addRemote: (url) => ["mcp", "add", NAME, "--url", url, "--header", `Authorization=Bearer {env:${TOKEN_VAR}}`],
    servers: (home) => field(JSON.parse(fs.readFileSync(path.join(home, ".config", "opencode", "opencode.json"), "utf8")), "mcp"),
    skills: (home) => path.join(home, ".config", "opencode", "skills"),
    addUrl: (name, url, header) => ["mcp", "add", name, "--url", url, ...(header ? ["--header", header.replace(/:\s*/, "=")] : [])],
    addLocal: () => null, // OpenCode adds a local server only in its config
    userScope: "",
    keepsToken: false,
    check: { args: ["mcp", "list"], parse: (out) => parseOpencodeList(out) },
    signIn: (name) => `run \`opencode mcp auth ${name}\``,
  },
} satisfies Record<string, Driver>;
export type DriverId = keyof typeof DRIVERS;
// agent.harness as a driver: a value this desk doesn't know is Claude Code's.
export const driverOf = (id: string): DriverId => (isKeyOf(DRIVERS, id) ? id : "claude-code");

const sh = (s: string) => (/^[\w./:@=-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
const commandOf = (d: Driver, args: string[]) => [d.bin, ...args].map(sh).join(" ");

const urlOf = (u: unknown) => Result.getOrNull(Result.try({ try: () => new URL(String(u)), catch: () => null }));
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// cli.ts from source, cli.js in the published package.
// Joined, not a template: a browser bundle (site/) would take a template here for an asset to ship.
const CLI = fileURLToPath(new URL("cli" + path.extname(import.meta.filename ?? ""), import.meta.url));

// An Inbox desk's entry, on any port: its /mcp on a loopback address, or `inbox mcp` (once `desk mcp`) over stdio (bin/inbox, bin/inbox.cmd, or
// node on this desk's src/cli.ts) at the port `inbox mcp` takes from DESK_PORT as the desk does. Where that desk answers, or
// null: another server of the owner's may be named inbox, and a helpdesk's `mcp` isn't a desk's.
function deskOf(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const command = field(entry, "command");
  const args = field(entry, "args");
  // OpenCode's command is the whole argv, its variables `environment`.
  if (typeof command === "string" || Array.isArray(command)) {
    const rest: unknown[] = Array.isArray(args) ? args : [];
    const argv = (Array.isArray(command) ? command : [command, ...rest]).map(String);
    const prog = argv.at(-2) ?? "";
    const vars = field(entry, "env") ?? field(entry, "environment");
    const own = str(field(vars, "DESK_PORT")) ?? "";
    const port = own || (process.env.DESK_PORT ?? "") || "47823";
    const desk = argv.at(-1) === "mcp" && (/^(?:desk|inbox)(\.cmd)?$/i.test(prog.split(/[\\/]/).at(-1) ?? "") || prog === CLI);
    return desk ? `http://localhost:${port}` : null;
  }
  const at = urlOf(field(entry, "url"));
  return at && LOOPBACK.has(at.hostname) && at.pathname === "/mcp" ? at.origin : null;
}

// This desk's own entry: a desk's, at its port.
const desks = (entry: unknown, url: string) => {
  const at = urlOf(deskOf(entry));
  return !!at && at.port === urlOf(url)?.port;
};

// No config yet, or one that doesn't parse: none, and registering will say what's wrong.
function listed(d: Driver, home: string): Record<string, unknown> {
  const servers = Result.getOrNull(Result.try({ try: () => d.servers(home), catch: () => null }));
  return isRecord(servers) ? servers : {};
}

function server(d: Driver, home: string, name: string, url: string): "none" | "desk" | "other" {
  const servers = listed(d, home);
  if (!(name in servers)) return "none";
  return desks(servers[name], url) ? "desk" : "other";
}

// Where another server points or what it runs, so a desk's on another port reads as that.
function shown(entry: unknown): string {
  const url = field(entry, "url");
  const command = field(entry, "command");
  const args = field(entry, "args");
  if (typeof url === "string") return ` (${url})`;
  if (Array.isArray(command)) return ` (${command.map(String).join(" ")})`; // OpenCode's whole argv
  const rest: unknown[] = Array.isArray(args) ? args : [];
  return typeof command === "string" ? ` (${[command, ...rest].map(String).join(" ")})` : "";
}

// Your Claude Code's user-level MCP servers, by name, as its config has them: what an automation names is copied from here.
export const claudeServers = (): Record<string, unknown> => listed(DRIVERS["claude-code"], os.homedir());

// This desk's entry under any name: inbox, review-desk from before the rename, or the name Connect gave it beside another.
export function serverName(driver: DriverId, url: string): string | null {
  const servers = listed(DRIVERS[driver], os.homedir());
  return [...DESK_NAMES, ...Object.keys(servers)].find((n) => Object.hasOwn(servers, n) && desks(servers[n], url)) ?? null;
}

// A desk answers its /health; nothing there, or something else, means its entry was left by a desk that's gone.
const answers = (origin: string) =>
  Effect.promise(() =>
    fetch(`${origin}/health`, { signal: AbortSignal.timeout(1000) })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (b) => field(b, "ok") === true,
        () => false,
      ),
  );

// Where Connect registers this desk: inbox, or inbox in place of a desk's entry that no longer answers; else beside what
// has inbox, which it never touches: inbox-<port> beside another desk, inbox-desk beside a server that isn't one.
const slot = Effect.fnUntraced(function* (servers: Record<string, unknown>, url: string) {
  if (!Object.hasOwn(servers, NAME)) return { name: NAME, replaces: false };
  const desk = deskOf(servers[NAME]);
  if (desk && !(yield* answers(desk))) return { name: NAME, replaces: true };
  const port = urlOf(url)?.port ?? "";
  const names = [...(desk ? [] : [ALT]), `inbox-${port}`];
  for (let i = 2; names.every((n) => Object.hasOwn(servers, n)); i++) names.push(`inbox-${port}-${i}`);
  return { name: names.find((n) => !Object.hasOwn(servers, n))!, replaces: false };
});

const keeper = (held: unknown) => (deskOf(held) ? "your other desk keeps inbox" : `your server named inbox${shown(held)} keeps its name`);

// The skill the desk ships: not reading it is a broken install (a defect), never the owner's to fix.
const bundled = Effect.sync(() => fs.readdirSync(SKILL));
// Its SKILL.md names the folder it's installed in.
const bundledFile = (f: string, name = NAME) =>
  Effect.sync(() => {
    const b = fs.readFileSync(path.join(SKILL, f));
    if (f !== "SKILL.md" || name === NAME) return b;
    return Buffer.from(b.toString("utf8").replace(/^(---\r?\nname: )inbox(\r?\n)/, `$1${name}$2`));
  });

const readFile = (file: string) => Effect.try({ try: () => fs.readFileSync(file), catch: fsError("read", file) });

// The desk's skill names itself and its tools, as every version has (inbox_*, desk_* before; a zendesk_search isn't one);
// a skill of the owner's may have the same name.
const desksSkill = (text: string, name: string) =>
  new RegExp(String.raw`^---\r?\nname: ${name}\r?\n`).test(text) &&
  /\b(?:inbox|desk)_list\b/.test(text) &&
  /\b(?:inbox|desk)_item\b/.test(text);

type SkillState = AgentStatus["skill"]["state"] | "taken";

const skillState = Effect.fnUntraced(function* (dir: string): Effect.fn.Return<SkillState, FsError> {
  const file = path.join(dir, "SKILL.md");
  if (!fs.existsSync(file)) return "missing";
  if (!desksSkill((yield* readFile(file)).toString("utf8"), path.basename(dir))) return "taken";
  for (const f of yield* bundled) {
    const mine = path.join(dir, f);
    if (!fs.existsSync(mine) || !(yield* readFile(mine)).equals(yield* bundledFile(f, path.basename(dir)))) return "outdated";
  }
  return "installed";
});

// The desk's skill folder: inbox, or inbox-desk (then inbox-desk-2, …) while a skill of the owner's has the name.
const skillDir = Effect.fnUntraced(function* (
  parent: string,
): Effect.fn.Return<{ dir: string; state: AgentStatus["skill"]["state"] }, FsError> {
  for (let i = 1; ; i++) {
    const dir = path.join(parent, i === 1 ? NAME : i === 2 ? ALT : `${ALT}-${i - 1}`);
    const state = yield* skillState(dir);
    if (state !== "taken") return { dir, state };
  }
});

const copyCommand = (dir: string) => {
  const parent = path.dirname(dir);
  const name = path.basename(dir);
  if (name === NAME) return `mkdir -p ${sh(parent)} && cp -R ${sh(SKILL)} ${sh(parent)}/`;
  const rename = `s/^name: ${NAME}$/name: ${name}/ if $. == 2`;
  return `mkdir -p ${sh(dir)} && cp -R ${sh(SKILL)}/. ${sh(dir)}/ && perl -pi -e ${sh(rename)} ${sh(path.join(dir, "SKILL.md"))}`;
};

// What an agent's state asks of you, and what Connect runs for it, as connect below does: only what's missing.
export function plan(mcp: AgentStatus["mcp"], skill: AgentStatus["skill"]): Pick<AgentStatus, "needs" | "connect"> {
  const copies = skill.state === "missing" || skill.state === "outdated";
  return {
    needs: !mcp.connected || skill.state === "missing" ? "connect" : copies ? "update" : null,
    connect: [...(mcp.connected ? [] : [mcp.command]), ...(copies ? [skill.command] : [])],
  };
}

// The status, and whether Connect first removes a gone desk's inbox. HOME is read on every call, so tests can point it at a
// scratch directory.
const look = Effect.fnUntraced(function* (driver: DriverId, url: string): Effect.fn.Return<{ s: AgentStatus; replaces: boolean }, FsError> {
  const d: Driver = DRIVERS[driver];
  const home = os.homedir();
  const servers = listed(d, home);
  const as = serverName(driver, url);
  const at = as ? { name: as, replaces: false } : yield* slot(servers, url);
  const add = commandOf(d, d.add(at.name, url));
  const mcp = {
    connected: !!as,
    name: at.name,
    command: at.replaces && d.remove ? `${commandOf(d, d.remove(NAME))} && ${add}` : add,
  };
  const { dir, state } = yield* skillDir(d.skills(home));
  const skill = { state, path: path.join(dir, "SKILL.md"), command: copyCommand(dir) };
  const notes = [
    ...(DESK_NAMES.includes(at.name)
      ? []
      : [`${as ? "Connected" : "Connects"} as ${at.name}${Object.hasOwn(servers, NAME) ? `: ${keeper(servers[NAME])}` : ""}`]),
    ...(at.replaces ? [`Connect replaces inbox${shown(servers[NAME])}, left by a desk that isn't running`] : []),
    ...(path.basename(dir) === NAME ? [] : [`The skill is ${path.basename(dir)}: your skill named inbox keeps its name`]),
  ];
  return { s: { driver, mcp, skill, note: notes.length ? notes.join(". ") : null, ...plan(mcp, skill) }, replaces: at.replaces };
});

export const status = Effect.fn("agents.status")(function* (driver: DriverId, url: string): Effect.fn.Return<AgentStatus, FsError> {
  return (yield* look(driver, url)).s;
});

type RunError = CommandNotFound | CommandFailed | CommandTimeout | UnsafeArgument | Conflict;

const TIMEOUT = 60_000;

// Every failure ends with what to run yourself instead: `command`, the same registration.
const run = (bin: string, args: string[], command: string, timeout: number): Effect.Effect<void, RunError> =>
  Effect.flatMap(claudeSpawn(bin, args), (s) => {
    const summary = (why: string) =>
      `${bin} failed: ${(why || `Command failed: ${command}`).trim().split("\n").slice(-2).join(" ")}. Run it yourself: ${command}`;
    return runCommand(s, { timeout, missing: `${bin} isn't on PATH. Run it yourself: ${command}` }).pipe(
      Effect.asVoid,
      Effect.catchTags({
        CommandFailed: (e) =>
          Effect.fail(
            new CommandFailed({
              command: bin,
              code: e.code,
              signal: e.signal,
              stderr: e.stderr,
              ...(e.cause !== undefined && { cause: e.cause }),
              summary: summary(e.stderr || (e.cause instanceof Error ? e.cause.message : "")),
            }),
          ),
        CommandTimeout: () => Effect.fail(new CommandTimeout({ command: bin, timeoutMs: timeout, summary: summary("") })),
        CommandOutputTooLarge: (e) =>
          Effect.fail(new CommandFailed({ command: bin, code: null, signal: null, stderr: "", cause: e, summary: summary(e.message) })),
      }),
    );
  });

const copySkill = Effect.fnUntraced(function* (dir: string): Effect.fn.Return<void, FsError> {
  yield* Effect.try({
    try: () => {
      fs.mkdirSync(dir, { recursive: true });
    },
    catch: fsError("mkdir", dir),
  });
  for (const f of yield* bundled) {
    const content = yield* bundledFile(f, path.basename(dir));
    const to = path.join(dir, f);
    yield* Effect.try({
      try: () => {
        fs.writeFileSync(to, content);
      },
      catch: fsError("write", to),
    });
  }
});

// The copy Connect made before the rename: the skill's own files alone, named review-desk. Anything else there is the owner's.
const oldCopy = Effect.fnUntraced(function* (parent: string): Effect.fn.Return<string | null> {
  const dir = path.join(parent, OLD);
  const files = Result.getOrNull(Result.try({ try: () => fs.readdirSync(dir), catch: () => null }));
  const shipped = yield* bundled;
  // What Finder, Explorer or an editor leaves beside the desk's files doesn't make the folder the owner's.
  const junk = (f: string) => f.startsWith(".") || f.endsWith("~") || f === "Thumbs.db" || f === "desktop.ini";
  if (!files?.includes("SKILL.md") || files.some((f) => !junk(f) && !shipped.includes(f))) return null;
  const text = Result.getOrElse(Result.try({ try: () => fs.readFileSync(path.join(dir, "SKILL.md"), "utf8"), catch: () => "" }), () => "");
  return desksSkill(text, OLD) ? dir : null;
});

// What the desk installed before the rename, under the new names: the skill's copy in its folder and the MCP server as
// inbox at `url`, the old ones gone. Each thing it did is said as it's done; nothing for an agent it never connected.
const migrate = Effect.fnUntraced(function* (
  d: Driver,
  url: string,
  timeout: number,
  said: (line: string) => void,
): Effect.fn.Return<void, FsError | RunError> {
  const home = os.homedir();
  const parent = d.skills(home);
  const old = yield* oldCopy(parent);
  if (old) {
    const { dir, state } = yield* skillDir(parent);
    if (state !== "installed") yield* copySkill(dir);
    yield* Effect.try({
      try: () => {
        fs.rmSync(old, { recursive: true, force: true });
      },
      catch: fsError("remove", old),
    });
    said(`moved the Inbox skill from ${old} to ${dir}`);
  }
  // Only this desk's own: another tool's review-desk stays, and one at another desk's port is that desk's to rename (a
  // scratch desk on the owner's home would point inbox at itself). The new name may be another server's, and then the old one stays.
  if (server(d, home, OLD, url) !== "desk") return;
  const now = server(d, home, NAME, url);
  if (now === "other") {
    said(`kept ${d.bin}'s MCP server ${OLD}: ${NAME} is another server's name there`);
    return;
  }
  if (now === "none") yield* run(d.bin, d.add(NAME, url), commandOf(d, d.add(NAME, url)), timeout);
  if (!d.remove) return;
  yield* run(d.bin, d.remove(OLD), commandOf(d, d.remove(OLD)), timeout);
  said(`renamed ${d.bin}'s MCP server ${OLD} to ${NAME}`);
});

// Connect's copy goes stale whenever the skill changes, and what Connect did before the rename is renamed. Only on the
// owner's own desk, whatever its home is called yet: a scratch or test desk never writes to ~/.claude. What it did, in
// words, and what one agent's CLI or files failed, which never holds up the other agent.
export const refreshSkills = Effect.fn("agents.refreshSkills")(function* (deskHome: string, url: string): Effect.fn.Return<string[]> {
  const home = os.homedir();
  if (!ownersHome(deskHome, home)) return [];
  const done: string[] = [];
  const said = (line: string) => {
    done.push(line);
  };
  for (const d of Object.values(DRIVERS)) {
    const one = Effect.gen(function* () {
      yield* migrate(d, url, TIMEOUT, said);
      const { dir, state } = yield* skillDir(d.skills(home));
      if (state !== "outdated") return; // missing: an agent you didn't connect
      yield* copySkill(dir);
      said(`refreshed the Inbox skill at ${path.join(dir, "SKILL.md")}`);
    });
    yield* one.pipe(
      Effect.catch((e) =>
        Effect.sync(() => {
          said(`couldn't bring ${d.bin}'s Inbox skill and MCP server up to date: ${e.message}`);
        }),
      ),
    );
  }
  return done;
});

// Whether Connect hands your agent a desk's token itself; else it reads it from TOKEN_VAR in your shell.
export const keepsToken = (driver: DriverId): boolean => DRIVERS[driver].keepsToken;

// What to paste on another machine to give its agents a desk at `at` (https://<tailnet name>) with `token`: inbox pair --print.
export function remoteCommands(at: string, token: string): string[] {
  const skill = (dir: string) =>
    `mkdir -p ${dir}/${NAME} && curl -fsS -H ${sh(`Authorization: Bearer ${token}`)} ${at}/skill -o ${dir}/${NAME}/SKILL.md`;
  return [
    "# Claude Code",
    commandOf(DRIVERS["claude-code"], DRIVERS["claude-code"].addRemote(`${at}/mcp`, token)),
    skill("~/.claude/skills"),
    `# Codex, which reads the token from ${TOKEN_VAR}: put the export in your shell's profile`,
    commandOf(DRIVERS.codex, DRIVERS.codex.addRemote(`${at}/mcp`)),
    skill("~/.agents/skills"),
    `# OpenCode, which reads it from ${TOKEN_VAR} too`,
    commandOf(DRIVERS.opencode, DRIVERS.opencode.addRemote(`${at}/mcp`)),
    skill("~/.config/opencode/skills"),
    `export ${TOKEN_VAR}=${token}`,
  ];
}

// This machine's agent given a desk on another machine: its skill as that desk serves it, and its MCP server at `url` with
// `token`, replacing one already there for the same address (a device paired again). Another server or skill named inbox
// is yours to move first.
export const connectRemote = Effect.fn("agents.connectRemote")(function* (
  driver: DriverId,
  url: string,
  token: string,
  skill: string,
  { timeout = TIMEOUT }: { timeout?: number } = {},
): Effect.fn.Return<void, FsError | RunError> {
  const d: Driver = DRIVERS[driver];
  const home = os.homedir();
  const dir = path.join(d.skills(home), NAME);
  if ((yield* skillState(dir)) === "taken")
    return yield* new Conflict({
      message: `${path.join(dir, "SKILL.md")} is another skill named ${NAME}, not the desk's: move it, then connect again`,
    });
  const entry = listed(d, home)[NAME];
  const same = urlOf(field(entry, "url"))?.href === urlOf(url)?.href;
  if (entry !== undefined && !same)
    return yield* new Conflict({
      message: `${d.bin} has another MCP server named ${NAME}${shown(entry)}: remove it${d.remove ? ` (${commandOf(d, d.remove(NAME))})` : ""}, then connect again`,
    });
  yield* Effect.try({
    try: () => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "SKILL.md"), skill);
    },
    catch: fsError("write", path.join(dir, "SKILL.md")),
  });
  if (same && d.remove) yield* run(d.bin, d.remove(NAME), commandOf(d, d.remove(NAME)), timeout);
  return yield* run(d.bin, d.addRemote(url, token), commandOf(d, d.addRemote(url, "<token>")), timeout);
});

// Installs or refreshes the skill, registers the MCP server if it isn't yet (in place of a gone desk's inbox, or beside what
// keeps inbox), then lets go of the names from before the rename, saying each in `log`.
export const connect = Effect.fn("agents.connect")(function* (
  driver: DriverId,
  url: string,
  { timeout = TIMEOUT, log = () => {} }: { timeout?: number; log?: (line: string) => void } = {},
): Effect.fn.Return<AgentStatus, FsError | RunError> {
  const d: Driver = DRIVERS[driver];
  const { s, replaces } = yield* look(driver, url);
  if (s.skill.state !== "installed") yield* copySkill(path.dirname(s.skill.path));
  if (!s.mcp.connected) {
    const held = listed(d, os.homedir())[NAME];
    if (replaces && d.remove) yield* run(d.bin, d.remove(NAME), s.mcp.command, timeout);
    yield* run(d.bin, d.add(s.mcp.name, url), s.mcp.command, timeout);
    if (replaces) log(`replaced ${d.bin}'s MCP server ${NAME}${shown(held)}, left by a desk that isn't running`);
    else if (s.mcp.name !== NAME) log(`connected ${d.bin} as ${s.mcp.name}: ${keeper(held)}`);
  }
  yield* migrate(d, url, timeout, log);
  return yield* status(driver, url);
});

// ---------------------------------------------------------------- your MCP servers (Settings → MCP servers)

const AGENT_NAME: Record<DriverId, string> = { "claude-code": "Claude Code", codex: "Codex", opencode: "OpenCode" };
const CONFIG: Record<DriverId, (home: string) => string> = {
  "claude-code": (h) => claudeJson(h),
  codex: (h) => codexConfig(h),
  opencode: (h) => path.join(h, ".config", "opencode", "opencode.json"),
};
const HEADERS = ["headers", "http_headers", "env_http_headers", "bearer_token_env_var"];

// One entry of any agent's config: its URL, or its argv (OpenCode's command is the whole argv); never a header's value.
function rowOf(name: string, entry: unknown, url: string): McpServer {
  const at = str(field(entry, "url"));
  const command = field(entry, "command");
  const args = field(entry, "args");
  const rest: unknown[] = Array.isArray(args) ? args : [];
  const argv = Array.isArray(command) ? command : typeof command === "string" ? [command, ...rest] : [];
  const headers = HEADERS.some((k) => {
    const v = field(entry, k);
    return typeof v === "string" ? v !== "" : isRecord(v) && Object.keys(v).length > 0;
  });
  return { name, kind: at ? "http" : "stdio", target: at ?? argv.map(String).join(" "), headers, desk: desks(entry, url), used_by: [] };
}

// What your agent's own config file has, at user level: read, never run.
export function mcpServers(driver: DriverId, url: string): McpView {
  const home = os.homedir();
  const servers = listed(DRIVERS[driver], home);
  const d: Driver = DRIVERS[driver];
  return {
    agent: AGENT_NAME[driver],
    config: CONFIG[driver](home),
    servers: Object.entries(servers).map(([n, e]) => rowOf(n, e, url)),
    checked: false,
    add: `${d.bin} mcp add${d.userScope}`,
    header: d.addUrl("x", "https://x", "A: b") !== null,
    elsewhere: elsewhere(driver),
  };
}

// `claude mcp list`'s lines: "name: target - ✔ Connected", "! Needs authentication", "✘ Failed to connect — why".
const LISTED = /^(.+?): (.+) - (✔|!|✘) (.+)$/;
const STATE = { "✔": "connected", "!": "needs-auth", "✘": "failed" } as const;
export function parseMcpList(out: string): Seen[] {
  return out.split("\n").flatMap((line) => {
    const m = LISTED.exec(line.trim());
    if (!m) return [];
    const mark = m[3] ?? "";
    if (!isKeyOf(STATE, mark)) return [];
    const name = m[1]!;
    const target = m[2]!.replace(/ \((?:HTTP|SSE|stdio)\)$/, "");
    return [
      { name, target, status: { state: STATE[mark], detail: m[4]!.trim() }, ...(name.startsWith("claude.ai ") && { connector: true }) },
    ];
  });
}

// `codex mcp list --json`: it connects to none, so only what it knows of each one's sign-in.
const CODEX_AUTH = {
  o_auth: { state: "connected", detail: "Signed in" },
  not_logged_in: { state: "needs-auth", detail: "Not signed in" },
} as const;
function parseCodexList(out: string): Seen[] {
  const all = Result.getOrNull(Result.try({ try: (): unknown => JSON.parse(out), catch: () => null }));
  return (Array.isArray(all) ? all : []).flatMap((x: unknown) => {
    const name = str(field(x, "name"));
    const auth = str(field(x, "auth_status")) ?? "";
    if (!name || field(x, "enabled") === false || !isKeyOf(CODEX_AUTH, auth)) return [];
    const t = field(x, "transport");
    return [{ name, target: str(field(t, "url")) ?? str(field(t, "command")) ?? "", status: CODEX_AUTH[auth] }];
  });
}

// `opencode mcp list`: "✓ name connected", "⚠ name needs authentication", "✗ name failed", then its indented lines (a
// failure's why, then its URL or command), drawn with colors and box lines.
const OC_STATE = { "✓": "connected", "⚠": "needs-auth", "✗": "failed" } as const;
function parseOpencodeList(out: string): Seen[] {
  const seen: Seen[] = [];
  let at: { s: Seen; lines: string[] } | null = null;
  const done = () => {
    if (!at) return;
    at.s.target = at.lines.at(-1) ?? "";
    if (at.s.status.state === "failed" && at.lines.length > 1) at.s.status.detail = at.lines[0]!;
    seen.push(at.s);
    at = null;
  };
  for (const raw of out
    .replaceAll(String.fromCodePoint(27), "")
    .replaceAll(/\[[0-9;]*m/g, "")
    .split("\n")) {
    const line = raw.replace(/^[│●└┌\s]+/, "").trim();
    const m = /^([✓⚠✗])\s+(\S+)\s+(.+)$/.exec(line);
    const mark = m?.[1] ?? "";
    if (m && isKeyOf(OC_STATE, mark)) {
      done();
      at = { s: { name: m[2]!, target: "", status: { state: OC_STATE[mark], detail: m[3]!.trim() } }, lines: [] };
    } else if (at && line && raw.startsWith("│ ")) at.lines.push(line);
    else done();
  }
  done();
  return seen;
}

// Your agent's own check, run from your home so no repo's servers join in: each server's state, and what your login brings
// that no file lists (claude.ai's connectors).
export const checkMcp = Effect.fn("agents.checkMcp")(function* (driver: DriverId, url: string) {
  const view = mcpServers(driver, url);
  const d: Driver = DRIVERS[driver];
  const spawnAs = yield* claudeSpawn(d.bin, d.check.args);
  const out = yield* runCommand(spawnAs, { cwd: os.homedir(), timeout: 120_000, missing: `${d.bin} isn't on PATH` });
  const seen = d.check.parse(out);
  const servers = view.servers.map((s) => {
    const got = seen.find((x) => x.name === s.name);
    return got ? { ...s, status: got.status } : s;
  });
  const connectors = seen
    .filter((x) => x.connector && !servers.some((s) => s.name === x.name))
    .map((x): McpServer => ({
      name: x.name,
      kind: "connector",
      target: x.target,
      headers: false,
      desk: false,
      used_by: [],
      status: x.status,
    }));
  return { ...view, servers: [...servers, ...connectors].map((s) => signIn(d, s)), checked: true };
});

// What to run to sign in to one that needs it, in its agent's words.
const signIn = (d: Driver, s: McpServer): McpServer =>
  s.status?.state === "needs-auth"
    ? { ...s, status: { ...s.status, sign_in: s.kind === "connector" ? "connect it at claude.ai" : d.signIn(s.name) } }
    : s;

// Added at user level through your agent's own CLI, as you'd run it: a remote one by URL (a header where its CLI keeps
// one), or a local one's argv. Nothing replaces one you have.
export const addMcp = Effect.fn("agents.addMcp")(function* (driver: DriverId, url: string, b: McpAdd) {
  const name = b.name.trim();
  if (!/^[A-Za-z0-9][\w.-]{0,63}$/.test(name))
    return yield* new BadRequest({ message: "a server's name is letters, digits, ., _ and -, up to 64" });
  if (mcpServers(driver, url).servers.some((s) => s.name === name))
    return yield* new Conflict({ message: `you have a server named ${name}: remove it first, or pick another name` });
  const remote = b.url?.trim();
  const argv = (b.command ?? []).map((x) => x.trim()).filter(Boolean);
  if (Boolean(remote) === argv.length > 0) return yield* new BadRequest({ message: "give a URL or a command, not both" });
  if (remote && !/^https?:\/\//.test(remote)) return yield* new BadRequest({ message: "a server's URL starts with https:// or http://" });
  const header = b.header?.trim();
  if (header && !remote) return yield* new BadRequest({ message: "a header goes with a URL" });
  if (header && !/^[\w-]+:\s*\S/.test(header)) return yield* new BadRequest({ message: 'write the header as "Name: value"' });
  const d: Driver = DRIVERS[driver];
  const args = remote ? d.addUrl(name, remote, header ?? null) : d.addLocal(name, argv);
  if (!args)
    return yield* new BadRequest({
      message: remote
        ? `${AGENT_NAME[driver]} keeps no header from its CLI: add the server without it, then set bearer_token_env_var in ${CONFIG[driver](os.homedir())}`
        : `${AGENT_NAME[driver]} adds a local server only in its config: add it under mcp in ${CONFIG[driver](os.homedir())}`,
    });
  // The command to run yourself, shown on failure: never with the header's value.
  const masked = remote && header ? d.addUrl(name, remote, "<header>") : null;
  const yourself = commandOf(d, masked ?? args);
  yield* run(d.bin, args, yourself, TIMEOUT);
  return mcpServers(driver, url);
});

// Removed through your agent's CLI; this desk's own is Settings → Agent's, and OpenCode has no command for it.
export const removeMcp = Effect.fn("agents.removeMcp")(function* (driver: DriverId, url: string, name: string) {
  const row = mcpServers(driver, url).servers.find((s) => s.name === name);
  if (!row) return yield* new BadRequest({ message: `no server named ${name} in ${CONFIG[driver](os.homedir())}` });
  if (row.desk) return yield* new BadRequest({ message: "that's this desk's own server: Settings → Agent connects it" });
  const d: Driver = DRIVERS[driver];
  if (!d.remove)
    return yield* new BadRequest({ message: `OpenCode has no command to remove one: delete it from ${CONFIG[driver](os.homedir())}` });
  const args = d.remove(name);
  yield* run(d.bin, args, commandOf(d, args), TIMEOUT);
  return mcpServers(driver, url);
});

// ---------------------------------------------------------------- a server another of your agents has

// A server an automation names that the running agent's config lacks, as another of your agents keeps it: its URL and
// headers, or its command, args and env, each value resolved (${VAR}, {env:VAR}, a header's variable) for this run only.
export interface Borrowed {
  name: string;
  from: DriverId;
  url: string | null;
  headers: Record<string, string>;
  command: string | null;
  args: string[];
  env: Record<string, string>;
}

const resolve = (v: unknown) =>
  typeof v === "string"
    ? v.replaceAll(/\$\{(\w+)\}|\{env:(\w+)\}/g, (_, a: string | undefined, b: string | undefined) => process.env[a ?? b ?? ""] ?? "")
    : "";
const table = (v: unknown): Record<string, string> =>
  isRecord(v)
    ? Object.fromEntries(
        Object.entries(v).flatMap(([k, x]): [string, string][] => {
          const got = resolve(x);
          return got ? [[k, got]] : [];
        }),
      )
    : {};

// One agent's entry in its own words (Claude Code's headers, Codex's http_headers and the variables it reads them from,
// OpenCode's whole-argv command and environment).
function borrowedOf(name: string, from: DriverId, e: unknown): Borrowed {
  const url = str(field(e, "url")) ?? null;
  const headers = { ...table(field(e, "headers")), ...table(field(e, "http_headers")) };
  const fromEnv = field(e, "env_http_headers");
  if (isRecord(fromEnv))
    for (const [k, v] of Object.entries(fromEnv)) if (typeof v === "string" && process.env[v]) headers[k] = process.env[v];
  const bearer = str(field(e, "bearer_token_env_var"));
  if (bearer && process.env[bearer]) headers.Authorization = `Bearer ${process.env[bearer]}`;
  const command = field(e, "command");
  const argv = Array.isArray(command) ? command.map(String) : typeof command === "string" ? [command] : [];
  const args = field(e, "args");
  return {
    name,
    from,
    url,
    headers,
    command: url ? null : (argv[0] ?? null),
    args: url ? [] : [...argv.slice(1), ...(Array.isArray(args) ? args.map(String) : [])],
    env: { ...table(field(e, "env")), ...table(field(e, "environment")) },
  };
}

// A remote server with no static credentials that answers a bare request with 401 Bearer signs in with OAuth, and that
// login stays with the agent holding it. Unreachable counts as no sign-in needed: the run says what then fails.
const wantsOAuth = (url: string) =>
  Effect.promise(() =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "inbox", version: "0" } },
      }),
      signal: AbortSignal.timeout(5000),
    }).then(
      async (r) => {
        await r.body?.cancel();
        return r.status === 401 && /bearer/i.test(r.headers.get("www-authenticate") ?? "");
      },
      () => false,
    ),
  );

const DRIVER_IDS: readonly DriverId[] = ["claude-code", "codex", "opencode"];

// The servers named that `driver`'s config lacks, each from another of your agents for this run; one none has, or one
// whose OAuth sign-in only that other agent holds, fails the run naming the cause.
export const borrow = Effect.fnUntraced(function* (driver: DriverId, names: readonly string[]) {
  const home = os.homedir();
  const got: Borrowed[] = [];
  const gone: string[] = [];
  for (const name of names) {
    // A claude.ai connector comes only with Claude Code's login, never in a file.
    const from = name.startsWith("claude.ai ")
      ? undefined
      : DRIVER_IDS.find((d) => d !== driver && Object.hasOwn(listed(DRIVERS[d], home), name));
    const b = from ? borrowedOf(name, from, listed(DRIVERS[from], home)[name]) : null;
    if (!b || (!b.url && !b.command)) {
      gone.push(name);
      continue;
    }
    if (b.url && Object.keys(b.headers).length === 0 && (yield* wantsOAuth(b.url))) {
      const d: Driver = DRIVERS[driver];
      const steps = `run \`${commandOf(d, d.add(name, b.url))}\`, then ${d.signIn(name).replace(/^run /, "")}`;
      return yield* new McpServerNeedsLogin({ name, agent: AGENT_NAME[driver], from: AGENT_NAME[b.from], steps });
    }
    got.push(b);
  }
  if (gone.length) return yield* new McpServerMissing({ names: gone, agent: AGENT_NAME[driver] });
  return got;
});

// A borrowed server as Claude Code's --mcp-config entry.
export const claudeEntry = (b: Borrowed): Record<string, unknown> =>
  b.url
    ? { type: "http", url: b.url, ...(Object.keys(b.headers).length > 0 && { headers: b.headers }) }
    : { type: "stdio", command: b.command, args: b.args, ...(Object.keys(b.env).length > 0 && { env: b.env }) };

// Settings → MCP servers: your other agents' servers this one lacks, which a run naming one gets for that run.
function elsewhere(driver: DriverId): McpView["elsewhere"] {
  const home = os.homedir();
  const mine = listed(DRIVERS[driver], home);
  const seen = new Set<string>();
  return DRIVER_IDS.filter((d) => d !== driver).flatMap((d) =>
    Object.entries(listed(DRIVERS[d], home)).flatMap(([name, e]) => {
      if (Object.hasOwn(mine, name) || seen.has(name) || DESK_NAMES.includes(name) || deskOf(e)) return [];
      seen.add(name);
      const b = borrowedOf(name, d, e);
      return [{ name, agent: AGENT_NAME[d], target: b.url ?? [b.command ?? "", ...b.args].join(" ") }];
    }),
  );
}
