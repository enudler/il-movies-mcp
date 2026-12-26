import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { findShowtimes, movieDates, place } from "./showtimes.js";
import { fileStore } from "./store.js";
import { ravHen, yesPlanet } from "./sources/cineworld.js";
import * as cinemaCity from "./sources/cinemacity.js";
import * as movieland from "./sources/movieland.js";

export const SOURCES = [yesPlanet, ravHen, cinemaCity, movieland];
const WORDS = z.string().max(80);
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
// movie_dates changes nothing outside this server; it only notes on disk which dates it has seen.
const NOTES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const NEAR = {
  near: z.string().regex(/^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/, "lat,lng").optional().describe("Only cinemas around this point, as 'lat,lng' (e.g. '32.08,34.78' for Tel Aviv). Use the user's location, or the coordinates of the town they name"),
  within_km: z.number().positive().max(300).optional().describe("How far from near, in a straight line; 20 by default"),
};
const CHAIN = z.enum(SOURCES.map((s) => s.name)).optional().describe("Only this chain");

export const seenStore = fileStore(process.env.MOVIES_DATA_DIR || path.join(os.homedir(), ".il-movies-mcp"));

const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const wrap = (fn) => async (args) => {
  try {
    return text(await fn(args));
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] };
  }
};

export async function listCinemas({ chain, near, within_km }, sources = SOURCES) {
  const used = sources.filter((s) => !chain || s.name === chain);
  const results = await Promise.allSettled(used.map((s) => s.cinemas()));
  const { keep, km } = place({ near, within_km });
  const cinemas = results.flatMap((r) => r.value ?? []).filter((c) => keep("", c)).map(({ lat, lng, ...c }) => ({ ...c, ...(near && { km: km({ lat, lng }) }) }));
  return {
    cinemas: near ? cinemas.sort((a, b) => a.km - b.km) : cinemas,
    skipped: results.flatMap((r, i) => (r.status === "rejected" ? [{ chain: used[i].name, reason: String(r.reason?.message ?? r.reason) }] : [])),
  };
}

