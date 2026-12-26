import { businessDay } from "../showtimes.js";
import { getJson, linkOn } from "./http.js";
import { dubbing } from "./lang.js";

export const name = "movieland";
export const label = "Movieland מובילנד";

// One call answers every cinema and every date, whatever filters are sent.
const feed = () => getJson("https://movieland.co.il/api/Events");
// SiteGroup says the language in words. Subtitles with no dubbing means the film's own soundtrack.
function tagsOf(d) {
  const note = d.SiteGroup ?? "";
  const dubs = new Set([...(d.Dubbed ? ["dubbed"] : []), ...dubbing(note)]);
  const original = d.Dubbed === false && note.includes("כתוביות") && !note.includes("מדובב");
  return [d.ThreeD ? "3d" : "2d", ...dubs, d.IsVip && "vip", original && "original"].filter(Boolean);
}

// ponytail: the feed has no coordinates; these are from each cinema's street address, good to about a kilometre. A new cinema has none until added.
const AT = { 1290: [32.922, 35.308], 1291: [32.79, 34.963], 1292: [32.283, 34.862], 1293: [32.143, 34.793], 1294: [32.619, 35.314], 1296: [32.015, 34.756] };
const cinemaOf = (d) => ({ chain: name, id: String(d.TheaterId), name: `מובילנד ${d.TheaterName.trim()}`, city: d.TheaterName.trim(), lat: AT[d.TheaterId]?.[0], lng: AT[d.TheaterId]?.[1] });

export async function cinemas() {
  const byId = new Map((await feed()).flatMap((f) => f.Dates ?? []).map((d) => [d.TheaterId, cinemaOf(d)]));
  return [...byId.values()];
}

export async function upcoming(keep) {
  return (await feed()).flatMap((film) =>
    (film.Dates ?? [])
      .filter((d) => keep(cinemaOf(d)))
      .map((d) => ({
        chain: name,
        cinema: cinemaOf(d).name,
        city: cinemaOf(d).city,
        movie: film.Name,
        minutes: Number(film.LengthInMinutes) || undefined,
        time: d.Date.slice(0, 16),
        day: businessDay(d.Date),
        tags: tagsOf(d),
        language: d.SiteGroup?.trim() || undefined,
        book_url: linkOn(d.BookingNativeUrl, "biggerpicture.ai", "movieland.co.il"),
      })),
  );
}

export const showings = async (date, keep) => (await upcoming(keep)).filter((s) => s.day === date);
export const lastDate = async (keep) => (await upcoming(keep)).map((s) => s.day).sort().at(-1);
