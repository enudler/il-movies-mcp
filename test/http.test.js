import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createHttpHandler } from "../src/server.js";
import { fileStore } from "../src/store.js";

const TOKEN = "test-token-0123456789";
const rows = [{ chain: "a", cinema: "אולם", city: "עיר", movie: "סרט", time: "2099-01-01T20:00", day: "2099-01-01", tags: [], book_url: "https://x" }];
const source = { name: "a", label: "a", cinemas: async () => [{ chain: "a", id: "1", name: "אולם", city: "עיר" }], showings: async () => rows, upcoming: async () => rows };

let server, url, dir;
before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "il-movies-"));
  server = http.createServer(createHttpHandler({ MCP_AUTH_TOKEN: TOKEN }, [source], fileStore(dir))).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await fs.rm(dir, { recursive: true });
});

const post = (body, token = TOKEN) =>
  fetch(`${url}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const call = async (name, args) => {
  const res = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return JSON.parse((await res.text()).split("data: ")[1]).result;
};

test("http mode refuses to start without a real token", () => {
  assert.throws(() => createHttpHandler({}), /MCP_AUTH_TOKEN/);
  assert.throws(() => createHttpHandler({ MCP_AUTH_TOKEN: "short" }), /MCP_AUTH_TOKEN/);
});

test("only the right bearer token reaches /mcp", async () => {
  assert.equal((await post({}, "wrong-token-0123456789")).status, 401);
  assert.equal((await post({}, `${TOKEN}x`)).status, 401);
  assert.equal((await fetch(`${url}/mcp`, { method: "POST" })).status, 401);
  assert.equal((await fetch(`${url}/mcp`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 405);
  assert.equal((await fetch(`${url}/other`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 404);
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
  const raw = await new Promise((resolve) => http.get({ host: "127.0.0.1", port: server.address().port, path: "//" }, (res) => resolve(res.statusCode)));
  assert.equal(raw, 400);
});

test("a broken or oversize body is refused", async () => {
  assert.equal((await post("{not json")).status, 400);
  assert.equal(await post(JSON.stringify({ pad: "x".repeat(1024 * 1024 + 1) })).then((r) => r.status, () => 413), 413);
});

test("tools answer over MCP, and bad arguments come back as an error result", async () => {
  const found = await call("find_showtimes", { date: "2099-01-01" });
  assert.equal(JSON.parse(found.content[0].text).showings[0].book_url, "https://x");
  const bad = await call("find_showtimes", { date: "tomorrow" });
  assert.ok(bad.isError && /YYYY-MM-DD/.test(bad.content[0].text));
  const missing = await call("movie_dates", {});
  assert.ok(missing.isError);
});

test("movie_dates keeps its baseline on disk between calls", async () => {
  const first = JSON.parse((await call("movie_dates", { movie: "סרט" })).content[0].text);
  assert.deepEqual([first.dates.length, first.opened], [1, []]);
  const saved = JSON.parse(await fs.readFile(path.join(dir, "seen.json"), "utf8"));
  assert.deepEqual(saved, { "סרט|": { a: { "2099-01-01|אולם": 0 } } });
});
