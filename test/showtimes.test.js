import assert from "node:assert/strict";
import test from "node:test";
import { businessDay, byTitle, findShowtimes, israelNow, matcher, movieDates, prune } from "../src/showtimes.js";

const show = (movie, time, cinema = "פלאנט אילון", extra = {}) => ({ chain: "a", cinema, city: "רמת גן", movie, time, day: businessDay(time), tags: [], book_url: "u", ...extra });
const source = (name, rows) => ({ name, label: name, showings: async (date, keep) => rows.filter((r) => keep({ name: r.cinema, city: r.city, lat: r.lat, lng: r.lng })).map(({ lat, lng, ...r }) => r) });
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

test("movie_dates: what is on sale at the first check is baseline; later dates are reported for the window, however often asked", async () => {
  let saved = {};
  const store = { load: async () => structuredClone(saved), save: async (all) => (saved = all) };
  const lateShow = show("א", "2026-12-22T00:30");
  let rows = [show("א", "2026-12-20T20:00"), show("א", "2026-12-20T22:00"), show("א", "2026-12-19T20:00"), lateShow, show("ב", "2026-12-22T20:00")];
  const src = (name) => ({ name, label: name, upcoming: async () => rows.map((r) => ({ ...r, chain: name })) });
  const down = { ...src("b"), upcoming: async () => { throw new Error("down"); } };
  const opened = (out) => out.opened.map((s) => [s.chain, s.time, s.cinema]);

  const first = await movieDates({ movie: "א" }, [src("a"), down], store, NOW);
  assert.deepEqual([first.opened, first.dates.map((d) => d.date), first.skipped], [[], ["2026-12-20", "2026-12-21"], [{ chain: "b", reason: "down" }]]);
  assert.deepEqual(first.dates[0].cinemas[0].times, ["20:00", "22:00"]);

  // 12-22 opens, and the late show of 12-21 must not have marked it as seen. Chain b answers for the first time: baseline only.
  rows = [...rows, show("א", "2026-12-20T23:30"), show("א", "2026-12-22T20:00"), show("א", "2026-12-20T21:00", "פלאנט חיפה")];
  const DAY2 = "2026-12-21T09:00";
  const expected = [["a", "2026-12-22T20:00", "פלאנט אילון"]];
  assert.deepEqual(opened(await movieDates({ movie: "א" }, [src("a"), src("b")], store, DAY2)), expected);
  assert.deepEqual(opened(await movieDates({ movie: "א" }, [src("a"), src("b")], store, "2026-12-21T20:00")), expected);
  assert.deepEqual(opened(await movieDates({ movie: "א" }, [src("a"), src("b")], store, "2026-12-22T10:00")), []);
  assert.deepEqual(opened(await movieDates({ movie: "א", opened_within_hours: 48 }, [src("a")], store, "2026-12-22T10:00")), expected);
});

test("a show before 05:00 belongs to the evening before, across a month end", () => {
  assert.deepEqual(["2026-12-20T00:30", "2027-01-01T04:59", "2026-12-20T05:00"].map(businessDay), ["2026-12-19", "2026-12-31", "2026-12-20"]);
});

test("after midnight, today is still last evening: the late shows left are listed", async () => {
  const rows = [show("א", "2026-12-20T22:00"), show("א", "2026-12-21T00:30"), show("א", "2026-12-21T01:30"), show("א", "2026-12-21T20:00")];
  const out = await findShowtimes({}, [source("a", rows.filter((r) => r.day === "2026-12-20"))], "2026-12-21T00:45");
  assert.deepEqual([out.date, out.showings.map((s) => s.time)], ["2026-12-20", ["2026-12-21T01:30"]]);
});

test("an English title found through one chain's alias brings the same Hebrew title from the others", () => {
  const rows = [show("חולית: חלק שלישי", "2026-12-20T18:00", "פלאנט", { aka: "dune part three" }), show("חולית חלק שלישי", "2026-12-20T19:00", "מובילנד"), show("חולית", "2026-12-20T20:00", "מובילנד")];
  assert.deepEqual(byTitle(rows, "Dune").map((s) => s.cinema), ["פלאנט", "מובילנד"]);
  assert.deepEqual(byTitle(rows.slice(1), "Dune"), []);
});

