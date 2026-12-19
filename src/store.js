import fs from "node:fs/promises";
import path from "node:path";

/** What movie_dates has seen, as one JSON file. */
export function fileStore(dir) {
  const file = path.join(dir, "seen.json");
  return {
    // An unreadable file starts over: every search gets a new baseline, which beats a tool that only throws.
    load: async () => {
      try {
        const all = JSON.parse(await fs.readFile(file, "utf8"));
        if (all && typeof all === "object" && !Array.isArray(all)) return all;
      } catch (e) {
        if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e;
      }
      return {};
    },
    // Written beside the file and renamed over it, so a crash mid-write leaves the old file whole.
    save: async (all) => {
      await fs.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
      await fs.rename(tmp, file);
    },
  };
}
