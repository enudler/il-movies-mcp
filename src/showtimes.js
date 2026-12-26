const MAX_ROWS = 120;
const MAX_TITLES = 60;
const UNKNOWN_PLACE =
  "No cinema matches this place, so this does not mean nothing is showing. Use the Hebrew name of the cinema or city, or near: list_cinemas shows the names and, with near, the closest cinemas first.";
const unknownPlaceNote = ({ near, chain }) =>
  [UNKNOWN_PLACE, near && "A larger within_km searches further from near.", chain && "Only the given chain was searched: leave chain out to search them all."].filter(Boolean).join(" ");

export const israelNow = (date = new Date()) => date.toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16).replace(" ", "T");

const DAY_START = "05:00";
const addDays = (date, days) => new Date(Date.parse(`${date}T12:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** A show that starts before 05:00 belongs to the evening before, as Yes Planet and Rav Hen file it. */
export function businessDay(time) {
  const date = time.slice(0, 10);
  return time.slice(11, 16) < DAY_START ? addDays(date, -1) : date;
}

// "ד"ר דום" should find "דר דום": quotes and geresh are dropped, other punctuation splits words.
const fold = (text) => String(text ?? "").toLowerCase().replace(/['"`׳״]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Every word of the query must appear somewhere in the texts; a word may be part of a longer one ("נתניה" finds "בנתניה"). */
export function matcher(query) {
  const words = fold(query).split(" ").filter(Boolean);
  return (...texts) => {
    const hay = texts.map(fold).join(" ");
    return words.every((w) => hay.includes(w));
  };
}

const LANG_NOTE = /[([][^()[\]]*(?:מדובב|דיבוב|כתוביות|אנגלית|רוסית|עברית)[^()[\]]*[)\]]/g;
const LANG_TAIL = /[\s\-–:]+מדובב(?:\s+ל?(?:עברית|רוסית))?\s*$/;
// "The movie": some chains add it to a title and others do not.
const FILLER = "הסרט";

// Drops the filler word, unless nothing with a letter would be left.
const unfill = (words) => {
  const rest = words.filter((w) => w !== FILLER);
  return rest.some((w) => /\p{L}/u.test(w)) ? rest : words;
};

/** What two chains' titles of one film share: no dubbing or subtitle note, no filler word. Used to compare, never shown. */
const titleKey = (title) => unfill(fold(String(title ?? "").replace(LANG_NOTE, " ").replace(LANG_TAIL, "")).split(" ")).join(" ");

/** Like `matcher`, for titles: the filler word is not required, and a number must be a whole word ("3" is not "13"). */
function titleMatcher(query) {
  const words = unfill(fold(query).split(" ").filter(Boolean));
  return (...texts) => {
    const hay = texts.map(fold).join(" ");
    const whole = new Set(hay.split(" "));
    return words.every((w) => (/^\p{N}+$/u.test(w) ? whole.has(w) : hay.includes(w)));
  };
}

/** English names for Hebrew titles, from every source that has them, whatever chain or place the question is about. */
async function aliases(sources) {
  const titled = sources.filter((s) => s.titles);
  const results = await Promise.allSettled(titled.map((s) => s.titles()));
  return { known: results.flatMap((r) => r.value ?? []), failed: failures(results, titled) };
}

// A search that found nothing proves nothing when English titles could not be read. They cannot change a search with Hebrew words only.
const isBlind = (movie, found, failed) => !found && failed.length > 0 && (/[a-z]/i.test(movie) || !/[א-ת]/.test(movie));

function withTitleFailures(skipped, failed) {
  const listed = new Set(skipped.map((s) => s.chain));
  return [...skipped, ...failed.filter((f) => !listed.has(f.chain)).map((f) => ({ ...f, reason: `English titles: ${f.reason}` }))];
}

/** Rows the query names, by their own title or by an alias, with every chain's variant of the same title. */
export function byTitle(rows, movie, known = []) {
  if (!fold(movie)) throw new Error("movie needs at least one letter or digit");
  const names = titleMatcher(movie);
  const titles = new Set([...rows, ...known].filter((s) => names(s.movie, s.aka)).map((s) => titleKey(s.movie)));
  return rows.filter((s) => titles.has(titleKey(s.movie)));
}

const RAD = Math.PI / 180;
function kmBetween(a, b) {
  const h = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lng - a.lng) * RAD) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)));
}

