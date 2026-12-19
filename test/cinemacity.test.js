import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "../src/sources/cinemacity.js";

const HTML = `<div><a name="m1"></a><a href="s_movies.asp?MID=1" class="TitGreen20" title="x">סרט א</a>
<div class="stbox" title="20/12/2026"><span class="hour">15:00</span> <span style="display:block;" title="אולם הקרנה">אולם 11</span><span title="y">צפי סיום: 17:13</span></div>
<div class="stbox" title="21/12/2026 | אולם לאונג'"><span class="hour">19:00</span><div class="specialnotice" title="z">LOUNGE</div></div>
<a name="m2"></a><a class="TitGreen20" title="x">סרט ב</a>
<div class="stbox" title="20/12/2026 | מדובב"><span class="hour">10:30</span><div class="specialnotice">מדובב</div></div></div>`;

test("listing page: each showing gets its movie, date, hall and tags", () => {
  const rows = parse(HTML, { name: "סינמה סיטי גלילות", city: "גלילות", slug: "glilot" });
  assert.deepEqual(rows.map((r) => [r.movie, r.time, r.hall, r.tags]), [
    ["סרט א", "2026-12-20T15:00", "אולם 11", []],
    ["סרט א", "2026-12-21T19:00", undefined, ["lounge"]],
    ["סרט ב", "2026-12-20T10:30", undefined, ["dubbed"]],
  ]);
  assert.equal(rows[0].book_url, "https://www.cinema-city.co.il/city/glilot");
});
