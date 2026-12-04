import { Effect } from "effect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ProjectDesign, ProjectMember, ProjectSide, ProjectView } from "../../../src/types.ts";
import { api, runUi } from "../api.ts";
import { age, cls, shortRef } from "../format.ts";
import { TEXT_BOX } from "../keys.ts";
import { useKeyed } from "../keyed.ts";
import { useShown } from "../pending.ts";
import { routeHash } from "../route.ts";
import { Avatar } from "./Avatar.tsx";
import { Composer, Mine, type Said } from "./Conversation.tsx";
import { CI, REVIEW } from "./Detail.tsx";
import { Diagram } from "./Diagram.tsx";
import { SaidText, withCode } from "./Prose.tsx";
import { RISK_BARS } from "../risk.ts";
import { Signal } from "./RowIcons.tsx";
import { SkLines } from "./Skeleton.tsx";
import { changesWord, StatusRow } from "./Status.tsx";

const ROLE = { core: "the change", supporting: "supporting", dropped: "dropped" };
const refOf = (id: string) => {
  const at = id.lastIndexOf("#");
  return `${id.slice(id.indexOf("/") + 1, at)}#${id.slice(at + 1)}`;
};

// A member's news as a mark: CI failing a red cross, approved a green tick.
export const Mark = ({ d, tone }: { d: string; tone: string }) => (
  <svg className={cls("i rv-mark", tone)} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path d={d} />
  </svg>
);

function Marks({ m }: { m: ProjectMember }) {
  const words = [m.state === "open" && m.draft ? "draft" : m.state, ...(m.state === "open" ? [`CI ${CI[m.ci]}`, REVIEW[m.review]] : [])];
  return (
    <span className="rv-marks" aria-label={words.join(" · ")}>
      {m.state !== "open" ? m.state : m.draft && "draft"}
      {m.state === "open" && m.ci === "red" && <Mark d="M4.5 4.5l7 7M11.5 4.5l-7 7" tone="t-bad" />}
      {m.state === "open" && m.review === "changes_requested" && <span className="t-warn">changes</span>}
      {m.state === "open" && m.review === "approved" && <Mark d="M3.5 8.5l3 3 6-7" tone="t-ok" />}
    </span>
  );
}

// A PR's project in its review's sidebar: the PRs of the change, in its order, the one on screen in the accent, and the way
// to its design (not on the design's own page).
export function ProjectList({ project, page = false }: { project: ProjectSide; page?: boolean }) {
  const repos = new Set(project.members.map((m) => m.repo)).size;
  return (
    <section className="rv-stack rv-project" aria-label="Project">
      <h2 className="rv-side-head">
        <span>{repos > 1 ? `One change across ${repos} repos` : "One change"}</span>
      </h2>
      <ol>
        {project.members.map((m) => (
          <li key={m.id}>
            <a
              className={cls("rv-member", m.id === project.current && "on", m.state !== "open" && "dim")}
              href={routeHash({ name: "review", id: m.id })}
              aria-current={m.id === project.current ? "page" : undefined}
              title={`${m.repo}#${m.number}${m.does ? `: ${m.does}` : ""}\n${m.title}`}
            >
              <span className="rv-step-dot" aria-hidden="true" />
              <span className="rv-mnum">{repos > 1 ? shortRef(m) : `#${m.number}`}</span>
              <span className="rv-mtitle">{m.title}</span>
              <Marks m={m} />
            </a>
          </li>
        ))}
      </ol>
      {!page && <DesignLink project={project} />}
    </section>
  );
}

// The way from a PR's review to its project's design.
export function DesignLink({ project }: { project: ProjectSide }) {
  return (
    <a className="rv-project-design" href={routeHash({ name: "project", id: project.id })}>
      {project.reviewed ? "Its design, reviewed" : "Review its design"}
    </a>
  );
}

const ROOM = 960; // px of the page's column (styles.css's @container pane), as a review's: narrower, the sidebar opens over the page
const roomy = () => (document.querySelector(".col")?.getBoundingClientRect().width ?? innerWidth) >= ROOM;