test("tag keeps only that format", async () => {
  const rows = [show("א", "2026-12-20T20:00", "פלאנט אילון", { tags: ["2d", "imax"] }), show("א", "2026-12-20T21:00")];
  assert.deepEqual((await findShowtimes({ tag: "IMAX" }, [source("a", rows)], NOW)).showings.map((s) => s.time), ["2026-12-20T20:00"]);
});

test("the seen file forgets past dates and the searches asked longest ago, and keeps a search with nothing yet", () => {
  const all = {
    old: { a: { "2026-12-01|x": 0 } },
    first: { a: { "2026-12-01|x": 0, "2026-12-25|x": 5 }, b: {} },
    second: { a: { "2026-12-20|x": 0 } },
  };
  assert.deepEqual(prune(all, "2026-12-20"), { old: { a: {} }, first: { a: { "2026-12-25|x": 5 }, b: {} }, second: { a: { "2026-12-20|x": 0 } } });
  assert.deepEqual(Object.keys(prune(all, "2026-12-20", 2)), ["first", "second"]);
});

const memory = () => {
  let saved = {};
  return { load: async () => structuredClone(saved), save: async (all) => (saved = structuredClone(all)), read: () => saved };
};
const one = (rows) => ({ name: "a", label: "a", upcoming: async () => rows() });

test("a movie with nothing on sale at the first check is reported when its first date opens", async () => {
  const store = memory();
  let rows = [];
  const src = one(() => rows);
  assert.deepEqual((await movieDates({ movie: "אווטאר" }, [src], store, NOW)).dates, []);
  rows = [show("אווטאר", "2026-12-25T20:00")];
  const later = await movieDates({ movie: "אווטאר" }, [src], store, "2026-12-21T09:00");
  assert.deepEqual(later.opened.map((s) => s.time), ["2026-12-25T20:00"]);
});

test("checks that overlap all keep their notes", async () => {
  const store = memory();
  const src = one(() => [show("א", "2026-12-25T20:00"), show("ב", "2026-12-25T20:00"), show("ג", "2026-12-25T20:00")]);
  await Promise.all(["א", "ב", "ג"].map((movie) => movieDates({ movie }, [src], store, NOW)));
  assert.deepEqual(Object.keys(store.read()).sort(), ["א|", "ב|", "ג|"]);
});

test("a late show still running after midnight is not reported as new", async () => {
  const store = memory();
  const src = one(() => [show("א", "2026-12-21T01:30")]);
  await movieDates({ movie: "א" }, [src], store, NOW);
  for (const now of ["2026-12-21T00:10", "2026-12-21T00:20"]) assert.deepEqual((await movieDates({ movie: "א" }, [src], store, now)).opened, []);
});

test("a title with no letters or digits is refused, not matched against everything", async () => {
  await assert.rejects(findShowtimes({ movie: "!!" }, [source("a", [show("א", "2026-12-20T20:00")])], NOW), /letter or digit/);
  await assert.rejects(movieDates({ movie: "__" }, [one(() => [])], memory(), NOW), /letter or digit/);
});

test("near keeps cinemas within the distance, gives km, and drops a cinema with no known place", async () => {
  const rows = [
    show("א", "2026-12-20T20:00", "פלאנט אילון", { lat: 32.1, lng: 34.827 }),
    show("א", "2026-12-20T20:10", "פלאנט חיפה", { lat: 32.79, lng: 35.0 }),
    show("א", "2026-12-20T20:20", "חדש"),
  ];
  const out = await findShowtimes({ near: "32.08,34.78" }, [source("a", rows)], NOW);
  assert.deepEqual(out.showings.map((s) => [s.cinema, s.km]), [["פלאנט אילון", 5]]);
  const wide = await findShowtimes({ near: "32.08,34.78", within_km: 100 }, [source("a", rows)], NOW);
  assert.deepEqual(wide.showings.map((s) => s.km), [5, 82]);
  assert.ok(!("km" in (await findShowtimes({}, [source("a", rows)], NOW)).showings[0]));
});

// Unlike `one`, these ask `keep` about each cinema, as the real sources do.
const listed = (name, rows) => ({ ...source(name, rows), upcoming: async (keep) => rows.filter((r) => keep({ name: r.cinema, city: r.city })) });
const haifaShow = (movie, time, extra) => show(movie, time, "פלאנט חיפה", { city: "חיפה", ...extra });

