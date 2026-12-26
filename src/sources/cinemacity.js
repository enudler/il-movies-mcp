import { businessDay } from "../showtimes.js";
import { cached, get, perCinema } from "./http.js";
import { dubbing } from "./lang.js";

export const name = "cinema_city";
export const label = "Cinema City סינמה סיטי";

// Cinema City's own site hands out showtimes only to its page scripts, so they are read from seret.co.il's public listing of each
// cinema. That listing has no link to a single showing: book_url is the cinema's page on cinema-city.co.il.
// ponytail: the cinemas are listed by hand; add a row when Cinema City opens one (TID is seret's theatre id). lat/lng are from
// the map, good to about a kilometre; Ashdod's is the city, not the building.
const CINEMAS = [
  { tid: 112, city: "גלילות", slug: "glilot", lat: 32.147, lng: 34.805 },
  { tid: 154, city: "ראשון לציון", slug: "rishon-lezion", lat: 31.984, lng: 34.771 },
  { tid: 170, city: "ירושלים", slug: "jerusalem", lat: 31.783, lng: 35.204 },
  { tid: 178, city: "כפר סבא", slug: "kfar-saba", lat: 32.165, lng: 34.929 },
  { tid: 209, city: "נתניה", slug: "netanya", lat: 32.291, lng: 34.863 },
  { tid: 229, city: "באר שבע", slug: "beer-sheva", lat: 31.234, lng: 34.8 },
  { tid: 235, city: "חדרה", slug: "hadera", lat: 32.441, lng: 34.931 },
  { tid: 240, city: "אשדוד", slug: "ashdod", lat: 31.79, lng: 34.65 },
].map((c) => ({ ...c, chain: name, id: String(c.tid), name: `סינמה סיטי ${c.city}` }));

const TAGS = [[/לאונג/, "lounge"], [/VIP/i, "vip"], [/סינמקס/, "cinemax"], [/תלת|3D/i, "3d"]];
// Loose on purpose: every stbox item on the page, understood or not.
// The bounds keep a match inside one tag and one attribute: a page of unclosed divs must not take quadratic time.
const ITEM = /(?=<div[^<>]*class="(?:[^"<>]*\s)?stbox[\s"])/g;
// A showing after midnight has a star inside its hour. The date in the title is the calendar date.
const SHOW = /^<div class="stbox" title="(\d\d)\/(\d\d)\/(\d{4})(?: \| ([^"]*))?"><span class="hour">(\d\d:\d\d)(?:\s*<span[^>]*>\*<\/span>)?\s*<\/span>/;
// Searched anywhere in the item: special showings have a notice block between the hour and the hall.
const HALL = /title="אולם הקרנה">([^<]*)</;

/** The showings read from the page, with `unread` counting the items that were not. Throws when none was read: a blocked or changed page must not look like "no shows". */
export function parse(html, cinema) {
  const rows = html.split('<a name="m').slice(1).flatMap((block) => {
    const movie = block.match(/class="TitGreen20"[^>]{0,300}>([^<]{1,200})</)?.[1].trim();
    // The first piece is what stands before the block's first item.
    return block.split(ITEM).slice(1).flatMap((item) => {
      const show = item.match(SHOW);
      if (!show || !movie) return [];
      const [, dd, mm, yyyy, note = "", hour] = show;
      const hall = item.match(HALL)?.[1].trim();
      return {
        chain: name,
        cinema: cinema.name,
        city: cinema.city,
        movie,
        time: `${yyyy}-${mm}-${dd}T${hour}`,
        day: businessDay(`${yyyy}-${mm}-${dd}T${hour}`),
        ...(hall && { hall }),
        tags: [...dubbing(note), ...TAGS.filter(([re]) => re.test(note)).map(([, tag]) => tag)],
        book_url: `https://www.cinema-city.co.il/city/${cinema.slug}`,
      };
    });
  });
  // Counted over the whole page, so an item outside any movie block is missed by the rows and noticed here.
  const items = html.match(ITEM)?.length ?? 0;
  if (!items) throw new Error(`${cinema.name}: no showings found on seret.co.il's page (blocked or changed)`);
  if (!rows.length) throw new Error(`${cinema.name}: read 0 of ${items} showings on seret.co.il's page`);
  return Object.assign(rows, { unread: items - rows.length });
}

// One page holds a cinema's whole week, and it is someone else's site: 15 minutes between reads of the same page.
const PAGE_TTL_MS = 15 * 60_000;
const week = (cinema) => {
  const url = `https://www.seret.co.il/movies/s_theatres.asp?TID=${cinema.tid}`;
  return cached(url, PAGE_TTL_MS, async () => parse(new TextDecoder("windows-1255").decode(await get(url)), cinema));
};

export const cinemas = async () => CINEMAS.map(({ chain, id, name, city, lat, lng }) => ({ chain, id, name, city, lat, lng }));
// A page read in part gives what was read, and the cinema is named to `skip` too.
export const upcoming = (keep, skip) =>
  perCinema(
    CINEMAS.filter(keep),
    async (cinema) => {
      const rows = await week(cinema);
      if (rows.unread) skip?.(cinema.name, `${rows.unread} of ${rows.length + rows.unread} showings on seret.co.il's page could not be read`);
      return rows;
    },
    skip,
  );
export const showings = async (date, keep, skip) => (await upcoming(keep, skip)).filter((s) => s.day === date);
export const lastDate = async (keep) => (await upcoming(keep)).map((s) => s.day).sort().at(-1);
