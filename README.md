# il-movies-mcp

An MCP server that finds movie showtimes in Israeli cinema chains and hands back the chain's own link for picking seats and paying.

| Chain | Showtimes | Seats left | Order |
| --- | --- | --- | --- |
| Yes Planet | yes | share of free seats | link to the chain's seat page |
| Rav Hen | yes | share of free seats | link to the chain's seat page |
| Movieland | yes | no | link to the chain's seat page |
| Cinema City | yes, about a week ahead, from seret.co.il | no | link to the cinema's page |

The server reads the public showtime feeds the chains' own sites use. Cinema City is the exception: its showtimes come from the public listings on seret.co.il, and its `book_url` is the cinema's page on cinema-city.co.il, where you pick the showing again. It holds no seats, takes no payment, and needs no account: you choose seats and pay on the chain's page behind `book_url`.

Not affiliated with any of the chains.

## Tools

- `find_showtimes`: showings for one day, earliest first. All arguments are optional.
  - `movie`: words from the title. Titles are in Hebrew. An English title works for films Yes Planet or Rav Hen also show in the same search: they carry the English name, and the same Hebrew title is then found in the other chains.
  - `where`: words from the cinema or city name, e.g. `ראשון לציון`, `פלאנט אילון`.
  - `date`: `YYYY-MM-DD` in Israel time, today by default.
  - `after`: `HH:MM`, earliest start time. For today the default is now.
  - `chain`: `yes_planet`, `rav_hen`, `cinema_city` or `movieland`.
  - `tag`: only showings with this tag, e.g. `imax`, `dubbed`, `vip`, `3d`.
- `movie_dates`: every upcoming date a movie can be booked for, by cinema, and what opened lately. Arguments: `movie` (required), `where`, `chain`, `opened_within_hours` (24 by default).
  - `dates`: each date with its cinemas and start times.
  - `opened`: showings on a date and cinema the server first saw in the last `opened_within_hours`, each with its `book_url`. Asking again inside that window gives the same answer.
- `list_cinemas`: each chain's cinemas with their city.

### Knowing when a new date opens

The server notices a new date only when `movie_dates` is called. The first call for a movie and place records what is already on sale and reports none of it. Later calls report what appeared since.

So run it on a schedule with the same `movie` and `where`, for example once a day from a scheduled agent task: "call movie_dates for הנוקמים in חיפה and tell me if opened is not empty". Keep `opened_within_hours` a bit longer than the gap between runs. When a chain opens sales for a new date, the next run lists it under `opened` with the link to pick seats and pay.

Cinema City's regular weekly schedule is covered; its one-off advance sales may not be on seret.co.il.

A showing looks like this:

```json
{
  "chain": "rav_hen",
  "cinema": "רב חן דיזינגוף",
  "city": "תל אביב",
  "movie": "...",
  "minutes": 149,
  "time": "2026-12-20T16:30",
  "hall": "אולם 1",
  "tags": ["2d", "subbed"],
  "seats_free_pct": 99,
  "book_url": "https://www.rav-hen.co.il/rh/booking-router/launch/..."
}
```

A show that starts before 05:00 is listed under the evening before, in every chain. Feed answers are kept in memory for 5 minutes (15 for seret.co.il pages), so a new showing can take that long to appear.

At most 120 showings come back; a `note` says how many were left out. When a title search finds nothing, `playing` lists the titles showing that day. A chain that did not answer is listed under `skipped`, and the others still answer.

## Run

Needs Node 22 or newer.

```sh
npm install
node src/index.js                       # MCP over stdio
node src/index.js find "הנוקמים" "חיפה"   # one search from the shell: movie, where, date
node src/index.js dates "הנוקמים" "חיפה"  # the movie's open dates and what opened since the last run
```

Claude Code:

```sh
claude mcp add il-movies -- node /path/to/il-movies-mcp/src/index.js
```

### Over HTTP

```sh
MCP_TRANSPORT=http MCP_AUTH_TOKEN=<16+ characters> node src/index.js
```

Serves `POST /mcp` on `127.0.0.1:3000` (`HOST`, `PORT`), which needs `Authorization: Bearer <MCP_AUTH_TOKEN>`, and `GET /healthz`.

`compose.yaml` runs it in Docker on a private network named `proxy-network`, with no published port: put an MCP gateway in front of it. Copy `.env.example` to `.env` and set `MCP_AUTH_TOKEN`.

## Privacy

The only thing stored is `seen.json` in `DATA_DIR` (`./data` by default, `/data` in Docker): the movie searches `movie_dates` was asked about and the dates it saw for them. The only outgoing requests are to the chains' public showtime feeds and seret.co.il's listings, and they carry no personal details.

## Test

```sh
npm test            # offline: logic, the HTTP handler, and the sources against answers captured from the real sites
npm run test:live   # asks the real sites, to notice when a chain changes its feed
```

## License

MIT