test("a place that matches no cinema says so, instead of looking like nothing is showing", async () => {
  const src = listed("a", [haifaShow("א", "2026-12-20T20:00", { lat: 32.79, lng: 35.0 })]);
  const found = await findShowtimes({ where: "Haifa", movie: "א" }, [src], NOW);
  assert.match(found.note, /No cinema matches this place/);
  assert.deepEqual([found.showings, found.skipped, "playing" in found], [[], [], false]);
  const dated = await movieDates({ movie: "א", where: "Haifa" }, [src], memory(), NOW);
  assert.match(dated.note, /No cinema matches this place/);
  assert.deepEqual([dated.dates, dated.opened, dated.skipped], [[], [], []]);
  assert.match((await findShowtimes({ near: "29.55,34.95" }, [src], NOW)).note, /No cinema matches this place.*within_km/);
  assert.doesNotMatch(found.note, /within_km|leave chain out/);
  assert.match((await findShowtimes({ where: "Haifa", chain: "a" }, [src], NOW)).note, /leave chain out/);
  assert.match((await movieDates({ movie: "א", where: "Haifa", chain: "a" }, [src], memory(), NOW)).note, /leave chain out/);
});

test("a known place with nothing to show, or no place at all, gets no note", async () => {
  const src = listed("a", [haifaShow("א", "2026-12-20T14:00")]);
  for (const args of [{ where: "חיפה" }, {}]) assert.ok(!("note" in (await findShowtimes(args, [src], NOW))));
  for (const args of [{ movie: "ב", where: "חיפה" }, { movie: "ב" }]) assert.ok(!("note" in (await movieDates(args, [src], memory(), NOW))));
});

test("a failed chain may have the place, so there is no unknown-place note", async () => {
  const down = async () => {
    throw new Error("down");
  };
  const sources = [listed("a", [haifaShow("א", "2026-12-20T20:00")]), { name: "b", label: "b", showings: down, upcoming: down }];
  for (const out of [await findShowtimes({ where: "Haifa" }, sources, NOW), await movieDates({ movie: "א", where: "Haifa" }, sources, memory(), NOW)]) {
    assert.ok(!("note" in out));
    assert.deepEqual(out.skipped, [{ chain: "b", reason: "down" }]);
  }
});

const failing = async () => {
  throw new Error("down");
};
const untitled = (name) => ({ ...listed(name, []), titles: failing });
const TITLES_DOWN = { chain: "t", reason: "English titles: down" };

test("an English search that finds nothing while titles fail names the chain and saves nothing", async () => {
  const sources = [listed("a", [show("חולית", "2026-12-20T20:00")]), untitled("t")];
  const store = memory();
  store.save = async () => assert.fail("saved");
  for (const chain of [undefined, "a"]) {
    assert.deepEqual((await findShowtimes({ movie: "dune", chain }, sources, NOW)).skipped, [TITLES_DOWN]);
    const dated = await movieDates({ movie: "dune", chain }, sources, store, NOW);
    assert.deepEqual([dated.dates, dated.opened, dated.skipped], [[], [], [TITLES_DOWN]]);
  }
});

test("after a title failure the next good check reports no old dates, and earlier notes are kept", async () => {
  const rows = [show("חולית", "2026-12-25T20:00")];
  let titles = failing;
  const sources = [listed("a", rows), { ...listed("t", []), titles: () => titles() }];
  const store = memory();
  const check = () => movieDates({ movie: "dune" }, sources, store, NOW);
  await check();
  titles = async () => [{ movie: "חולית", aka: "dune" }];
  assert.deepEqual((await check()).opened, []);
  const notes = structuredClone(store.read());
  titles = failing;
  await check();
  assert.deepEqual(store.read(), notes);
  titles = async () => [{ movie: "חולית", aka: "dune" }];
  rows.push(show("חולית", "2026-12-26T20:00"));
  assert.deepEqual((await check()).opened.map((s) => s.time), ["2026-12-26T20:00"]);
});

