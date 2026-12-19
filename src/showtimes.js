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
const tidy = ({ aka, sold_out, ...rest }) => ({ ...rest, ...(sold_out && { sold_out }) });

/**
 * Every date the movie can be booked for. `opened` is what appeared since the last call with the same movie, where and chain;
 * `store` keeps what each such call saw, as { [key]: ["date|cinema", ...] }.
 */
export async function movieDates({ movie, where, chain }, sources, store, now = israelNow()) {
  const used = sources.filter((s) => !chain || s.name === chain);
  const inPlace = where ? matcher(where) : () => true;
  const results = await Promise.allSettled(used.map((s) => s.upcoming(matcher(movie), (c) => inPlace(s.label, c.name, c.city))));
  const rows = results.flatMap((r) => r.value ?? []).filter((s) => s.time >= now).sort((a, b) => a.time.localeCompare(b.time) || a.cinema.localeCompare(b.cinema));
  const idOf = (s) => `${s.time.slice(0, 10)}|${s.cinema}`;

  const key = [movie, where, chain].map(fold).join("|");
  const all = await store.load();
  const seen = all[key] && new Set(all[key]);
  const opened = seen ? rows.filter((s) => !seen.has(idOf(s))) : [];
  // Dates of a chain that failed this time stay remembered, so they are not reported as new when it answers again.
  all[key] = [...new Set([...(all[key] ?? []), ...rows.map(idOf)])].filter((id) => id >= now.slice(0, 10));
  await store.save(all);

  const dates = new Map();
  for (const s of rows) {
    const cinemas = dates.get(s.time.slice(0, 10)) ?? dates.set(s.time.slice(0, 10), new Map()).get(s.time.slice(0, 10));
    (cinemas.get(s.cinema) ?? cinemas.set(s.cinema, { chain: s.chain, cinema: s.cinema, movie: s.movie, times: [] }).get(s.cinema)).times.push(s.time.slice(11));
  }
  return {
    dates: [...dates].map(([date, cinemas]) => ({ date, cinemas: [...cinemas.values()] })),
    first_check: !seen,
    opened: opened.slice(0, MAX_ROWS).map(tidy),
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
