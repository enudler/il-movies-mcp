export const name = "cinema_city";
export const label = "Cinema City סינמה סיטי";

// Cinema City's own site hands out showtimes only to its page scripts, so they are read from seret.co.il's public listing of each
// cinema. That listing has no link to a single showing: book_url is the cinema's page on cinema-city.co.il.
// ponytail: the cinemas are listed by hand; add a row when Cinema City opens one (TID is seret's theatre id).
const CINEMAS = [
  { tid: 112, city: "גלילות", slug: "glilot" },
  { tid: 154, city: "ראשון לציון", slug: "rishon-lezion" },
  { tid: 170, city: "ירושלים", slug: "jerusalem" },
  { tid: 178, city: "כפר סבא", slug: "kfar-saba" },
  { tid: 209, city: "נתניה", slug: "netanya" },
  { tid: 229, city: "באר שבע", slug: "beer-sheva" },
  { tid: 235, city: "חדרה", slug: "hadera" },
  { tid: 240, city: "אשדוד", slug: "ashdod" },
].map((c) => ({ ...c, chain: name, id: String(c.tid), name: `סינמה סיטי ${c.city}` }));

const TAGS = [[/מדובב/, "dubbed"], [/לאונג/, "lounge"], [/VIP/i, "vip"], [/סינמקס/, "cinemax"], [/תלת|3D/i, "3d"]];
const SHOW = /class="stbox" title="(\d\d)\/(\d\d)\/(\d{4})(?: \| ([^"]*))?"><span class="hour">(\d\d:\d\d)<\/span>(?:\s*<span[^>]*title="אולם הקרנה">([^<]*)<)?/g;

export function parse(html, cinema) {
  return html.split('<a name="m').slice(1).flatMap((block) => {
    const movie = block.match(/class="TitGreen20"[^>]*>([^<]+)</)?.[1].trim();
    return [...block.matchAll(SHOW)].map(([, dd, mm, yyyy, note = "", hour, hall]) => ({
      chain: name,
      cinema: cinema.name,
      city: cinema.city,
      movie,
      time: `${yyyy}-${mm}-${dd}T${hour}`,
      ...(hall && { hall: hall.trim() }),
      tags: TAGS.filter(([re]) => re.test(note)).map(([, tag]) => tag),
      book_url: `https://www.cinema-city.co.il/city/${cinema.slug}`,
    }));
  });
}

const TTL_MS = 15 * 60_000;
const pages = new Map();

// One page holds a cinema's whole week, so it is kept for 15 minutes instead of being fetched for every question.
function week(cinema) {
  const hit = pages.get(cinema.tid);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const rows = fetch(`https://www.seret.co.il/movies/s_theatres.asp?TID=${cinema.tid}`, { signal: AbortSignal.timeout(20_000) })
    .then(async (res) => {
      if (!res.ok) throw new Error(`seret.co.il answered ${res.status}`);
      return parse(new TextDecoder("windows-1255").decode(await res.arrayBuffer()), cinema);
    })
    .catch((e) => {
      pages.delete(cinema.tid);
      throw e;
    });
  pages.set(cinema.tid, { at: Date.now(), rows });
  return rows;
}

const all = async (keep) => (await Promise.all(CINEMAS.filter(keep).map(week))).flat();

export const cinemas = async () => CINEMAS.map(({ chain, id, name, city }) => ({ chain, id, name, city }));
export const showings = async (date, keep) => (await all(keep)).filter((s) => s.time.startsWith(date));
export const upcoming = async (isMovie, keep) => (await all(keep)).filter((s) => isMovie(s.movie));
