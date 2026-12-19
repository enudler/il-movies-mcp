import { businessDay } from "../showtimes.js";
import { getJson, linkOn } from "./http.js";

export const name = "movieland";
export const label = "Movieland מובילנד";

// One call answers every cinema and every date, whatever filters are sent.
const feed = () => getJson("https://movieland.co.il/api/Events");
const cinemaOf = (d) => ({ chain: name, id: String(d.TheaterId), name: `מובילנד ${d.TheaterName.trim()}`, city: d.TheaterName.trim() });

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
        tags: [d.ThreeD ? "3d" : "2d", d.Dubbed && "dubbed", d.IsVip && "vip"].filter(Boolean),
        language: d.SiteGroup?.trim() || undefined,
        book_url: linkOn(d.BookingNativeUrl, "biggerpicture.ai", "movieland.co.il"),
      })),
  );
}

export const showings = async (date, keep) => (await upcoming(keep)).filter((s) => s.day === date);
