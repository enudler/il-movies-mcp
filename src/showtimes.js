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

export async function findShowtimes({ movie, where, date, chain, after }, sources, now = israelNow()) {
  const day = date ?? now.slice(0, 10);
  const from = after ? `${day}T${after}` : day === now.slice(0, 10) ? now : `${day}T00:00`;
  const used = sources.filter((s) => !chain || s.name === chain);
  const inPlace = where ? matcher(where) : () => true;
  const results = await Promise.allSettled(used.map((s) => s.showings(day, (c) => inPlace(s.label, c.name, c.city))));
  const skipped = results.flatMap((r, i) => (r.status === "rejected" ? [{ chain: used[i].name, reason: String(r.reason?.message ?? r.reason) }] : []));
  // A show after midnight is listed under the evening before, so "from" only cuts shows of the day itself.
  const upcoming = results.flatMap((r) => r.value ?? []).filter((s) => s.time.slice(0, 10) !== day || s.time >= from);
  const named = movie ? upcoming.filter((s) => matcher(movie)(s.movie, s.aka)) : upcoming;
  const showings = named
    .sort((a, b) => a.time.localeCompare(b.time) || a.cinema.localeCompare(b.cinema))
    .map(({ aka, sold_out, ...rest }) => ({ ...rest, ...(sold_out && { sold_out }) }));
  return {
    date: day,
    showings: showings.slice(0, MAX_ROWS),
    ...(showings.length > MAX_ROWS && { note: `${showings.length - MAX_ROWS} more showings left out; narrow with movie, where or after.` }),
    ...(movie && !showings.length && { playing: [...new Set(upcoming.map((s) => s.movie))].slice(0, MAX_TITLES) }),
    skipped,
  };
}
