#!/usr/bin/env node
import http from "node:http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createHttpHandler, createServer, seenStore, SOURCES } from "./server.js";
import { findShowtimes, movieDates } from "./showtimes.js";

const [command, ...rest] = process.argv.slice(2);

if (command === "find") {
  const [movie, where, date] = rest;
  console.log(JSON.stringify(await findShowtimes({ movie: movie || undefined, where: where || undefined, date }, SOURCES), null, 1));
} else if (command === "dates") {
  const [movie, where] = rest;
  console.log(JSON.stringify(await movieDates({ movie, where: where || undefined }, SOURCES, seenStore), null, 1));
} else if (process.env.MCP_TRANSPORT === "http") {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST || "127.0.0.1";
  http.createServer(createHttpHandler()).listen(port, host, () => console.error(`il-movies MCP on ${host}:${port}/mcp`));
} else {
  await createServer().connect(new StdioServerTransport());
}