/** Which cinemas a question is about: words from the name or city, and a straight-line distance from `near` ("lat,lng"). */
export function place({ where, near, within_km = 20 }) {
  const inPlace = where ? matcher(where) : () => true;
  const [lat, lng] = near?.split(",").map(Number) ?? [];
  const km = (c) => (near && c.lat != null ? kmBetween({ lat, lng }, c) : undefined);
  return { km, keep: (label, c) => inPlace(label, c.name, c.city) && (!near || km(c) <= within_km) };
}

// A chain that failed may be the one with the cinema, so only a full answer can say the place is unknown.
const unknownPlace = (asked, matched, results) => Boolean(asked) && !matched && results.every((r) => r.status === "fulfilled");
const failures = (results, used) => results.flatMap((r, i) => (r.status === "rejected" ? [{ chain: used[i].name, reason: String(r.reason?.message ?? r.reason) }] : []));
const tidy = ({ aka, day, sold_out, ...rest }) => ({ ...rest, ...(sold_out && { sold_out }) });
const HOUR_MS = 3_600_000;
const BASELINE = 0;
const MAX_SEARCHES = 200;

/**
 * Drops dates that have passed and keeps only the most recently asked searches. A search with no dates stays:
 * "nothing on sale yet" is the baseline that makes the first sale count as newly opened.
 */
export function prune(all, today, max = MAX_SEARCHES) {
  const live = (seen) => Object.fromEntries(Object.entries(seen).filter(([id]) => id >= today));
  const kept = Object.entries(all).map(([search, chains]) => [search, Object.fromEntries(Object.entries(chains).map(([chain, seen]) => [chain, live(seen)]))]);
  return Object.fromEntries(kept.slice(-max));
}

/** Sorted rows as dates, each with one entry per cinema and title, marking what is sold out. */
function byDate(rows) {
  const dates = new Map();
  for (const s of rows) {
    const entries = dates.get(s.day) ?? dates.set(s.day, new Map()).get(s.day);
    const id = `${s.cinema}|${s.movie}`;
    (entries.get(id) ?? entries.set(id, []).get(id)).push(s);
  }
  return [...dates].map(([date, entries]) => ({
    date,
    ...([...entries.values()].every((shows) => shows.every((s) => s.sold_out)) && { sold_out: true }),
    cinemas: [...entries.values()].map((shows) => {
      const times = shows.map((s) => s.time.slice(11));
      // A time is sold out only when no hall still has a seat for it.
      const free = new Set(shows.filter((s) => !s.sold_out).map((s) => s.time.slice(11)));
      const gone = [...new Set(times.filter((t) => !free.has(t)))];
      const { chain, cinema, movie } = shows[0];
      return { chain, cinema, movie, times, ...(gone.length && { sold_out_times: gone }) };
    }),
  }));
}

// Calls that overlap would each load the file, then overwrite each other's notes: they take turns.
let turn = Promise.resolve();
const inTurn = (work) => (turn = turn.then(work, work));

/**
 * Every date the chains list the movie on, sold out or not, and the date and cinema pairs first seen in the last `opened_within_hours`.
 * `store` keeps when each pair was first seen: { [search]: { [chain]: { "date|cinema": ms } } }. What a chain already sold on
 * the first check of a search is its baseline and is never reported; a chain that failed then gets its baseline when it first answers.
 * Nothing is noted when the search found nothing while a source of English titles failed.
 */
