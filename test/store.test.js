import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileStore } from "../src/store.js";

test("the seen file survives a missing folder, a half-written file and a wrong shape", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "il-movies-"));
  const dir = path.join(root, "not-there-yet");
  const store = fileStore(dir);
  assert.deepEqual(await store.load(), {});
  await store.save({ k: { a: { "2026-12-20|x": 0 } } });
  assert.deepEqual(await store.load(), { k: { a: { "2026-12-20|x": 0 } } });
  await Promise.all([1, 2, 3, 4].map((n) => store.save({ k: { a: { "2026-12-20|x": n } } })));
  assert.deepEqual(await fs.readdir(dir), ["seen.json"]);

  for (const broken of ['{"k": {"a"', "[1,2]", "null", '{"k": null}', '{"k": {"a": null}}']) {
    await fs.writeFile(path.join(dir, "seen.json"), broken);
    assert.deepEqual(await store.load(), {});
  }
  await fs.rm(root, { recursive: true });
});