// A project's page: your agent's read of the PRs that make one change, to settle what it solves and how its parts fit before
// reading any one PR's code; your mark that you have; and the lead PR's conversation, where a comment on the design goes.
export function ProjectPage({
  id,
  loads,
  me,
  now,
  flash,
  onBack,
}: {
  id: string;
  loads: number; // bumped on every refresh
  me: string;
  now: number;
  flash: (text: string, error?: boolean) => void;
  onBack: () => void;
}) {
  const [v, setV] = useState<ProjectView | string | null>(null); // string: why it couldn't load
  const [poke, setPoke] = useState(0);
  const [text, setText] = useState("");
  const seq = useRef(0);
  const [room, setRoom] = useState(roomy); // the page's column has room for the sidebar beside the design
  const [over, setOver] = useState(false); // without room, its toggle opened the sidebar over the page
  // Measured before the first paint, so a narrow page never flashes its sidebar over the design.
  useLayoutEffect(() => {
    const fit = () => {
      const r = roomy();
      setRoom(r);
      if (r) setOver(false);
    };
    fit();
    const col = document.querySelector(".col");
    const watch = new ResizeObserver(fit);
    if (col) watch.observe(col);
    return () => {
      watch.disconnect();
    };
  }, []);
  useKeyed(`${id} ${loads} ${poke}`, (signal) => {
    const at = ++seq.current;
    runUi(
      api.project(id).pipe(
        Effect.match({
          onSuccess: (got) => {
            if (at === seq.current) setV(got);
          },
          onFailure: (e) => {
            if (at === seq.current) setV((cur) => (cur && typeof cur === "object" ? cur : e.message));
          },
        }),
      ),
      { signal },
    );
  });
  const view = typeof v === "object" ? v : null;
  // Your mark and your comments show at once, until the desk's read has them.
  const marked = useShown<"mark", boolean>(view, (_, on) => !!view && (view.reviewed !== null) === on);
  const inTalk = (s: Said) =>
    !!view?.talk.some((t) => (s.url && t.url === s.url) || (t.author.toLowerCase() === me.toLowerCase() && t.body.trim() === s.body));
  const said = useShown<string, Said>(view, (_, s) => inTalk(s));
  const saying = [...said.shown.values()].filter((s) => !inTalk(s));
  // Read again every 3 seconds while its design is being written or what you did isn't back yet.
  const waiting = !!view && (view.design_running !== null || saying.length > 0 || marked.shown.size > 0);
  useKeyed(waiting ? poke : null, () => {
    const t = setTimeout(() => {
      setPoke((p) => p + 1);
    }, 3000);
    return () => {
      clearTimeout(t);
    };
  });
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const t = e.target instanceof HTMLElement ? e.target : document.body;
      if (!t.closest(TEXT_BOX)) back.current();
    };
    window.addEventListener("keydown", h);
    return () => {
      window.removeEventListener("keydown", h);
    };
  }, []);

  if (v === null) return <div className="inquiry project" aria-busy="true" />;
  if (typeof v === "string")
    return (
      <div className="inquiry project">
        <p className="t-bad">{v}</p>
      </div>
    );
  const d = v.design;
  const reviewed = marked.shown.get("mark") ?? v.reviewed !== null;
  const lead = refOf(v.lead);

  function mark(on: boolean) {
    marked.show("mark", on);
    runUi(
      api.markDesign(id, on).pipe(
        Effect.match({
          onSuccess: () => {
            setPoke((p) => p + 1);
          },
          onFailure: (e) => {
            marked.drop("mark");
            flash(e.message, true);
          },
        }),
      ),
    );
  }
  function again() {
    runUi(
      api.writeDesign(id).pipe(
        Effect.match({
          onSuccess: () => {
            setPoke((p) => p + 1);
          },
          onFailure: (e) => {
            flash(e.message, true);
          },
        }),
      ),
    );
  }
  function send() {
    const body = text.trim();
    if (!body || !view) return;
    const key = `sending ${body}`;
    said.show(key, { convo: null, body, url: "" });
    setText("");
    runUi(
      api.comment(view.lead, body).pipe(
        Effect.match({
          onSuccess: ({ url }) => {
            said.drop(key);
            said.show(url, { convo: null, body, url });
            flash(`Commented on ${lead} on GitHub`);
            setPoke((p) => p + 1);
          },
          onFailure: (e) => {
            said.drop(key);
            setText((cur) => cur || body);
            flash(e.message, true);
          },
        }),
      ),
    );
  }

  const repos = v.repos.map((r) => r.split("/")[1]).join(", ");
  const roll = new Map((d?.rollout ?? []).map((r) => [r.id, r.why]));
  // The rollout's rows: each merged PR ticked, each deploy numbered with why it goes there, then the rest.
  const deploys: { key: string; step: number | "merged" | null; why: string; prs: ProjectMember[] }[] = [];
  for (const m of v.members) {
    const last = deploys.at(-1);
    if (m.step !== undefined && last?.step === m.step) last.prs.push(m);
    else deploys.push({ key: m.id, step: m.state === "merged" ? "merged" : (m.step ?? null), why: "", prs: [m] });
  }
  for (const g of deploys) g.why = [...new Set(g.prs.flatMap((m) => roll.get(m.id) ?? []))].filter(Boolean).join(" · ");
  const side = room || over;
  const holds = "its status and pull requests";
  return (
    <div className={cls("inquiry project", side && "side-open")}>
      {!room && (
        <button
          type="button"
          className={cls("act", "rv-side-toggle", !over && "rv-side-show")}
          aria-expanded={over}
          aria-controls="pj-side"
          aria-label={`${over ? "Hide" : "Show"} ${holds}`}
          title={`${over ? "Hide" : "Show"} ${holds}`}
          onClick={() => {
            setOver(!over);
          }}
        >
          <svg className="i" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 3.5h11v9h-11zM10 3.5v9" />
          </svg>
        </button>
      )}
      <div className="pj-main">
        <header className="rv-head">
          <h1 className="rv-title">{v.title}</h1>
          <p className="pj-meta">
            {v.open === v.members.length ? "" : `${v.open} open of `}
            {v.members.length} PRs in {repos}
            {d && (
              <>
                {" · "}
                <span title={new Date(d.at).toLocaleString()}>
                  read by {d.model}, {age(d.at, now)} ago
                </span>
              </>
            )}
          </p>
        </header>
        <div className="pj-acts">
          <button
            type="button"
            className={cls("act", !reviewed && "primary")}
            aria-pressed={reviewed}
            title={
              reviewed
                ? "You marked its design reviewed. Click to take that back"
                : "You've read its design, until another PR joins it. Nothing goes to GitHub"
            }
            onClick={() => {
              mark(!reviewed);
            }}
          >
            {reviewed && (
              <svg className="i" viewBox="0 0 16 16" aria-hidden="true">
                <path d="m3.5 8.5 3 3 6-7" />
              </svg>
            )}
            {reviewed ? "Design reviewed" : "Mark design reviewed"}
          </button>
          <button
            type="button"
            className="act"
            disabled={v.design_running !== null}
            title="Your agent reads its PRs' descriptions and diffs again"
            onClick={again}
          >
            Write again
          </button>
        </div>
        {v.design_running !== null && (
          <div className="pj-state" aria-busy="true">
            <p className="quiet">
              Your agent is reading its {v.members.length} PRs, since {age(v.design_running, now)} ago.
            </p>
            {!d && <SkLines count={4} />}
          </div>
        )}
        {v.design_error && <p className="pj-state t-bad">Its design failed: {v.design_error}</p>}
        {v.design_stale && v.design_running === null && (
          <p className="pj-state quiet">Written for other PRs than it has now: Write again reads these.</p>
        )}
        {!d && v.design_running === null && !v.design_error && (
          <p className="pj-state quiet">No design yet: your agent writes one when it's on your Inbox, or now with Write again.</p>
        )}
        {d && <Design d={d} />}
        {v.members.some((m) => m.step !== undefined) && (
          <section className="pj-part" aria-label="Rollout">
            <h2 className="d-head">
              Rollout <span className="quiet">the order to deploy them in</span>
            </h2>
            <ol className="pj-prs">
              {deploys.map((g) => (
                <li key={g.key} className="pj-deploy">
                  {g.step === "merged" ? (
                    <span className="pj-step" aria-label="Merged" title="Merged">
                      <Mark d="M3.5 8.5l3 3 6-7" tone="" />
                    </span>
                  ) : (
                    <span className="pj-step">{g.step ?? ""}</span>
                  )}
                  {g.why && <p className="pj-why">{withCode(g.why)}</p>}
                  {g.prs.map((m) => (
                    <a key={m.id} className={cls("pj-pr", m.state !== "open" && "dim")} href={routeHash({ name: "review", id: m.id })}>
                      <span className="pj-pr-top">
                        <span className="pj-ref">{shortRef(m)}</span>
                        <span className="pj-pr-title">{m.title}</span>
                        {m.role && m.role !== "core" && <span className="pj-role">{ROLE[m.role]}</span>}
                      </span>
                      {m.does && <span className="pj-does">{withCode(m.does)}</span>}
                    </a>
                  ))}
                </li>
              ))}
            </ol>
          </section>
        )}
        <section className="rv-convo pj-talk" aria-label={`Conversation on ${lead}`}>
          <h2 className="d-head">
            On {lead} <span className="quiet">where a comment on the design goes</span>
          </h2>
          {v.talk_error && <p className="cv-error">Couldn't load what people said: {v.talk_error}</p>}
          <article className="cv">
            {(v.talk.length > 0 || saying.length > 0) && (
              <ol className="cv-comments">
                {v.talk.map((t) => (
                  <li key={t.url || `${t.author} ${t.at}`}>
                    <p className="cv-who">
                      <span className="cv-author">
                        <Avatar login={t.author} />
                        {t.author}
                      </span>
                      <span>{age(t.at, now)}</span>
                    </p>
                    <div className="cv-body">
                      <SaidText text={t.body} />
                    </div>
                  </li>
                ))}
                {saying.map((s) => (
                  <Mine key={`said ${s.body}`} me={me} s={s} />
                ))}
              </ol>
            )}
            <Composer
              me={me}
              kind="rv-comment-input"
              label={`Comment on ${lead}`}
              value={text}
              onChange={setText}
              onSend={send}
              busy={false}
              title={`Comment on ${lead} on GitHub, as you`}
            />
          </article>
        </section>
      </div>
      {side && (
        <aside id="pj-side" className="rv-side" aria-label="Status and pull requests">
          <div className="rv-side-top" aria-hidden="true" />
          <ProjectStatus members={v.members} />
          <ProjectList page project={{ id: v.id, title: v.title, members: v.members, current: "", reviewed: v.reviewed }} />
        </aside>
      )}
    </div>
  );
}

