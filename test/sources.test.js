import assert from "node:assert/strict";
import fs from "node:fs";
import test, { beforeEach, mock } from "node:test";
import { findShowtimes, movieDates } from "../src/showtimes.js";
import * as cinemaCity from "../src/sources/cinemacity.js";
import { ravHen, yesPlanet } from "../src/sources/cineworld.js";
import { clearCache, linkOn } from "../src/sources/http.js";
import * as movieland from "../src/sources/movieland.js";

// Cut from the chains' real answers of 2026-12-19; the seret page is kept in its own windows-1255 bytes.
const fixture = (file) => fs.readFileSync(new URL(`./fixtures/${file}`, import.meta.url));
const ROUTES = [
  [/planetcinema.*\/cinemas\/with-event\//, "planet-cinemas.json"],
  [/planetcinema.*\/films\/until\//, "planet-films.json"],
  [/planetcinema.*\/film-events\/in-cinema\/\d+\/at-date\/2026-12-19/, "planet-day.json"],
  [/movieland\.co\.il\/api\/Events/, "movieland-events.json"],
  [/seret\.co\.il\/movies\/s_theatres\.asp\?TID=112$/, "seret-theatre.html"],
];
let calls;
beforeEach(() => {
  clearCache();
  calls = [];
  mock.method(globalThis, "fetch", async (url) => {
    calls.push(String(url));
    if (/\/dates\/in-cinema\//.test(url)) return Response.json({ body: { dates: ["2026-12-19"] } });
    const file = ROUTES.find(([re]) => re.test(url))?.[1];
    return file ? new Response(fixture(file)) : new Response("", { status: 503 });
  });
});

const everywhere = () => true;
const haifa = (c) => c.city === "חיפה";

test("Yes Planet: a show after midnight keeps its evening, the launch link, format tags and free seats", async () => {
  const rows = await yesPlanet.showings("2026-12-19", haifa);
  assert.equal(rows.length, 4);
  const late = rows.find((r) => r.time === "2026-12-20T00:00");
  assert.deepEqual(
    { day: late.day, cinema: late.cinema, movie: late.movie, aka: late.aka, tags: late.tags, seats: late.seats_free_pct },
    { day: "2026-12-19", cinema: "פלאנט חיפה", movie: 'הנוקמים: עלייתו של ד"ר דום', aka: "avengers doomsday", tags: ["2d", "4dx", "subbed"], seats: 75 },
  );
  assert.match(late.book_url, /^https:\/\/www\.planetcinema\.co\.il\/il\/booking-router\/launch\/\d+\/\d+\?lang=he$/);
  assert.deepEqual(rows.map((r) => r.tags.filter((t) => !["2d", "subbed"].includes(t))), [["4dx"], ["screenx"], ["vip"], []]);
});

test("Yes Planet: only the wanted cinemas are fetched, and a second question reuses the answers", async () => {
  await yesPlanet.showings("2026-12-19", haifa);
  assert.equal(calls.filter((u) => u.includes("/film-events/")).length, 1);
  await yesPlanet.upcoming(haifa);
  assert.equal(calls.filter((u) => u.includes("/film-events/")).length, 1);
});

test("Movieland: tags, and its midnight show files under the evening before", async () => {
  const rows = await movieland.showings("2026-12-19", everywhere);
  const midnight = rows.find((r) => r.time === "2026-12-20T00:00");
  assert.deepEqual([midnight.cinema, midnight.day], ["מובילנד נתניה", "2026-12-19"]);
  assert.deepEqual(rows.find((r) => r.cinema === "מובילנד בת ים").tags, ["2d", "vip", "original"]);
  const dubbed = (await movieland.upcoming(everywhere)).find((r) => r.tags.includes("dubbed"));
  assert.deepEqual([dubbed.language, dubbed.minutes > 0], ["מדובב לעברית, כתוביות בעברית", true]);
  assert.deepEqual((await movieland.cinemas()).map((c) => c.city).sort(), ["בת ים", "הצוק ת\"א", "חיפה", "נתניה", "עפולה"]);
});

test("Cinema City: the windows-1255 listing gives Hebrew titles, halls and special-screen tags", async () => {
  const glilot = (c) => c.city === "גלילות";
  const rows = await cinemaCity.upcoming(glilot);
  assert.equal(rows.length, 8);
  assert.ok(rows.every((r) => /^[\u0590-\u05ff\d\s:"'.,!?()-]+$/.test(r.movie) && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(r.time)), JSON.stringify(rows.map((r) => r.movie)));
  assert.ok(rows.some((r) => r.tags.length) && rows.every((r) => r.hall?.startsWith("אולם")));
  assert.equal(rows[0].book_url, "https://www.cinema-city.co.il/city/glilot");
  assert.equal(calls.length, 1);
});

test("a chain that is down is skipped and the others answer", async () => {
  const out = await findShowtimes({ date: "2026-12-19" }, [yesPlanet, ravHen, movieland], "2026-12-19T10:00");
  assert.deepEqual(out.skipped, [{ chain: "rav_hen", reason: "www.rav-hen.co.il answered 503" }]);
  assert.deepEqual([...new Set(out.showings.map((s) => s.chain))].sort(), ["movieland", "yes_planet"]);
});

test("an English title works where Yes Planet has no cinema, and when only another chain is asked", async () => {
  const sources = [yesPlanet, ravHen, movieland];
  const store = { load: async () => ({}), save: async () => {} };
  const netanya = await movieDates({ movie: "avengers", where: "נתניה" }, sources, store, "2026-12-19T10:00");
  assert.deepEqual(netanya.dates, [{ date: "2026-12-19", cinemas: [{ chain: "movieland", cinema: "מובילנד נתניה", movie: 'הנוקמים: עלייתו של ד"ר דום', times: ["00:00"] }] }]);

  const only = await findShowtimes({ movie: "Dune", chain: "movieland", date: "2026-12-19" }, sources, "2026-12-19T10:00");
  assert.deepEqual([...new Set(only.showings.map((s) => s.movie))], ["חולית חלק שלישי"]);
  const avengers = await findShowtimes({ movie: "Avengers Doomsday", chain: "movieland", date: "2026-12-19" }, sources, "2026-12-19T10:00");
  assert.deepEqual(avengers.showings.map((s) => s.cinema), ["מובילנד חיפה", "מובילנד בת ים", "מובילנד נתניה"]);
});

test("movie_dates groups by evening across chains", async () => {
  const store = { load: async () => ({}), save: async () => {} };
  const { dates } = await movieDates({ movie: "avengers", where: "חיפה" }, [yesPlanet, movieland], store, "2026-12-19T10:00");
  assert.deepEqual(dates.map((d) => [d.date, d.cinemas.map((c) => [c.cinema, c.times])]), [
    ["2026-12-19", [["מובילנד חיפה", ["20:15"]], ["פלאנט חיפה", ["21:00", "21:00", "21:00", "00:00"]]]],
  ]);
});

test("a booking link is passed on only when it is https on the chain's own host, in normalised form", () => {
  const ok = "https://www.planetcinema.co.il/il/booking-router/launch/1/2?lang=he";
  assert.equal(linkOn(ok, "planetcinema.co.il"), ok);
  assert.equal(linkOn(" https://www.planetcinema.co.il\\@evil.example/x", "planetcinema.co.il"), "https://www.planetcinema.co.il/@evil.example/x");
  for (const bad of ["http://www.planetcinema.co.il/x", "https://planetcinema.co.il.evil.example/x", "https://evilplanetcinema.co.il/x", "https://user:p@www.planetcinema.co.il/x", "javascript:alert(1)", undefined]) {
    assert.equal(linkOn(bad, "planetcinema.co.il"), undefined);
  }
});

test("an answer far larger than a feed page is refused", async () => {
  mock.method(globalThis, "fetch", async () => new Response(new Uint8Array(6 * 1024 * 1024)));
  await assert.rejects(movieland.cinemas(), /more than 5 MB/);
});

const feed = (body) => mock.method(globalThis, "fetch", async () => Response.json(body));

test("Yes Planet and Rav Hen: light VIP halls, dubbing language and original", async () => {
  const cases = [
    [{ attributeIds: ["2d", "vip-light"] }, ["2d", "vip"]],
    [{ attributeIds: ["vip", "vip-light"] }, ["vip"]],
    [{ attributeIds: ["dubbed", "dubbed-lang-ru"] }, ["dubbed", "dubbed_ru"]],
    [{ attributeIds: [], languages: { original: ["en"], dubbed: ["he"] } }, ["dubbed", "dubbed_he"]],
    [{ attributeIds: ["original"] }, ["original"]],
    [{ attributeIds: ["2d"], languages: { original: ["en"], dubbed: [] } }, ["2d"]],
  ];
  const events = cases.map(([event]) => ({ filmId: "f", eventDateTime: "2026-12-19T20:00:00", businessDay: "2026-12-19", ...event }));
  for (const source of [yesPlanet, ravHen]) {
    clearCache();
    feed({ body: { cinemas: [{ id: "1", displayName: "x" }], films: [{ id: "f", name: "א" }], events } });
    assert.deepEqual((await source.showings("2026-12-19", everywhere)).map((r) => r.tags), cases.map(([, tags]) => tags));
  }
});

test("Movieland: dubbing language from SiteGroup, original only for subtitles without dubbing", async () => {
  const cases = [
    [true, "מדובב לעברית, כתוביות בעברית", ["2d", "dubbed", "dubbed_he"]],
    [true, "מדובב לרוסית", ["2d", "dubbed", "dubbed_ru"]],
    [true, "מדובב", ["2d", "dubbed"]],
    [true, "", ["2d", "dubbed"]],
    [false, " כתוביות בעברית", ["2d", "original"]],
    [false, "", ["2d"]],
    [false, undefined, ["2d"]],
  ];
  feed([{ Name: "א", Dates: cases.map(([Dubbed, SiteGroup]) => ({ TheaterId: 1, TheaterName: "x", Date: "2026-12-19T20:00:00", Dubbed, SiteGroup })) }]);
  assert.deepEqual((await movieland.upcoming(everywhere)).map((r) => r.tags), cases.map(([, , tags]) => tags));
});

test("Cinema City: a bare dubbing note gives no language", () => {
  const rows = cinemaCity.parse(new TextDecoder("windows-1255").decode(fixture("seret-theatre.html")), { name: "x" });
  const dubbed = rows.filter((r) => r.tags.includes("dubbed"));
  assert.ok(dubbed.length);
  assert.ok(rows.every((r) => !r.tags.some((t) => ["dubbed_he", "dubbed_ru", "original"].includes(t))));
});

test("Cinema City: a note that names Russian says so", () => {
  const rows = cinemaCity.parse(listing(stbox("27/12/2026", "16:00", { note: "מדובב לרוסית" })), { name: "x" });
  assert.deepEqual(rows.map((r) => r.tags), [["dubbed", "dubbed_ru"]]);
});

// Made-up listing markup in the shape of seret.co.il's.
const GLILOT = { name: "סינמה סיטי גלילות", city: "גלילות", slug: "glilot" };
const stbox = (date, hour, { note, star, notice, hall = "אולם 3" } = {}) =>
  `<div class="stbox" title="${date}${note ? ` | ${note}` : ""}"><span class="hour">${hour}${star ? '<span style="color:red;">*</span>' : ""}</span> ` +
  `${notice ? `<div class="specialnotice" title="${notice}">${notice}</div>` : ""}${hall ? `<span style="display:block;" title="אולם הקרנה">${hall}</span>` : ""}</div>`;
const movieBlock = (...items) => `<a name="m1"></a><div><a href="s_movies.asp?MID=1" class="TitGreen20" title="x">סרט</a></div><div class="dayhours">${items.join(" ")}</div>`;
const listing = (...items) => `<html><body>${movieBlock(...items)}</body></html>`;

test("Cinema City: a starred hour is a showing after midnight, filed under the evening before", () => {
  const rows = cinemaCity.parse(listing(stbox("26/12/2026", "21:00"), stbox("27/12/2026", "00:10", { star: true }), stbox("27/12/2026", "14:00")), GLILOT);
  assert.deepEqual(rows.map((r) => [r.time, r.day, r.hall]), [
    ["2026-12-26T21:00", "2026-12-26", "אולם 3"],
    ["2026-12-27T00:10", "2026-12-26", "אולם 3"],
    ["2026-12-27T14:00", "2026-12-27", "אולם 3"],
  ]);
});

test("Cinema City: a notice between the hour and the hall loses neither the hall nor the tag", () => {
  const specials = ["מדובב", "VIP", "לאונג'", "סינמקס"];
  const rows = cinemaCity.parse(listing(...specials.map((note, i) => stbox("27/12/2026", "16:00", { note, notice: note, hall: `אולם ${i + 1}` }))), GLILOT);
  assert.deepEqual(rows.map((r) => [r.hall, r.tags]), [["אולם 1", ["dubbed"]], ["אולם 2", ["vip"]], ["אולם 3", ["lounge"]], ["אולם 4", ["cinemax"]]]);
});

test("Cinema City: a showing with no hall does not borrow the next one's", () => {
  const rows = cinemaCity.parse(listing(stbox("27/12/2026", "16:00", { hall: null }), stbox("27/12/2026", "18:00")), GLILOT);
  assert.deepEqual(rows.map((r) => r.hall), [undefined, "אולם 3"]);
});

// TID 112 answers with the fixture; `other` answers every other cinema's page.
const onlyGlilot = (other) =>
  mock.method(globalThis, "fetch", async (url) => {
    calls.push(String(url));
    return /TID=112$/.test(url) ? new Response(fixture("seret-theatre.html")) : other();
  });
const down = () => new Response("", { status: 503 });
const timeout = () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"));

test("Cinema City: a cinema that fails is named under skipped and the others answer", async () => {
  const challenge = () => new Response("<html><title>Just a moment...</title></html>");
  for (const [other, reason] of [[down, /answered 503/], [timeout, /timeout/], [challenge, /no showings found/]]) {
    clearCache();
    onlyGlilot(other);
    const out = await findShowtimes({ date: "2026-12-20" }, [cinemaCity], "2026-12-19T10:00");
    assert.ok(out.showings.length && out.showings.every((s) => s.cinema === "סינמה סיטי גלילות"));
    assert.equal(out.skipped.length, 7);
    assert.ok(out.skipped.every((s) => s.chain === "cinema_city" && s.cinema.startsWith("סינמה סיטי ") && s.cinema !== "סינמה סיטי גלילות" && reason.test(s.reason)));
  }
});

test("Cinema City: when every cinema fails the chain is listed once, and the page is asked for again next time", async () => {
  mock.method(globalThis, "fetch", async (url) => {
    calls.push(String(url));
    return down();
  });
  for (let i = 0; i < 2; i++) {
    const out = await findShowtimes({ date: "2026-12-20" }, [cinemaCity], "2026-12-19T10:00");
    assert.deepEqual(out.skipped, [{ chain: "cinema_city", reason: "www.seret.co.il answered 503" }]);
  }
  assert.equal(calls.length, 16);
});

test("Cineworld: a cinema whose showings or dates fail is skipped alone", async () => {
  const cinemas = [{ id: "1", displayName: "א", addressInfo: {} }, { id: "2", displayName: "ב", addressInfo: {} }];
  let broken;
  mock.method(globalThis, "fetch", async (url) => {
    if (broken.test(url)) return down();
    if (/cinemas\/with-event/.test(url)) return Response.json({ body: { cinemas } });
    if (/dates\/in-cinema/.test(url)) return Response.json({ body: { dates: ["2026-12-19"] } });
    return new Response(fixture("planet-day.json"));
  });
  const run = async (failing, ask) => {
    clearCache();
    broken = failing;
    const lost = [];
    const rows = await ask((cinema, reason) => lost.push([cinema, reason]));
    assert.deepEqual(lost, [["ב", "www.planetcinema.co.il answered 503"]]);
    assert.deepEqual([...new Set(rows.map((r) => r.cinema))], ["א"]);
  };
  await run(/film-events\/in-cinema\/2\//, (skip) => yesPlanet.showings("2026-12-19", everywhere, skip));
  await run(/film-events\/in-cinema\/2\//, (skip) => yesPlanet.upcoming(everywhere, skip));
  await run(/dates\/in-cinema\/2\//, (skip) => yesPlanet.upcoming(everywhere, skip));
});

test("Cinema City: a page that is not understood throws with the cinema's name, never an empty list", () => {
  const good = stbox("27/12/2026", "16:00");
  const page = listing(good, stbox("27/12/2026", "18:00"));
  const none = /^סינמה סיטי גלילות: no showings found on seret\.co\.il's page \(blocked or changed\)$/;
  const noneRead = /^סינמה סיטי גלילות: read 0 of 2 showings on seret\.co\.il's page$/;
  const cases = [
    ["<html><title>Just a moment...</title><body></body></html>", none],
    ["", none],
    [page.replaceAll("stbox", "showbox"), none],
    [page.replaceAll('class="hour"', 'class="time"'), noneRead],
    [page.replaceAll("TitGreen20", "TitBlue20"), noneRead],
  ];
  for (const [html, message] of cases) assert.throws(() => cinemaCity.parse(html, GLILOT), { message }, html);
  const partly = [
    listing(good, stbox("27-12-2026", "18:00")),
    listing(good, stbox("27/12/2026", "6pm")),
    listing(good, good.replace('class="stbox"', 'class="stbox soon"')),
    `<html><body>${good}${movieBlock(good)}</body></html>`,
  ];
  for (const html of partly) {
    const rows = cinemaCity.parse(html, GLILOT);
    assert.deepEqual([rows.length, rows.unread], [1, 1], html);
  }
});

test("Cinema City: a page read in part gives what was read and names the cinema with the unread count", async () => {
  const page = listing(stbox("27/12/2026", "16:00"), stbox("27/12/2026", "6pm"), stbox("27/12/2026", "7pm"));
  // Served as UTF-8, so the Hebrew comes out garbled; only times and counts are checked.
  mock.method(globalThis, "fetch", async () => new Response(page));
  const skipped = [{ chain: "cinema_city", cinema: "סינמה סיטי גלילות", reason: "2 of 3 showings on seret.co.il's page could not be read" }];
  // Twice: the second answer comes from the cache and says the same.
  for (let i = 0; i < 2; i++) {
    const out = await findShowtimes({ date: "2026-12-27", where: "גלילות" }, [cinemaCity], "2026-12-26T10:00");
    assert.deepEqual([out.showings.map((s) => s.time), out.skipped], [["2026-12-27T16:00"], skipped]);
  }
});

test("Cinema City: many unclosed divs do not stall the parser", () => {
  const junk = "<div ".repeat(80_000);
  const started = performance.now();
  assert.equal(cinemaCity.parse(listing(stbox("27/12/2026", "16:00"), junk), GLILOT).length, 1);
  assert.throws(() => cinemaCity.parse(junk, GLILOT), /no showings found/);
  // Milliseconds when linear, many seconds when quadratic: the wide limit keeps a slow machine from failing it.
  assert.ok(performance.now() - started < 5000);
});

test("Cinema City: a page that was not understood is read again on the next question", async () => {
  let page = "<html><title>Just a moment...</title></html>";
  mock.method(globalThis, "fetch", async () => new Response(page));
  const glilot = (c) => c.city === "גלילות";
  await assert.rejects(cinemaCity.upcoming(glilot), /no showings found/);
  page = fixture("seret-theatre.html");
  assert.equal((await cinemaCity.upcoming(glilot)).length, 8);
});

test("each chain knows its last published date, Cineworld without asking for showings", async () => {
  assert.equal(await yesPlanet.lastDate(haifa), "2026-12-19");
  assert.ok(calls.some((u) => u.includes("/dates/in-cinema/")) && !calls.some((u) => u.includes("/film-events/")));
  assert.equal(await cinemaCity.lastDate((c) => c.city === "גלילות"), "2026-12-23");
  assert.equal(await movieland.lastDate(everywhere), (await movieland.upcoming(everywhere)).map((r) => r.day).sort().at(-1));
  assert.equal(await yesPlanet.lastDate(() => false), undefined);
});
