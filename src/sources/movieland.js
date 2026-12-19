import { getJson } from "./http.js";

export const name = "movieland";
export const label = "Movieland מובילנד";

// One call answers every cinema and every date, whatever filters are sent.
const feed = () => getJson("https://movieland.co.il/api/Events");
const cinemaOf = (d) => ({ chain: name, id: String(d.TheaterId), name: `מובילנד ${d.TheaterName.trim()}`, city: d.TheaterName.trim() });

export async function cinemas() {
  const byId = new Map((await feed()).flatMap((f) => f.Dates ?? []).map((d) => [d.TheaterId, cinemaOf(d)]));
  return [...byId.values()];
}

const rows = (film, dates) =>
  dates.map((d) => ({
    chain: name,
    cinema: cinemaOf(d).name,
    city: cinemaOf(d).city,
    movie: film.Name,
    minutes: Number(film.LengthInMinutes) || undefined,
    time: d.Date.slice(0, 16),
    tags: [d.ThreeD ? "3d" : "2d", d.Dubbed && "dubbed", d.IsVip && "vip"].filter(Boolean),
    language: d.SiteGroup?.trim() || undefined,
    book_url: d.BookingNativeUrl,
  }));

export async function showings(date, keep) {
  return (await feed()).flatMap((film) => rows(film, (film.Dates ?? []).filter((d) => d.Date.startsWith(date) && keep(cinemaOf(d)))));
}

export async function upcoming(isMovie, keep) {
  return (await feed()).filter((film) => isMovie(film.Name)).flatMap((film) => rows(film, (film.Dates ?? []).filter((d) => keep(cinemaOf(d)))));
}
