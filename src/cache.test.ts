import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  type CacheEntry,
  needsArticle,
  needsDiscussion,
  pruneCache,
  readEntry,
  willRetryArticle,
  writeEntry,
} from "./cache.ts";

const summary = { tldr: "t", points: [] };
const base: CacheEntry = { id: 1, title: "t", lastSeen: "2026-12-10T00:00:00.000Z" };

test("needsArticle: missing, ok and unreadable with spaced retries", () => {
  assert.equal(needsArticle(undefined), true);
  assert.equal(needsArticle(base), true);
  assert.equal(needsArticle({ ...base, article: { status: "ok", summary, at: "" } }), false);

  const at = "2026-12-10T00:00:00.000Z";
  const unreadable = (attempts: number): CacheEntry => ({
    ...base,
    article: { status: "unreadable", reason: "x", attempts, at },
  });
  const after = (hours: number) => new Date(Date.parse(at) + hours * 60 * 60 * 1000);
  assert.equal(needsArticle(unreadable(1), after(2)), false, "3h wait after the first attempt");
  assert.equal(needsArticle(unreadable(1), after(2.9)), true, "a run a few minutes early counts");
  assert.equal(needsArticle(unreadable(2), after(5)), false, "6h wait after the second");
  assert.equal(needsArticle(unreadable(2), after(5.9)), true);
  assert.equal(needsArticle(unreadable(3), after(100)), false, "no attempts left");

  assert.equal(willRetryArticle(unreadable(2).article), true);
  assert.equal(willRetryArticle(unreadable(3).article), false);
});

test("needsDiscussion requires 25% and 10 new comments", () => {
  const at = (commentCount: number): CacheEntry => ({
    ...base,
    discussion: { summary, commentCount, at: "" },
  });
  assert.equal(needsDiscussion(base, 5), true);
  assert.equal(needsDiscussion(at(20), 29), false, "only 9 new");
  assert.equal(needsDiscussion(at(20), 30), true, "10 new, 50%");
  assert.equal(needsDiscussion(at(100), 124), false, "24%");
  assert.equal(needsDiscussion(at(100), 125), true, "25%");
});

test("writeEntry and readEntry round-trip; pruneCache drops entries older than 14 days", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "hn-tldr-cache-"));
  try {
    const now = new Date("2026-12-20T00:00:00.000Z");
    await writeEntry({ ...base, id: 1, lastSeen: "2026-12-19T00:00:00.000Z" }, dir);
    await writeEntry({ ...base, id: 2, lastSeen: "2026-12-01T00:00:00.000Z" }, dir);
    assert.equal((await readEntry(1, dir))?.id, 1);
    assert.equal(await readEntry(99, dir), undefined);

    assert.equal(await pruneCache(now, dir), 1);
    assert.deepEqual(await readdir(dir), ["1.json"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