test("a chain whose showings and titles both fail is listed once, and nothing is saved", async () => {
  const store = memory();
  const sources = [listed("a", []), { ...untitled("t"), upcoming: failing }];
  const out = await movieDates({ movie: "dune" }, sources, store, NOW);
  assert.deepEqual(out.skipped, [{ chain: "t", reason: "down" }]);
  assert.deepEqual(store.read(), {});
});

test("a failed title source changes nothing for a Hebrew search, or an English one that matches", async () => {
  const sources = [listed("a", [show("חולית", "2026-12-20T20:00", "פלאנט אילון", { aka: "dune" })]), untitled("t")];
  for (const movie of ["חולית", "אווטאר", "dune"]) {
    const store = memory();
    assert.deepEqual((await findShowtimes({ movie }, sources, NOW)).skipped, []);
    assert.deepEqual((await movieDates({ movie }, sources, store, NOW)).skipped, []);
    assert.deepEqual(Object.keys(store.read()), [`${movie}|`]);
  }
});

test("a query mixing Hebrew and English words saves nothing while titles fail", async () => {
  let titles = failing;
  const sources = [listed("a", [show("חולית", "2026-12-25T20:00")]), { ...listed("t", []), titles: () => titles() }];
  const store = memory();
  const check = () => movieDates({ movie: "dune חולית" }, sources, store, NOW);
  assert.deepEqual((await check()).skipped, [TITLES_DOWN]);
  assert.deepEqual(store.read(), {});
  titles = async () => [{ movie: "חולית", aka: "dune" }];
  const later = await check();
  assert.deepEqual([later.dates.map((d) => d.date), later.opened], [["2026-12-25"], []]);
});

// The stub source ignores the date asked for, so each call gets the rows of one business day only.
const starts = async (now, args, times) => {
  const out = await findShowtimes(args, [source("a", times.map((t) => show("א", t)))], now);
  return [out.date, out.showings.map((s) => s.time)];
};

test("today, after never brings back a show that started, and a small-hours after is the coming night", async () => {
  const times = ["2026-12-20T14:00", "2026-12-20T21:00", "2026-12-21T00:45"];
  const left = ["2026-12-20", ["2026-12-20T21:00", "2026-12-21T00:45"]];
  assert.deepEqual(await starts(NOW, { after: "13:00" }, times), left);
  assert.deepEqual(await starts(NOW, { date: "2026-12-20", after: "13:00" }, times), left);
  assert.deepEqual(await starts(NOW, { after: "00:30" }, times), ["2026-12-20", ["2026-12-21T00:45"]]);
});

test("another date: an after before 05:00 is the night that follows it, across a year end", async () => {
  const times = ["2026-12-25T14:00", "2026-12-25T21:00", "2026-12-26T00:15", "2026-12-26T00:45"];
  assert.deepEqual((await starts(NOW, { date: "2026-12-25", after: "00:30" }, times))[1], ["2026-12-26T00:45"]);
  const limit = ["2026-12-25T21:00", "2026-12-26T04:59"];
  assert.deepEqual((await starts(NOW, { date: "2026-12-25", after: "04:59" }, limit))[1], ["2026-12-26T04:59"]);
  assert.deepEqual((await starts(NOW, { date: "2026-12-25", after: "05:00" }, limit))[1], limit);
  assert.deepEqual((await starts(NOW, { date: "2026-12-31", after: "00:30" }, ["2026-12-31T21:00", "2027-01-01T00:45"]))[1], ["2027-01-01T00:45"]);
});

test("after midnight and at the change of day, after still starts no earlier than now", async () => {
  const night = ["2026-12-20T22:00", "2026-12-21T00:30", "2026-12-21T01:30"];
  for (const after of ["23:00", "00:30"]) assert.deepEqual(await starts("2026-12-21T00:45", { after }, night), ["2026-12-20", ["2026-12-21T01:30"]]);
  assert.deepEqual(await starts("2026-12-21T04:59", { after: "04:00" }, ["2026-12-21T04:30", "2026-12-21T04:59"]), ["2026-12-20", ["2026-12-21T04:59"]]);
  assert.deepEqual(await starts("2026-12-21T05:00", { after: "00:30" }, ["2026-12-21T14:00", "2026-12-22T00:45"]), ["2026-12-21", ["2026-12-22T00:45"]]);
});