// Your agent's read, top to bottom in the order you'd settle it: what goes wrong, how the PRs fix it, the choices, what has
// to hold between them, what's wrong across them, and what to ask.
function Design({ d }: { d: ProjectDesign }) {
  return (
    <>
      <section className="pj-part" aria-label="The problem">
        <h2 className="d-head">The problem</h2>
        <p className="pj-text">{withCode(d.problem)}</p>
      </section>
      <section className="pj-part" aria-label="The approach">
        <h2 className="d-head">The approach</h2>
        <p className="pj-text">{withCode(d.approach)}</p>
      </section>
      {d.diagrams.map((g) => (
        <Diagram key={g.id} graph={g.graph} title={g.title} caption={g.caption} />
      ))}
      {d.concerns.length > 0 && (
        <section className="pj-part" aria-label="Across the PRs">
          <h2 className="d-head">What's wrong across them</h2>
          <ul className="pj-list">
            {d.concerns.map((c) => (
              <li key={c.body}>
                {withCode(c.body)}
                {c.ids.length > 0 && <span className="pj-refs"> {c.ids.map(refOf).join(", ")}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.contracts.length > 0 && (
        <section className="pj-part" aria-label="Between the PRs">
          <h2 className="d-head">What they share</h2>
          <ul className="pj-list">
            {d.contracts.map((c) => (
              <li key={`${c.defined_in} ${c.name}`}>
                <code>{c.name}</code> <span className="quiet">{c.kind}</span>, from {refOf(c.defined_in)}
                {c.used_in.length > 0 && ` to ${c.used_in.map(refOf).join(", ")}`}
                {!c.holds && <span className="pj-break t-warn"> · {withCode(c.concern || "doesn't hold")}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.decisions.length > 0 && (
        <section className="pj-part" aria-label="Decisions">
          <h2 className="d-head">Decisions</h2>
          <ul className="pj-list">
            {d.decisions.map((x) => (
              <li key={x.choice}>
                <b>{withCode(x.choice)}</b>: {withCode(x.why)}
                {x.instead && <span className="quiet"> · not {withCode(x.instead)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.questions.length > 0 && (
        <section className="pj-part" aria-label="Questions">
          <h2 className="d-head">To ask the author</h2>
          <ul className="pj-list">
            {d.questions.map((q) => (
              <li key={q}>{withCode(q)}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const RISKS = ["low", "medium", "high"] as const;
type Risk = (typeof RISKS)[number];
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

// A project's Status, as a review's: its riskiest open PR's AI risk, how many of its open PRs pass their checks, and how big
// they are together; a click on one shows each PR's.
function ProjectStatus({ members }: { members: ProjectMember[] }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => (on: boolean) => {
    setOpen((o) => ({ ...o, [id]: on }));
  };
  const live = members.filter((m) => m.state === "open");
  if (!live.length) return null;
  const risk = live.reduce<Risk | null>((top, m) => (m.risk && (!top || RISKS.indexOf(m.risk) > RISKS.indexOf(top)) ? m.risk : top), null);
  const passing = live.filter((m) => m.ci === "green").length;
  const checks = live.some((m) => m.ci === "red")
    ? { said: "Checks failing", tone: "bad" }
    : live.some((m) => m.ci === "pending")
      ? { said: "Checks running", tone: "warn" }
      : { said: passing ? "Checks passing" : "No checks", tone: passing ? "good" : "" };
  const add = sum(live.map((m) => m.size.add));
  const del = sum(live.map((m) => m.size.del));
  const each = (say: (m: ProjectMember) => string) => (
    <ul className="rv-status-why">
      {live.map((m) => (
        <li key={m.id}>
          {shortRef(m)}: {say(m)}
        </li>
      ))}
    </ul>
  );
  return (
    <section className="rv-part" data-part="status" aria-label="Status">
      <h2 className="rv-side-head">
        <span>Status</span>
      </h2>
      <ol className="rv-status-list">
        {risk && (
          <StatusRow
            id="risk"
            said={`${risk[0]!.toUpperCase()}${risk.slice(1)} risk`}
            end={
              <span className="rv-signal" title={`${risk} risk: its riskiest PR's AI review`}>
                <Signal lit={RISK_BARS[risk]} />
              </span>
            }
            open={!!open.risk}
            setOpen={toggle("risk")}
          >
            {each((m) => (m.risk ? `${m.risk} risk` : "no AI review of this commit yet"))}
          </StatusRow>
        )}
        <StatusRow
          id="checks"
          said={checks.said}
          end={
            <span className="rv-status-count" title={`${passing} of ${live.length} open PRs passing their checks`}>
              <span className={`c-${checks.tone}`}>{passing}</span>/{live.length}
            </span>
          }
          open={!!open.checks}
          setOpen={toggle("checks")}
        >
          {each((m) => `checks ${CI[m.ci]}`)}
        </StatusRow>
        <StatusRow
          id="changes"
          said={changesWord(add, del, null)}
          end={
            <span className="rv-size" title={`${add} lines added, ${del} removed across its open PRs`}>
              <span className="add">+{add}</span> <span className="del">−{del}</span>
            </span>
          }
          open={!!open.changes}
          setOpen={toggle("changes")}
        >
          {each((m) => `+${m.size.add} −${m.size.del}`)}
        </StatusRow>
      </ol>
    </section>
  );
}