export async function movieDates({ movie, where, chain, opened_within_hours = 24 }, sources, store, now = israelNow()) {
  const used = sources.filter((s) => !chain || s.name === chain);
  const inPlace = where ? matcher(where) : () => true;
  let matched = false;
  const results = await Promise.allSettled(
    used.map((s) =>
      s.upcoming((c) => {
        const ok = inPlace(s.label, c.name, c.city);
        matched ||= ok;
        return ok;
      }),
    ),
  );
  const { known, failed } = await aliases(sources);
  const wanted = new Set(byTitle(results.flatMap((r) => r.value ?? []), movie, known));
  const blind = isBlind(movie, wanted.size, failed);
  const idOf = (s) => `${s.day}|${s.cinema}`;
  // Israel wall time read as UTC: only differences are used.
  const nowMs = Date.parse(`${now}Z`);

  const check = async () => {
    const all = await store.load();
    const key = [movie, where].map(fold).join("|");
    // Taken out and put back last: the file keeps searches in the order they were last asked.
    const search = all[key] ?? {};
    delete all[key];
    all[key] = search;
    const found = results.flatMap((r, i) => {
      if (r.status === "rejected") return [];
      const live = r.value.filter((s) => wanted.has(s) && s.time >= now);
      const known = search[used[i].name];
      const seen = { ...known };
      for (const s of live) seen[idOf(s)] ??= known ? nowMs : BASELINE;
      search[used[i].name] = seen;
      return live.map((s) => ({ ...s, first_seen: seen[idOf(s)] }));
    });
    // By evening, not calendar day: a show at 01:30 keeps its note until it has started.
    await store.save(prune(all, businessDay(now)));
    return found;
  };
  const rows = blind ? [] : await inTurn(check);
  rows.sort((a, b) => a.time.localeCompare(b.time) || a.cinema.localeCompare(b.cinema));
  const opened = rows.filter((s) => s.first_seen > nowMs - opened_within_hours * HOUR_MS);

  return {
    dates: byDate(rows),
    opened: opened.slice(0, MAX_ROWS).map(({ first_seen, ...s }) => tidy(s)),
    ...(opened.length > MAX_ROWS && { note: `${opened.length - MAX_ROWS} more newly opened showings left out; narrow with where.` }),
    ...(unknownPlace(where, matched, results) && { note: unknownPlaceNote({ chain }) }),
    skipped: blind ? withTitleFailures(failures(results, used), failed) : failures(results, used),
  };
}

export async function findShowtimes({ movie, where, near, within_km, date, chain, after, tag }, sources, now = israelNow()) {
  const day = date ?? businessDay(now);
  // An after in the small hours is the night that follows `day`; today never starts before now.
  const start = after ? `${after < DAY_START ? addDays(day, 1) : day}T${after}` : `${day}T00:00`;
  const from = day === businessDay(now) && start < now ? now : start;
  const used = sources.filter((s) => !chain || s.name === chain);
  const { keep, km } = place({ where, near, within_km });
  const kms = new Map();
  let matched = false;
  const results = await Promise.allSettled(used.map((s) => s.showings(day, (c) => keep(s.label, c) && ((matched = true), kms.set(c.name, km(c)), true))));
  const upcoming = results.flatMap((r) => r.value ?? []).filter((s) => s.time >= from && (!tag || s.tags.includes(tag.toLowerCase())));
  const { known, failed } = movie ? await aliases(sources) : { known: [], failed: [] };
  const named = movie ? byTitle(upcoming, movie, known) : upcoming;
  const skipped = isBlind(movie, named.length, failed) ? withTitleFailures(failures(results, used), failed) : failures(results, used);
  const showings = named
    .sort((a, b) => a.time.localeCompare(b.time) || a.cinema.localeCompare(b.cinema))
    .map((s) => ({ ...tidy(s), ...(near && { km: kms.get(s.cinema) }) }));
  // No playing list here: an empty one would read as "nothing is playing".
  if (unknownPlace(where || near, matched, results)) return { date: day, showings: [], note: unknownPlaceNote({ near, chain }), skipped };
  return {
    date: day,
    showings: showings.slice(0, MAX_ROWS),
    ...(showings.length > MAX_ROWS && { note: `${showings.length - MAX_ROWS} more showings left out; narrow with movie, where or after.` }),
    ...(movie && !showings.length && { playing: [...new Set(upcoming.map((s) => s.movie))].slice(0, MAX_TITLES) }),
    skipped,
  };
}