const BIRDS = ["אנגרי בירדס 3", "אנגרי בירדס הסרט 3", "אנגרי בירדס 3 (מדובב)"];
const chainOf = (name, movie, extra) => listed(name, [show(movie, "2026-12-20T20:00", name, { chain: name, ...extra })]);

test("one film under each chain's own name is found by any of them, in both tools", async () => {
  const sources = [chainOf("cc", BIRDS[0]), chainOf("yp", BIRDS[1], { aka: "the angry birds movie 3" }), chainOf("ml", BIRDS[2])];
  for (const movie of ["angry birds", BIRDS[1], BIRDS[0]]) {
    const found = await findShowtimes({ movie }, sources, NOW);
    assert.deepEqual(found.showings.map((s) => [s.cinema, s.movie]), [["cc", BIRDS[0]], ["ml", BIRDS[2]], ["yp", BIRDS[1]]], movie);
    const dated = await movieDates({ movie }, sources, memory(), NOW);
    assert.deepEqual(dated.dates[0].cinemas.map((c) => c.movie), [BIRDS[0], BIRDS[2], BIRDS[1]], movie);
  }
  assert.equal(byTitle([show(BIRDS[0], NOW)], BIRDS[1]).length, 1);
});

test("another sequel number is another film, and the filler word alone does not match everything", () => {
  const titles = (list, query) => byTitle(list.map((t) => show(t, NOW)), query).map((s) => s.movie);
  assert.deepEqual(titles(["אנגרי בירדס 2", "אנגרי בירדס 13", "אנגרי בירדס הסרט 3"], "אנגרי בירדס 3"), ["אנגרי בירדס הסרט 3"]);
  assert.deepEqual(titles(["אנגרי בירדס 3", "לגו הסרט"], "הסרט"), ["לגו הסרט"]);
  assert.deepEqual(titles(["אנגרי בירדס 3", "הסרט"], "הסרט"), ["הסרט"]);
  assert.deepEqual(titles(["אנגרי בירדס 3", "הסרט"], "הסרט 3"), []);
});

test("language notes merge titles; a lecture about the film stays separate", () => {
  const rows = ["חולית: חלק שלישי", "חולית חלק שלישי (מדובב לרוסית)", "חולית חלק שלישי - מדובב", "חולית: חלק שלישי - הרצאה ברוסית"].map((t) => show(t, NOW, "x", t === "חולית: חלק שלישי" ? { aka: "dune part three" } : {}));
  assert.deepEqual(byTitle(rows, "dune"), rows.slice(0, 3));
});

test("a dubbing note in the query is ignored, unless the query is only that note", () => {
  const rows = [show(BIRDS[0], NOW), show(BIRDS[1], NOW), show("לגו (מדובב)", NOW)];
  const titles = (query) => byTitle(rows, query).map((s) => s.movie);
  for (const movie of [BIRDS[2], `${BIRDS[0]} - מדובב`]) assert.deepEqual(titles(movie), BIRDS.slice(0, 2), movie);
  assert.deepEqual(titles("(מדובב)"), ["לגו (מדובב)"]);
});

test("movie_dates: a cinema read in part from the first check still reports what opens later", async () => {
  const rows = [show("א", "2026-12-25T20:00")];
  const partly = { ...listed("a", rows), upcoming: async (keep, skip) => (skip("x", "1 unread"), rows) };
  const store = memory();
  const check = async () => (await movieDates({ movie: "א" }, [partly], store, NOW)).opened.map((s) => s.time);
  assert.deepEqual(await check(), []);
  rows.push(show("א", "2026-12-26T20:00"));
  assert.deepEqual(await check(), ["2026-12-26T20:00"]);
});

test("tag dubbed takes every language, a language tag only its own", async () => {
  const rows = [show("א", "2026-12-20T20:00", "x", { tags: ["dubbed", "dubbed_he"] }), show("א", "2026-12-20T21:00", "x", { tags: ["dubbed", "dubbed_ru"] })];
  const times = async (tag) => (await findShowtimes({ tag }, [source("a", rows)], NOW)).showings.map((s) => s.time.slice(11));
  assert.deepEqual([await times("dubbed"), await times("dubbed_ru")], [["20:00", "21:00"], ["21:00"]]);
});

const SOLD = { sold_out: true };