export function createServer(sources = SOURCES, store = seenStore) {
  const server = new McpServer({ name: "il-movies", version: "0.4.0" });

  server.tool(
    "find_showtimes",
    "Movie showtimes in Israeli cinemas (Yes Planet, Rav Hen, Cinema City, Movieland) for one day, earliest first. " +
      "Titles are the chains' Hebrew names, so search in Hebrew ('הנוקמים'); an English title works for any film Yes Planet or Rav Hen sell, in every chain. " +
      "When a movie search finds nothing, playing lists the titles showing that day. " +
      "To order: give the user book_url, the chain's own page for that showing, where they pick seats and pay; this server holds no seats and takes no payment. " +
      "Cinema City showtimes come from seret.co.il's listing and reach about a week ahead; its book_url is the cinema's page, where the user picks the showing again. " +
      "tags: 2d, 3d, imax, 4dx, vip, screenx, lounge, cinemax, dubbed, dubbed_he, dubbed_ru, original, subbed. dubbed covers every dubbing language; without dubbed_he or dubbed_ru the chain did not say which. original means not dubbed. seats_free_pct (Yes Planet, Rav Hen) is the share of seats still free. " +
      "With near, only cinemas within within_km are searched and each showing has km, the straight-line distance; where needs an exact word from the name, near does not. " +
      "A show that starts before 05:00 is listed under the evening before, so an after before 05:00 means the night that follows date (date 2026-12-20 with after 00:30 starts at 00:30 on 2026-12-21). " +
      "Chains that could not be read are listed under skipped; an entry with cinema means only that cinema could not be read, or only in part, so what is missing from the answer for it proves nothing. " +
      "A note about the last published date means date is beyond what those chains have published, so their empty answer does not mean nothing will play.",
    {
      movie: WORDS.optional().describe("Words from the title"),
      where: WORDS.optional().describe("Words from the cinema or city name, in Hebrew, e.g. 'ראשון לציון', 'פלאנט אילון', 'חיפה'"),
      ...NEAR,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD").optional().describe("Day in Israel; today when omitted"),
      after: z.string().regex(/^\d{2}:\d{2}$/, "HH:MM").optional().describe("Earliest start time, HH:MM. Before 05:00 means after midnight at the end of date. For today, never earlier than now"),
      chain: CHAIN,
      tag: z.string().max(20).optional().describe("Only showings with this tag, e.g. 'imax', 'vip', '3d', 'dubbed', 'dubbed_he', 'dubbed_ru', 'original'"),
    },
    READ,
    wrap((args) => findShowtimes(args, sources)),
  );

  server.tool(
    "movie_dates",
    "Every upcoming date the chains list a movie on, by cinema, including sold-out ones, and what opened lately. " +
      "dates lists each date with its cinemas and start times; a cinema appears once for each title it uses for the film. " +
      "sold_out_times are sold-out start times and sold_out on a date means everything listed is sold out. Only Yes Planet and Rav Hen say what is sold out; for Movieland and Cinema City an unmarked time may still be full. " +
      "opened lists the showings on a date and cinema the server first saw in the last opened_within_hours, each with book_url for picking seats and paying. " +
      "The server only notices a new date when this tool is called: the first call for a movie and where records what is already on sale and reports none of it; later calls with the same movie and where report what appeared since. " +
      "To learn when sales for a new date open (a premiere, next week's schedule), call it on a schedule, e.g. daily, and tell the user when opened is not empty. " +
      "An empty dates list with no note and nothing under skipped means the chains do not sell the movie there yet; keep checking. " +
      "A note saying no cinema matches the place means where matched nothing: correct where, since waiting will not help. A chain under skipped could not be read, so the empty list proves nothing about it. An entry under skipped with cinema means only that cinema could not be read, or only in part, so what is missing for it proves nothing. " +
      "Cinema City comes from seret.co.il's listing: its regular weekly schedule is there, one-off advance sales may not be.",
    {
      movie: WORDS.min(2).describe("Words from the title, in Hebrew; an English title works for any film Yes Planet or Rav Hen sell"),
      where: WORDS.optional().describe("Words from the cinema or city name, in Hebrew"),
      chain: CHAIN,
      opened_within_hours: z.number().positive().max(24 * 30).optional().describe("How far back opened looks; 24 by default. Set it to a bit more than the gap between scheduled checks"),
    },
    NOTES,
    wrap((args) => movieDates(args, sources, store)),
  );

  server.tool("list_cinemas", "The cinemas of each chain, with city. Use the names in find_showtimes' where. With near, only those within within_km, nearest first, each with km.", { chain: CHAIN, ...NEAR }, READ, wrap((args) => listCinemas(args, sources)));

  return server;
}

const safeEq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const MAX_BODY = 1024 * 1024;

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
      else reject(Object.assign(new Error("Payload too large"), { status: 413 }));
    });
    req.on("end", () => {
      try {
        resolve(size ? JSON.parse(Buffer.concat(chunks)) : undefined);
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

export function createHttpHandler(env = process.env, sources = SOURCES, store = seenStore) {
  const token = env.MCP_AUTH_TOKEN;
  if (!token || token.length < 16) throw new Error("MCP_AUTH_TOKEN (16+ characters) is required in http mode");

  return async (req, res) => {
    try {
      if (!URL.canParse(req.url, "http://x")) return void res.writeHead(400).end();
      const url = new URL(req.url, "http://x");
      if (url.pathname === "/healthz") return void res.writeHead(200).end("ok");
      if (url.pathname !== "/mcp") return void res.writeHead(404).end();
      if (!safeEq(req.headers.authorization ?? "", `Bearer ${token}`)) return void res.writeHead(401).end();
      if (req.method !== "POST") return void res.writeHead(405, { Allow: "POST" }).end();
      const body = await readJson(req);
      const server = createServer(sources, store);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        transport.close();
        server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      // Closing after the answer stops an oversize upload instead of reading the rest of it.
      if (!res.headersSent) res.writeHead(e?.status ?? 500, { Connection: "close" }).end(e?.status ? e.message : "error", () => req.destroy());
      if (!e?.status) console.error(e);
    }
  };
}
