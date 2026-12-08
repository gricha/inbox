// Your grant for an item's agent to push to someone else's PR: set only from the window, never a post, pruned with the item.
import "./helpers/no-agent.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.ts";
import type { AskPlace, Inquiry } from "../src/types.ts";
import { reviewAsk, setup } from "./helpers/desk.ts";
import { run, runSync } from "./helpers/run.ts";
import { OWNER as WINDOW_HEADERS, stubAgents } from "./helpers/coordinator.ts";

const CONTEXT =
  "The owner asked me to fix the flaky planner test on this PR and push. I made the commit locally; inbox_ask says Push: no because it's someone else's PR, so I need their grant before I can publish it to the branch.";

async function desk(c: TestContext) {
  const fork = reviewAsk(8, { repo: "acme/web", head_repo: "carol/web" });
  const t = await setup([reviewAsk(7, { repo: "acme/web" }), fork], { settings: { "policy.judge": false, "review.auto_ai": false } });
  c.after(t.cleanup);
  await run(t.desk.sync());
  stubAgents(t.desk, () => {});
  const app = createApp(t.desk, 49401);
  const req = (method: string, path: string, headers: Record<string, string> = WINDOW_HEADERS, body?: unknown) =>
    app.request(`http://127.0.0.1:49401${path}`, {
      method,
      headers: { ...headers, ...(body !== undefined && { "content-type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const place = async (item_id: string) => {
    const a = await run(t.desk.ask({ text: "fix it and push", item_id }));
    return (await (await req("GET", `/api/asks/${a.id}`, {})).json()) as AskPlace;
  };
  return { ...t, req, place };
}

test("a grant from the window lets someone else's same-repo PR's agent push to its branch; inbox_ask says so", async (c) => {
  const t = await desk(c);
  assert.equal((await t.place("acme/web#7")).push, null, "read only without a grant");
  assert.equal((await t.req("POST", "/api/items/acme%2Fweb%237/push")).status, 200);
  const p = await t.place("acme/web#7");
  assert.deepEqual(p.push, { repo: "acme/web", branch: "change-7", granted: true });
  assert.equal(p.about?.whose, "theirs", "still someone else's: nothing to post");
  assert.equal((await run(t.desk.ask({ text: "x", item_id: "web#7" }))).item_id, "acme/web#7");
  assert.equal(t.desk.chat("acme/web#7").pushes, true, "the chat's switch reads it back");
  assert.equal(t.desk.itemAgentsView().find((a) => a.item === "acme/web#7")?.pushes, true, "Settings marks it");

  assert.equal((await t.req("DELETE", "/api/items/acme%2Fweb%237/push")).status, 200);
  assert.equal((await t.place("acme/web#7")).push, null, "off again");
});

test("Done keeps the grant: the PR's next push comes back with its agent still allowed", async (c) => {
  const t = await desk(c);
  assert.equal((await t.req("POST", "/api/items/acme%2Fweb%237/push")).status, 200);
  runSync(t.desk.act("acme/web#7", "done"));
  await run(t.desk.sync());
  assert.deepEqual((await t.place("acme/web#7")).push, { repo: "acme/web", branch: "change-7", granted: true });
});

test("a fork PR stays read only even with a grant", async (c) => {
  const t = await desk(c);
  assert.equal((await t.req("POST", "/api/items/acme%2Fweb%238/push")).status, 409, "refused");
  t.desk.store.putKvAt("push_grant:", "acme/web#8", { at: "2026-10-27T12:00:00Z", by: "you" });
  assert.equal((await t.place("acme/web#8")).push, null);
  assert.equal(t.desk.chat("acme/web#8").pushes, undefined, "no switch on a fork");
});

test("an agent can't set a grant: only the desk's window", async (c) => {
  const t = await desk(c);
  const res = await t.req("POST", "/api/items/acme%2Fweb%237/push", {});
  assert.equal(res.status, 403);
  assert.equal(t.desk.store.kvAt("push_grant:", "acme/web#7"), null);
  assert.equal((await t.req("DELETE", "/api/items/acme%2Fweb%237/push", {})).status, 403);
});

test("Allow on its agent's question sets the grant; Not now doesn't", async (c) => {
  const t = await desk(c);
  const ask = async () => {
    const res = await t.req(
      "POST",
      "/api/inquiries",
      {},
      {
        question: "Allow pushes to acme/web#7?",
        from: "Inbox agent · web#7",
        context: CONTEXT,
        item: "acme/web#7",
        options: [
          { answer: "Allow", next: "I push the commit I prepared to change-7, a plain push" },
          { answer: "Not now", next: "I answer with the commit for you to push yourself" },
        ],
      },
    );
    return ((await res.json()) as { inquiry: Inquiry }).inquiry;
  };
  const no = await ask();
  assert.equal((await t.req("POST", `/api/inquiries/${no.id}/answer`, WINDOW_HEADERS, { text: "Not now" })).status, 200);
  assert.equal(t.desk.pushGrant("acme/web#7"), false);
  const q = await ask();
  assert.equal(q.push, true);
  assert.equal((await t.req("POST", `/api/inquiries/${q.id}/answer`, {}, { text: "Allow" })).status, 403, "never the agent's own Allow");
  assert.equal(t.desk.pushGrant("acme/web#7"), false);
  assert.equal((await t.req("POST", `/api/inquiries/${q.id}/answer`, WINDOW_HEADERS, { text: "Allow" })).status, 200);
  assert.equal(t.desk.pushGrant("acme/web#7"), true);
  assert.equal((await t.place("acme/web#7")).push?.granted, true, "its next inbox_ask says Push: yes");
});

test("a grant goes when its PR merges", async (c) => {
  const t = await desk(c);
  runSync(t.desk.setPushGrant("acme/web#7", true));
  assert.ok(t.desk.store.kvAt("push_grant:", "acme/web#7"));
  const it = t.gh.items.get("acme/web#7")!;
  t.gh.items.set(it.id, { ...it, state: "merged", updated_at: new Date(Date.parse(it.updated_at) + 60_000).toISOString() });
  await run(t.desk.sync());
  assert.equal(t.desk.store.kvAt("push_grant:", "acme/web#7"), null);
});
