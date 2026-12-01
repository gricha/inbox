// A home folder of the owner's for one test: its agents' configs, as files, under HOME (USERPROFILE on Windows).
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";

export function ownerHome(c: TestContext, files: Record<string, string>): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "desk-owner-home-"));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true });
    fs.writeFileSync(path.join(home, f), text);
  }
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  c.after(() => {
    for (const [k, v] of Object.entries(was)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  return home;
}

// An MCP server that signs in with OAuth: a bare request gets 401 with a Bearer challenge. Its /mcp URL.
export async function oauthServer(c: TestContext): Promise<string> {
  const server = http.createServer((_, res) => {
    res.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="http://127.0.0.1/.well-known/oauth-protected-resource"' });
    res.end();
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  c.after(() => server.close());
  const at = server.address();
  return `http://127.0.0.1:${typeof at === "object" && at ? at.port : 0}/mcp`;
}