test("movie_dates marks sold-out times, and a date only when everything listed is sold out", async () => {
  const rows = [
    show("א", "2026-12-25T17:00", "x", SOLD),
    show("א", "2026-12-25T19:00", "x", SOLD),
    show("א", "2026-12-26T17:00", "x", SOLD),
    show("א", "2026-12-26T21:00", "x", SOLD),
    show("א", "2026-12-26T21:00", "x", { sold_out: false }),
    show("א", "2026-12-27T17:00", "x", SOLD),
    show("א", "2026-12-27T18:00", "y"),
  ];
  const { dates } = await movieDates({ movie: "א" }, [one(() => rows)], memory(), NOW);
  assert.deepEqual(dates.map((d) => [d.date, d.sold_out, d.cinemas.map((c) => [c.cinema, c.times, c.sold_out_times])]), [
    ["2026-12-25", true, [["x", ["17:00", "19:00"], ["17:00", "19:00"]]]],
    ["2026-12-26", undefined, [["x", ["17:00", "21:00", "21:00"], ["17:00"]]]],
    ["2026-12-27", undefined, [["x", ["17:00"], ["17:00"]], ["y", ["18:00"], undefined]]],
  ]);
  assert.ok(!("sold_out" in dates[1]) && !("sold_out_times" in dates[2].cinemas[1]));
});

test("a new date that is already sold out is still reported as opened", async () => {
  const store = memory();
  let rows = [];
  const check = () => movieDates({ movie: "א" }, [one(() => rows)], store, NOW);
  await check();
  rows = [show("א", "2026-12-25T20:00", "x", SOLD)];
  assert.deepEqual((await check()).opened.map((s) => [s.time, s.sold_out]), [["2026-12-25T20:00", true]]);
});

test("a cinema with two titles of one film gets an entry for each", async () => {
  const rows = [show(BIRDS[0], "2026-12-25T17:00"), show(BIRDS[2], "2026-12-25T18:00")];
  const { dates } = await movieDates({ movie: BIRDS[0] }, [one(() => rows)], memory(), NOW);
  assert.deepEqual(dates[0].cinemas.map((c) => [c.movie, c.times]), [[BIRDS[0], ["17:00"]], [BIRDS[2], ["18:00"]]]);
});

// Like the real sources: a cinema in `broken` is reported to skip and its rows are left out.
const patchy = (rows, broken) => ({
  ...listed("a", rows),
  upcoming: async (keep, skip) => {
    for (const cinema of broken) skip(cinema, "down");
    return rows.filter((r) => keep({ name: r.cinema, city: r.city }) && !broken.has(r.cinema));
  },
});

test("movie_dates: a cinema skipped at the first checks gets its baseline when it answers, and reports only what opens later", async () => {
  const rows = [show("א", "2026-12-25T20:00"), show("א", "2026-12-25T21:00", "פלאנט חיפה")];
  const broken = new Set(["פלאנט חיפה"]);
  const store = memory();
  const check = async () => (await movieDates({ movie: "א" }, [patchy(rows, broken)], store, NOW)).opened.map((s) => [s.cinema, s.time]);
  const first = await movieDates({ movie: "א" }, [patchy(rows, broken)], store, NOW);
  assert.deepEqual(first.skipped, [{ chain: "a", cinema: "פלאנט חיפה", reason: "down" }]);
  assert.deepEqual(await check(), []);
  assert.equal(store.read()["א|"].a["~פלאנט חיפה"], 0);
  broken.clear();
  assert.deepEqual(await check(), []);
  assert.ok(!("~פלאנט חיפה" in store.read()["א|"].a));
  rows.push(show("א", "2026-12-26T20:00", "פלאנט חיפה"));
  assert.deepEqual(await check(), [["פלאנט חיפה", "2026-12-26T20:00"]]);
});

test("movie_dates: a cinema that had nothing when first read reports its first sale", async () => {
  const rows = [show("א", "2026-12-25T20:00")];
  const broken = new Set(["פלאנט חיפה"]);
  const store = memory();
  const check = () => movieDates({ movie: "א" }, [patchy(rows, broken)], store, NOW);
  await check();
  broken.clear();
  await check();
  rows.push(show("א", "2026-12-26T20:00", "פלאנט חיפה"));
  assert.deepEqual((await check()).opened.map((s) => s.time), ["2026-12-26T20:00"]);
});

