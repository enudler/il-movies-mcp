import { getJson, linkOn, perCinema } from "./http.js";

const FORMAT = /^(2d|3d|imax|4dx|vip|screenx|dubbed|subbed)$/;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const slugWords = (link) => link?.match(/\/films\/([^/]+)\//)?.[1].replaceAll("-", " ");

function tagsOf({ attributeIds, languages }) {
  const tags = new Set(attributeIds.map((a) => (a === "vip-light" ? "vip" : a)).filter((a) => FORMAT.test(a)));
  for (const code of ["he", "ru"]) {
    if (attributeIds.includes(`dubbed-lang-${code}`) || languages?.dubbed?.includes(code)) tags.add("dubbed").add(`dubbed_${code}`);
  }
  // Only the attribute: languages.original is the film's own language, filled on every showing.
  if (attributeIds.includes("original")) tags.add("original");
  return [...tags];
}

/** Yes Planet and Rav Hen run the same site software under different hosts and tenant ids. */
function chain(name, label, base, tenant) {
  const api = `${base}/data-api-service/v1/quickbook/${tenant}`;
  const site = new URL(base).hostname.replace(/^www\./, "");
  const until = () => `${new Date().getFullYear() + 1}-12-31`;

  const cinemas = async () =>
    (await getJson(`${api}/cinemas/with-event/until/${until()}?attr=&lang=he_IL`, DAY_MS)).body.cinemas.map((c) => ({
      chain: name,
      id: c.id,
      name: c.displayName,
      city: c.addressInfo?.city,
      address: c.addressInfo?.address1,
      lat: c.latitude,
      lng: c.longitude,
    }));

  async function day(cinema, date) {
    const { body } = await getJson(`${api}/film-events/in-cinema/${cinema.id}/at-date/${date}?attr=&lang=he_IL`);
    const films = new Map(body.films.map((f) => [f.id, f]));
    return body.events.map((e) => {
      const film = films.get(e.filmId);
      return {
        chain: name,
        cinema: cinema.name,
        city: cinema.city,
        movie: film?.name,
        aka: slugWords(film?.link),
        minutes: film?.length,
        time: e.eventDateTime.slice(0, 16),
        day: e.businessDay,
        hall: e.auditorium,
        tags: tagsOf(e),
        sold_out: e.soldOut,
        seats_free_pct: e.availabilityRatio == null ? undefined : Math.round(e.availabilityRatio * 100),
        // The plain bookingLink answers 404 to a browser; the launch link is the one the site's own buttons use.
        book_url: linkOn(e.bookingRouterLaunchLink ?? e.bookingLink, site),
      };
    });
  }

  // Every film the chain sells, with the English words of its page address: the only English names any chain gives.
  const titles = async () =>
    (await getJson(`${api}/films/until/${until()}?attr=&lang=he_IL`, HOUR_MS)).body.films.map((f) => ({ movie: f.name, aka: slugWords(f.link) }));

  const wanted = async (keep) => (await cinemas()).filter(keep);
  const showings = async (date, keep, skip) => perCinema(await wanted(keep), (c) => day(c, date), skip);

  const openDates = async (c) => (await getJson(`${api}/dates/in-cinema/${c.id}/until/${until()}?attr=&lang=he_IL`)).body.dates;
  const lastDate = async (keep) => (await Promise.all((await wanted(keep)).map(openDates))).flat().sort().at(-1);

  // The feed has no "dates of one film" call: every open date of each cinema is read, about 6 dates a cinema.
  async function upcoming(keep, skip) {
    const all = async (c) => (await Promise.all((await openDates(c)).map((date) => day(c, date)))).flat();
    return perCinema(await wanted(keep), all, skip);
  }

  return { name, label, cinemas, showings, upcoming, lastDate, titles };
}

export const yesPlanet = chain("yes_planet", "Yes Planet יס פלאנט", "https://www.planetcinema.co.il/il", 10100);
export const ravHen = chain("rav_hen", "Rav Hen רב חן", "https://www.rav-hen.co.il/rh", 10104);
