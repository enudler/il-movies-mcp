import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { findShowtimes, movieDates } from "./showtimes.js";
import { ravHen, yesPlanet } from "./sources/cineworld.js";
import * as cinemaCity from "./sources/cinemacity.js";
import * as movieland from "./sources/movieland.js";

export const SOURCES = [yesPlanet, ravHen, cinemaCity, movieland];
const CHAIN = z.enum(SOURCES.map((s) => s.name)).optional().describe("Only this chain");

const SEEN_FILE = path.join(process.env.DATA_DIR ?? path.join(import.meta.dirname, "..", "data"), "seen.json");
// ponytail: one JSON file, read and rewritten per call; calls are rare (a daily check), so no lock.
export const seenStore = {
  load: async () => JSON.parse(await fs.readFile(SEEN_FILE, "utf8").catch((e) => (e.code === "ENOENT" ? "{}" : Promise.reject(e)))),
  save: async (all) => {
    await fs.mkdir(path.dirname(SEEN_FILE), { recursive: true });
    await fs.writeFile(SEEN_FILE, JSON.stringify(all));
  },
};

const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 1) }] });
const wrap = (fn) => async (args) => {
  try {
    return text(await fn(args));
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] };
  }
};

export async function listCinemas({ chain }, sources = SOURCES) {
  const used = sources.filter((s) => !chain || s.name === chain);
  const results = await Promise.allSettled(used.map((s) => s.cinemas()));
  return {
    cinemas: results.flatMap((r) => r.value ?? []),
    skipped: results.flatMap((r, i) => (r.status === "rejected" ? [{ chain: used[i].name, reason: String(r.reason?.message ?? r.reason) }] : [])),
  };
}

export function createServer() {
  const server = new McpServer({ name: "il-movies", version: "0.1.0" });

  server.tool(
    "find_showtimes",
    "Movie showtimes in Israeli cinemas (Yes Planet, Rav Hen, Cinema City, Movieland) for one day, earliest first. " +
      "Titles are the chains' Hebrew names, so search in Hebrew ('הנוקמים'); an English title also finds Yes Planet and Rav Hen films. " +
      "When a movie search finds nothing, playing lists the titles showing that day. " +
      "To order: give the user book_url, the chain's own page for that showing, where they pick seats and pay; this server holds no seats and takes no payment. " +
      "Cinema City showtimes come from seret.co.il's listing and reach about a week ahead; its book_url is the cinema's page, where the user picks the showing again. " +
      "tags: 2d, 3d, imax, 4dx, vip, screenx, lounge, cinemax, dubbed, subbed. seats_free_pct (Yes Planet, Rav Hen) is the share of seats still free. " +
      "Yes Planet and Rav Hen list a show after midnight under the evening before. Chains that failed are listed under skipped.",
    {
      movie: z.string().optional().describe("Words from the title"),
      where: z.string().optional().describe("Words from the cinema or city name, in Hebrew, e.g. 'ראשון לציון', 'פלאנט אילון', 'חיפה'"),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD").optional().describe("Day in Israel; today when omitted"),
      after: z.string().regex(/^\d{2}:\d{2}$/, "HH:MM").optional().describe("Earliest start time; for today the default is now"),
      chain: CHAIN,
    },
    wrap((args) => findShowtimes(args, SOURCES)),
  );

  server.tool(
    "movie_dates",
    "Every upcoming date a movie can be booked for, by cinema, and what opened lately. " +
      "dates lists each date with its cinemas and start times. opened lists the showings on a date and cinema the server first saw in the last opened_within_hours, each with book_url for picking seats and paying. " +
      "The server only notices a new date when this tool is called: the first call for a movie and where records what is already on sale and reports none of it; later calls with the same movie and where report what appeared since. " +
      "To learn when sales for a new date open (a premiere, next week's schedule), call it on a schedule, e.g. daily, and tell the user when opened is not empty. " +
      "An empty dates list means the chains do not sell the movie yet; keep checking.",
    {
      movie: z.string().min(2).describe("Words from the title, in Hebrew; an English title also finds Yes Planet and Rav Hen films"),
      where: z.string().optional().describe("Words from the cinema or city name, in Hebrew"),
      chain: CHAIN,
      opened_within_hours: z.number().positive().max(24 * 30).optional().describe("How far back opened looks; 24 by default. Set it to a bit more than the gap between scheduled checks"),
    },
    wrap((args) => movieDates(args, SOURCES, seenStore)),
  );

  server.tool("list_cinemas", "The cinemas of each chain, with city. Use the names in find_showtimes' where.", { chain: CHAIN }, wrap((args) => listCinemas(args)));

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
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (c) => {
      data += c;
      if (data.length > MAX_BODY) {
        req.destroy();
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
      }
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : undefined);
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

export function createHttpHandler(env = process.env) {
  const token = env.MCP_AUTH_TOKEN;
  if (!token || token.length < 16) throw new Error("MCP_AUTH_TOKEN (16+ characters) is required in http mode");

  return async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      if (url.pathname === "/healthz") return void res.writeHead(200).end("ok");
      if (url.pathname !== "/mcp") return void res.writeHead(404).end();
      if (!safeEq(req.headers.authorization ?? "", `Bearer ${token}`)) return void res.writeHead(401).end();
      if (req.method !== "POST") return void res.writeHead(405, { Allow: "POST" }).end();
      const body = await readJson(req);
      const server = createServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        transport.close();
        server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (!res.headersSent) res.writeHead(e?.status ?? 500).end(e?.status ? e.message : "error");
      if (!e?.status) console.error(e);
    }
  };
}
