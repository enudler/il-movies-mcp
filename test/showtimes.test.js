import assert from "node:assert/strict";
import test from "node:test";
import { findShowtimes, israelNow, matcher, movieDates } from "../src/showtimes.js";

const show = (movie, time, cinema = "פלאנט אילון", extra = {}) => ({ chain: "a", cinema, city: "רמת גן", movie, time, tags: [], book_url: "u", ...extra });
const source = (name, rows) => ({ name, label: name, showings: async (date, keep) => rows.filter((r) => keep({ name: r.cinema, city: r.city })) });
const NOW = "2026-12-20T18:00";

test("title match ignores quotes, takes word parts and the English slug", () => {
  assert.ok(matcher('ד"ר דום')("הנוקמים: עלייתו של דר דום"));
  assert.ok(matcher("נתניה")("מובילנד בנתניה"));
  assert.ok(matcher("Rocky")("אני רוקי", "i play rocky"));
  assert.ok(!matcher("רוקי 2")("אני רוקי"));
});

test("Israel time, not UTC", () => {
  assert.equal(israelNow(new Date("2026-12-19T22:30:00Z")), "2026-12-20T00:30");
});

test("today hides shows that started; after sets the earliest start", async () => {
  const rows = [show("א", "2026-12-20T14:00"), show("א", "2026-12-20T21:00"), show("א", "2026-12-21T00:30")];
  const { showings } = await findShowtimes({}, [source("a", rows)], NOW);
  assert.deepEqual(showings.map((s) => s.time), ["2026-12-20T21:00", "2026-12-21T00:30"]);
  const other = await findShowtimes({ date: "2026-12-21", after: "10:00" }, [source("a", [show("א", "2026-12-21T09:00"), show("א", "2026-12-21T11:00")])], NOW);
  assert.deepEqual(other.showings.map((s) => s.time), ["2026-12-21T11:00"]);
});

test("a failed chain is skipped, the rest still answer, sorted by time", async () => {
  const broken = { name: "b", label: "b", showings: async () => { throw new Error("down"); } };
  const rows = [show("ב", "2026-12-20T22:00", "פלאנט חיפה"), show("א", "2026-12-20T20:00", "פלאנט אילון", { sold_out: true, aka: "x" })];
  const out = await findShowtimes({ where: "פלאנט" }, [broken, source("a", rows)], NOW);
  assert.deepEqual(out.skipped, [{ chain: "b", reason: "down" }]);
  assert.deepEqual(out.showings.map((s) => [s.movie, s.sold_out, "aka" in s]), [["א", true, false], ["ב", undefined, false]]);
});

test("no title match lists what is playing", async () => {
  const out = await findShowtimes({ movie: "avatar" }, [source("a", [show("א", "2026-12-20T20:00"), show("א", "2026-12-20T22:00")])], NOW);
  assert.deepEqual([out.showings, out.playing], [[], ["א"]]);
});

test("movie_dates: the first check is a baseline, later checks report only new date and cinema pairs", async () => {
  let saved = {};
  const store = { load: async () => structuredClone(saved), save: async (all) => (saved = all) };
  let rows = [show("א", "2026-12-20T20:00"), show("א", "2026-12-20T22:00"), show("א", "2026-12-19T20:00"), show("ב", "2026-12-22T20:00")];
  const src = { name: "a", label: "a", upcoming: async (isMovie) => rows.filter((r) => isMovie(r.movie)) };
  const first = await movieDates({ movie: "א" }, [src], store, NOW);
  assert.deepEqual([first.first_check, first.opened, first.dates.map((d) => d.date)], [true, [], ["2026-12-20"]]);
  assert.deepEqual(first.dates[0].cinemas[0].times, ["20:00", "22:00"]);

  rows = [...rows, show("א", "2026-12-20T23:30"), show("א", "2026-12-24T20:00"), show("א", "2026-12-20T21:00", "פלאנט חיפה")];
  const second = await movieDates({ movie: "א" }, [src], store, NOW);
  assert.equal(second.first_check, false);
  assert.deepEqual(second.opened.map((s) => [s.time, s.cinema]), [["2026-12-20T21:00", "פלאנט חיפה"], ["2026-12-24T20:00", "פלאנט אילון"]]);
  assert.deepEqual((await movieDates({ movie: "א" }, [src], store, NOW)).opened, []);

  const down = { ...src, upcoming: async () => { throw new Error("down"); } };
  assert.deepEqual((await movieDates({ movie: "א" }, [down], store, NOW)).skipped, [{ chain: "a", reason: "down" }]);
  assert.deepEqual((await movieDates({ movie: "א" }, [src], store, NOW)).opened, []);
});
