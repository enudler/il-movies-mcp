# Israeli Movies MCP

Lets an AI assistant find movie showtimes at Israel's cinema chains, hand you the link to pick seats and pay, and tell you when tickets for a new date go on sale.
Unofficial. Not affiliated with Yes Planet, Rav Hen, Cinema City, Movieland or seret.co.il.

[![CI](https://github.com/enudler/il-movies-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/enudler/il-movies-mcp/actions/workflows/ci.yml)

## What it does

- Finds showings for one day across four chains, by movie, cinema or city, start time and format (IMAX, 4DX, VIP, 3D, dubbed).
- Tags dubbing by language (`dubbed_he`, `dubbed_ru`) where the chain says it, and `original` for showings that are not dubbed, where the chain's data shows it. `dubbed` covers every language.
- Gives each showing's booking link. You pick seats and pay on the chain's own page; the server holds no seats and takes no payment.
- Lists every date the chains list a movie on, per cinema, including sold-out ones (marked for Yes Planet and Rav Hen), and reports dates that opened since it last looked. Run that on a schedule to hear when a premiere or next week's schedule opens.
- Takes Hebrew titles, and English ones for any film Yes Planet or Rav Hen sell. A film is found in every chain even when one adds "הסרט" or a dubbing note to its title; each keeps its own title.
- Needs no account and no sign-in.

| Chain | Showtimes from | Seats left | Booking link goes to |
|---|---|---|---|
| Yes Planet (`yes_planet`) | the chain's own feed | share of free seats | that showing's seat page |
| Rav Hen (`rav_hen`) | the chain's own feed | share of free seats | that showing's seat page |
| Movieland (`movieland`) | the chain's own feed | no | that showing's seat page |
| Cinema City (`cinema_city`) | seret.co.il's public listing | no | the cinema's page, where you pick the showing again |

Cinema City's own site does not publish its showtimes in a form this server reads, so they come from seret.co.il. That covers the regular weekly schedule; a one-off advance sale may be missing.

Example prompts:
- "What time is Avengers playing in Haifa tonight after 21:00?"
- "Any IMAX showings of Dune in Rishon LeZion on Friday?"
- "Which movies are dubbed at Cinema City Glilot tomorrow morning?"
- "What is playing within 15 km of Netanya tonight?"
- "Check every day whether tickets for the new Avatar opened at Yes Planet Ayalon, and tell me when they do."

## How it runs

| Mode | Runs on | Transport | Who signs in | Use it when |
|---|---|---|---|---|
| Local | your computer, started by your AI app | stdio | nobody: there is no account | one person, one computer |
| Hosted | a server you run (Docker) | Streamable HTTP at `/mcp` | clients send a static bearer token | phone, several apps or people, scheduled checks |

Supports both, from the same code.
There are no credentials for the cinemas in either mode. The only saved data is `seen.json`, the notes of `movie_dates`: in `~/.il-movies-mcp` locally, in the `/data` volume when hosted.

## Install

### Local (stdio)

Requires Node.js 22 or newer.

Claude Code:

    claude mcp add il-movies -- npx -y github:enudler/il-movies-mcp

Claude Desktop, Cursor and other apps with a JSON config:

```json
{
  "mcpServers": {
    "il-movies": {
      "command": "npx",
      "args": ["-y", "github:enudler/il-movies-mcp"]
    }
  }
}
```

From a clone: `git clone https://github.com/enudler/il-movies-mcp.git`, `npm install`, then use `"command": "node"` and `"args": ["/absolute/path/to/il-movies-mcp/src/index.js"]`.

### Hosted (Docker)

```bash
git clone https://github.com/enudler/il-movies-mcp.git
cd il-movies-mcp
cp .env.example .env         # set MCP_AUTH_TOKEN (openssl rand -hex 32)
docker compose up -d --build
```

The included `compose.yaml`:

```yaml
services:
  il-movies-mcp:
    image: ghcr.io/enudler/il-movies-mcp:latest
    build: .
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    environment:
      MCP_AUTH_TOKEN: ${MCP_AUTH_TOKEN:?set MCP_AUTH_TOKEN in .env}
    volumes:
      - movies-data:/data
    ports:
      - "127.0.0.1:3000:3000"

volumes:
  movies-data:
```

The image is built for amd64 and arm64, runs as a non-root user and has a health check on `/healthz`.
It listens on `127.0.0.1:3000` only: put an HTTPS reverse proxy or an MCP gateway in front of it. Then connect a client:

    claude mcp add --transport http il-movies https://movies.example.com/mcp \
      --header "Authorization: Bearer <MCP_AUTH_TOKEN>"

## Sign in

There is nothing to sign in to. The showtime feeds are public, and the server never touches an account at any cinema.
Hosted mode has one secret, `MCP_AUTH_TOKEN`, which protects your server, not a cinema account. Put it in `.env` and in your client's settings, never in the chat.
Booking happens in your browser, on the chain's page, with whatever account or card you use there.

## Configuration

| Variable | Default | What it does |
|---|---|---|
| `MCP_TRANSPORT` | `stdio` | `http` runs the hosted server. The Docker image sets it. |
| `MCP_AUTH_TOKEN` | none | Hosted only, required: the bearer token (16+ characters) every `/mcp` call must send. The server refuses to start without it. |
| `HOST` | `127.0.0.1` | Address the HTTP server binds to. The Docker image sets `0.0.0.0`, and compose publishes the port on `127.0.0.1` only. |
| `PORT` | `3000` | HTTP port. |
| `MOVIES_DATA_DIR` | `~/.il-movies-mcp` | Where `seen.json` lives. `/data` in Docker. |

Risky switches: none. No tool books, holds, pays or changes anything at a cinema.

## Tools

3 tools.

| Tool | What it does | Changes anything? |
|---|---|---|
| `find_showtimes` | Showings for one day, earliest first, with booking links. Filters: `movie`, `where` (cinema or city), `near` + `within_km`, `date`, `after`, `chain`, `tag`. | No |
| `movie_dates` | Every date the chains list a movie on, by cinema, with sold-out times and dates marked (Yes Planet and Rav Hen only), and the dates first seen in the last `opened_within_hours` (24 by default). | Only its own notes: which dates it has seen, in `seen.json` |
| `list_cinemas` | Each chain's cinemas with their city; with `near`, the nearest first. | No |

Good to know:
- A show that starts before 05:00 is listed under the evening before.
- `near` is a point as `lat,lng`; cinemas within `within_km` (20 by default) are kept and each answer carries `km`, a straight-line distance. The point is only compared with the cinema list inside the server: it is not stored and not sent to any site. Cinema City and Movieland positions are hand-listed, good to about a kilometre.
- `find_showtimes` returns at most 120 showings and says how many it left out. When a title finds nothing, `playing` lists what is showing. A chain that did not answer is listed under `skipped`, and the others still answer. A single cinema that could not be read, or only in part, is listed there with its `cinema` name, so what is missing from the answer for it proves nothing; this goes for `movie_dates` too.
- For a date after the last one a chain has published, `find_showtimes` adds a `note` with each such chain's last date: its empty answer does not mean nothing will play.
- `movie_dates` notices a new date only when it is called. Its first call for a movie and place records what is already on sale and reports none of it; later calls report what appeared since. Keep `opened_within_hours` a bit longer than the gap between scheduled runs. Asking again inside that window gives the same answer. A call that finds nothing while a chain's English titles cannot be read records nothing and names that chain under `skipped`.
- Showtime answers are kept in memory for 5 minutes, seret.co.il pages for 15, the film list (English titles) for an hour and the cinema lists for a day, so something new can take that long to appear.

## Security and privacy

- Data: the server reads public showtimes. It reads nothing about you and has no account anywhere.
- What leaves the machine: requests to `planetcinema.co.il`, `rav-hen.co.il`, `movieland.co.il` and `seret.co.il`. They carry a date and a cinema id, never your search words or anything personal.
- Storage: `seen.json` holds the movie and place words `movie_dates` was asked about and the dates it saw. It is written with file mode 0600, keeps the 200 most recently asked searches, and forgets dates once they pass.
- Writes: none outside that file. All three tools are marked non-destructive; `find_showtimes` and `list_cinemas` are marked read-only.
- Links: a booking link from a feed is passed on only when it is https on a known host: the chain's own site for Yes Planet and Rav Hen, and for Movieland its site or its ticketing provider, `biggerpicture.ai`. Anything else in a feed is dropped. Cinema City's link is fixed in the code.
- Site text is untrusted: movie and cinema names come from the chains' sites and reach the model as-is.
- Hosted clients: every `/mcp` call needs the bearer token, compared in constant time. Request bodies are capped at 1 MB, and an answer from a cinema site at 5 MB. There is no sign-in page and no OAuth, so one token means one shared server; give it only to your own clients.
- Hosting: serve it over HTTPS only and keep port 3000 off the network.
- Logs: start-up and unexpected errors only. No requests, searches or tokens.
- It never books, holds seats, pays, solves a CAPTCHA or works around a site's bot check. That is why ordering stays a link, and why Yes Planet and Rav Hen show a share of free seats instead of a seat map.

Found a security problem? Report it privately through this repository's Security → Report a vulnerability.

## Development

    npm install
    npm test              # offline: logic, the HTTP handler, and the sources against answers captured from the real sites
    npm run test:live     # asks the real sites, to notice when a chain changes its feed; daily on GitHub for Yes Planet and Rav Hen (the other two refuse its runners)
    npm start             # local stdio server
    npm run start:server  # HTTP server on 127.0.0.1:3000; needs MCP_AUTH_TOKEN

    node src/index.js find "הנוקמים" "חיפה"    # one search from the shell: movie, where, date
    node src/index.js dates "הנוקמים" "חיפה"   # the movie's open dates and what opened since the last run

## License

MIT. Unofficial: not affiliated with Yes Planet, Rav Hen, Cinema City, Movieland or seret.co.il.
