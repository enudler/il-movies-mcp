// Run with `npm run test:live`: asks the real sites, to notice when a chain changes its feed. Not part of `npm test`.
import assert from "node:assert/strict";
import test from "node:test";
import { SOURCES } from "../src/server.js";
import { israelNow } from "../src/showtimes.js";

const everywhere = () => true;
const tomorrow = new Date(Date.parse(`${israelNow()}Z`) + 86_400_000).toISOString().slice(0, 10);

const only = process.env.LIVE_CHAINS?.split(",");

for (const source of SOURCES.filter((s) => !only || only.includes(s.name))) {
  test(`${source.name}: cinemas, tomorrow's showings and upcoming dates look right`, async () => {
    const cinemas = await source.cinemas();
    assert.ok(cinemas.length >= 2 && cinemas.every((c) => c.name && c.city), "cinemas");
    const unplaced = cinemas.filter((c) => !(c.lat > 29 && c.lat < 34 && c.lng > 34 && c.lng < 36)).map((c) => c.name);
    assert.deepEqual(unplaced, [], "cinemas with no place in Israel: add coordinates");

    const skipped = [];
    const skip = (cinema, reason) => skipped.push(`${cinema}: ${reason}`);
    const rows = await source.showings(tomorrow, everywhere, skip);
    assert.ok(rows.length >= 10, `only ${rows.length} showings tomorrow`);
    for (const r of rows) {
      assert.match(r.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
      assert.equal(r.day, tomorrow);
      assert.ok(r.movie && r.cinema && Array.isArray(r.tags), JSON.stringify(r));
      assert.match(r.book_url, /^https:\/\//);
    }
    assert.ok(new Set(rows.map((r) => r.cinema)).size >= 2, "one cinema only");

    const days = new Set((await source.upcoming((c) => c.name === cinemas[0].name, skip)).map((r) => r.day));
    assert.ok(days.size >= 2, `upcoming covers ${days.size} day(s)`);
    assert.deepEqual(skipped, [], "cinemas that could not be read");
  });
}