test("movie_dates: a cinema that fails once and recovers reports nothing old", async () => {
  const rows = [show("א", "2026-12-25T20:00"), show("א", "2026-12-25T21:00", "פלאנט חיפה")];
  const broken = new Set();
  const store = memory();
  const check = () => movieDates({ movie: "א" }, [patchy(rows, broken)], store, NOW);
  await check();
  broken.add("פלאנט חיפה");
  await check();
  broken.clear();
  assert.deepEqual((await check()).opened, []);
});

test("a skipped cinema does not hide its chain's English-title failure", async () => {
  const src = { ...listed("t", []), titles: failing, showings: async (date, keep, skip) => (skip("פלאנט חיפה", "down"), []), upcoming: async (keep, skip) => (skip("פלאנט חיפה", "down"), []) };
  const expected = [{ chain: "t", cinema: "פלאנט חיפה", reason: "down" }, TITLES_DOWN];
  assert.deepEqual((await findShowtimes({ movie: "dune" }, [src], NOW)).skipped, expected);
  assert.deepEqual((await movieDates({ movie: "dune" }, [src], memory(), NOW)).skipped, expected);
});

// A source whose rows are filed by day, and that has published up to `last`.
const published = (name, last, rows = []) => ({
  ...listed(name, rows),
  showings: async (date, keep) => rows.filter((r) => r.day === date && keep({ name: r.cinema, city: r.city })),
  lastDate: async () => last,
});
const note = (day, chains) => `${day} is after the last published date of some chains, so their empty answer does not mean nothing will play. Last published: ${chains}.`;

test("a date after the last published one says so for each such chain, with no empty playing list", async () => {
  const sources = [published("a", "2026-12-30"), published("b", "2027-01-03")];
  const out = await findShowtimes({ date: "2027-01-05", movie: "א" }, sources, NOW);
  assert.deepEqual(out, { date: "2027-01-05", showings: [], note: note("2027-01-05", "a 2026-12-30, b 2027-01-03"), skipped: [] });
});

test("a date inside the published range with no showing is a plain empty answer", async () => {
  for (const date of ["2026-12-29", "2026-12-30"]) {
    assert.deepEqual(await findShowtimes({ date }, [published("a", "2026-12-30")], NOW), { date, showings: [], skipped: [] });
  }
  assert.ok(!("note" in (await findShowtimes({ date: "2027-01-05" }, [published("a", undefined)], NOW))));
});

test("a chain past its range gets the note beside another chain's showings", async () => {
  const sources = [published("a", "2026-12-30"), published("b", "2027-01-03", [show("א", "2027-01-01T20:00")])];
  const out = await findShowtimes({ date: "2027-01-01" }, sources, NOW);
  assert.deepEqual([out.showings.length, out.note], [1, note("2027-01-01", "a 2026-12-30")]);
});

test("a filter that removes everything inside the range gets no note and asks for no dates", async () => {
  const src = { ...published("a", "2026-12-30", [show("א", "2026-12-25T20:00")]), lastDate: () => assert.fail("asked") };
  for (const filter of [{ movie: "ב" }, { tag: "imax" }, { after: "23:00" }]) {
    assert.ok(!("note" in (await findShowtimes({ date: "2026-12-25", ...filter }, [src], NOW))));
  }
});

test("the last date is asked of the cinemas searched, without the skipped ones, and a failure is listed", async () => {
  let asked;
  const src = {
    ...published("a", "2026-12-30"),
    showings: async (date, keep, skip) => (keep({ name: "פלאנט אילון" }), skip("פלאנט חיפה", "down"), []),
    lastDate: async (keep) => ((asked = ["פלאנט חיפה", "פלאנט אילון", "רב חן"].filter((n) => keep({ name: n }))), "2026-12-30"),
  };
  await findShowtimes({ date: "2027-01-01", where: "פלאנט" }, [src], NOW);
  assert.deepEqual(asked, ["פלאנט אילון"]);
  const out = await findShowtimes({ date: "2027-01-01" }, [{ ...published("a"), lastDate: failing }], NOW);
  assert.deepEqual([out.skipped, "note" in out], [[{ chain: "a", reason: "last published date: down" }], false]);
});
