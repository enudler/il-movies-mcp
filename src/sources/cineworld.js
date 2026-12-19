import { getJson } from "./http.js";

const FORMAT = /^(2d|3d|imax|4dx|vip|screenx|dubbed|subbed)$/;
const slugWords = (link) => link?.match(/\/films\/([^/]+)\//)?.[1].replaceAll("-", " ");

/** Yes Planet and Rav Hen run the same site software under different hosts and tenant ids. */
function chain(name, label, base, tenant) {
  const api = `${base}/data-api-service/v1/quickbook/${tenant}`;
  let cached;

  // ponytail: the cinema list is kept until restart; add an expiry if a chain opens cinemas faster than this gets redeployed.
  const cinemas = () =>
    (cached ??= getJson(`${api}/cinemas/with-event/until/${new Date().getFullYear() + 1}-12-31?attr=&lang=he_IL`)
      .then(({ body }) => body.cinemas.map((c) => ({ chain: name, id: c.id, name: c.displayName, city: c.addressInfo?.city, address: c.addressInfo?.address1 })))
      .catch((e) => {
        cached = undefined;
        throw e;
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
        // A show after midnight belongs to the evening before.
        day: e.businessDay,
        hall: e.auditorium,
        tags: e.attributeIds.filter((a) => FORMAT.test(a)),
        sold_out: e.soldOut,
        seats_free_pct: e.availabilityRatio == null ? undefined : Math.round(e.availabilityRatio * 100),
        // The plain bookingLink answers 404 to a browser; the launch link is the one the site's own buttons use.
        book_url: e.bookingRouterLaunchLink ?? e.bookingLink,
      };
    });
  }

  const wanted = async (keep) => (await cinemas()).filter(keep);
  const showings = async (date, keep) => (await Promise.all((await wanted(keep)).map((c) => day(c, date)))).flat();

  // The feed has no "dates of one film" call: every open date of each cinema is read, about 6 dates a cinema.
  async function upcoming(isMovie, keep) {
    const perCinema = await Promise.all(
      (await wanted(keep)).map(async (c) => {
        const { body } = await getJson(`${api}/dates/in-cinema/${c.id}/until/${new Date().getFullYear() + 1}-12-31?attr=&lang=he_IL`);
        return Promise.all(body.dates.map((date) => day(c, date)));
      }),
    );
    return perCinema.flat(2).filter((s) => isMovie(s.movie, s.aka));
  }

  return { name, label, cinemas, showings, upcoming };
}

export const yesPlanet = chain("yes_planet", "Yes Planet יס פלאנט", "https://www.planetcinema.co.il/il", 10100);
export const ravHen = chain("rav_hen", "Rav Hen רב חן", "https://www.rav-hen.co.il/rh", 10104);
