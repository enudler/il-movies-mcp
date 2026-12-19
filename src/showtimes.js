const MAX_ROWS = 120;
const MAX_TITLES = 60;

export const israelNow = (date = new Date()) => date.toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16).replace(" ", "T");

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

const failures = (results, used) => results.flatMap((r, i) => (r.status === "rejected" ? [{ chain: used[i].name, reason: String(r.reason?.message ?? r.reason) }] : []));
const tidy = ({ aka, day, sold_out, ...rest }) => ({ ...rest, ...(sold_out && { sold_out }) });
const dayOf = (s) => s.day ?? s.time.slice(0, 10);
const HOUR_MS = 3_600_000;
const BASELINE = 0;

/**
 * Every date the movie can be booked for, and the date and cinema pairs first seen in the last `opened_within_hours`.
 * `store` keeps when each pair was first seen: { [search]: { [chain]: { "date|cinema": ms } } }. What a chain already sold on
 * the first check of a search is its baseline and is never reported; a chain that failed then gets its baseline when it first answers.
 */
export async function movieDates({ movie, where, chain, opened_within_hours = 24 }, sources, store, now = israelNow()) {
  const used = sources.filter((s) => !chain || s.name === chain);
  const inPlace = where ? matcher(where) : () => true;
  const results = await Promise.allSettled(used.map((s) => s.upcoming(matcher(movie), (c) => inPlace(s.label, c.name, c.city))));
  const idOf = (s) => `${dayOf(s)}|${s.cinema}`;
  // Israel wall time read as UTC: only differences are used.
  const nowMs = Date.parse(`${now}Z`);
  const today = now.slice(0, 10);

  const all = await store.load();
  const search = (all[[movie, where].map(fold).join("|")] ??= {});
  const rows = results.flatMap((r, i) => {
    if (r.status === "rejected") return [];
    const live = r.value.filter((s) => s.time >= now);
    const known = search[used[i].name];
    const seen = Object.fromEntries(Object.entries(known ?? {}).filter(([id]) => id >= today));
    for (const s of live) seen[idOf(s)] ??= known ? nowMs : BASELINE;
    search[used[i].name] = seen;
    return live.map((s) => ({ ...s, first_seen: seen[idOf(s)] }));
  });
  await store.save(all);
  rows.sort((a, b) => a.time.localeCompare(b.time) || a.cinema.localeCompare(b.cinema));
  const opened = rows.filter((s) => s.first_seen > nowMs - opened_within_hours * HOUR_MS);

  const dates = new Map();
  for (const s of rows) {
    const cinemas = dates.get(dayOf(s)) ?? dates.set(dayOf(s), new Map()).get(dayOf(s));
    (cinemas.get(s.cinema) ?? cinemas.set(s.cinema, { chain: s.chain, cinema: s.cinema, movie: s.movie, times: [] }).get(s.cinema)).times.push(s.time.slice(11));
  }
  return {
    dates: [...dates].map(([date, cinemas]) => ({ date, cinemas: [...cinemas.values()] })),
    opened: opened.slice(0, MAX_ROWS).map(({ first_seen, ...s }) => tidy(s)),
    ...(opened.length > MAX_ROWS && { note: `${opened.length - MAX_ROWS} more newly opened showings left out; narrow with where.` }),
    skipped: failures(results, used),
  };
}

export async function findShowtimes({ movie, where, date, chain, after }, sources, now = israelNow()) {
  const day = date ?? now.slice(0, 10);
  const from = after ? `${day}T${after}` : day === now.slice(0, 10) ? now : `${day}T00:00`;
  const used = sources.filter((s) => !chain || s.name === chain);
  const inPlace = where ? matcher(where) : () => true;
  const results = await Promise.allSettled(used.map((s) => s.showings(day, (c) => inPlace(s.label, c.name, c.city))));
  const upcoming = results.flatMap((r) => r.value ?? []).filter((s) => s.time >= from);
  const named = movie ? upcoming.filter((s) => matcher(movie)(s.movie, s.aka)) : upcoming;
  const showings = named
    .sort((a, b) => a.time.localeCompare(b.time) || a.cinema.localeCompare(b.cinema))
    .map(tidy);
  return {
    date: day,
    showings: showings.slice(0, MAX_ROWS),
    ...(showings.length > MAX_ROWS && { note: `${showings.length - MAX_ROWS} more showings left out; narrow with movie, where or after.` }),
    ...(movie && !showings.length && { playing: [...new Set(upcoming.map((s) => s.movie))].slice(0, MAX_TITLES) }),
    skipped: failures(results, used),
  };
}
