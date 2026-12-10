import assert from "node:assert/strict";
import { test } from "node:test";
import { REPLIES_PER_COMMENT, TOP_LEVEL_COMMENTS } from "./config.ts";
import { countComments, firstLiveComments, type HnItem, selectThreads } from "./hn.ts";

function fakeApi(items: HnItem[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const requested: number[] = [];
  const get = async (id: number) => {
    requested.push(id);
    return byId.get(id) ?? null;
  };
  return { get, requested };
}

test("firstLiveComments keeps kids order and skips dead, deleted and missing items", async () => {
  const { get, requested } = fakeApi([
    { id: 1, type: "comment", text: "one" },
    { id: 2, type: "comment", dead: true, text: "dead" },
    { id: 3, type: "comment", deleted: true },
    { id: 5, type: "comment", text: "five" },
    { id: 6, type: "comment", text: "six" },
    { id: 7, type: "comment", text: "seven" },
  ]);
  const live = await firstLiveComments([1, 2, 3, 4, 5, 6, 7], 3, get);
  assert.deepEqual(
    live.map((item) => item.id),
    [1, 5, 6],
  );
  assert.ok(!requested.includes(7), "does not fetch past what it needs");
});

test("selectThreads samples top-level comments and their first replies in rank order", async () => {
  const items: HnItem[] = [];
  const topIds: number[] = [];
  for (let i = 1; i <= 12; i++) {
    const id = i * 100;
    const kids = [id + 1, id + 2, id + 3, id + 4, id + 5];
    topIds.push(id);
    items.push({ id, type: "comment", by: `user${i}`, text: `<p>top ${i}</p>`, kids });
    for (const kid of kids) {
      items.push({ id: kid, type: "comment", by: "r", text: `reply ${kid}`, dead: kid === id + 1 });
    }
  }
  const story: HnItem = { id: 1, type: "story", kids: topIds };
  const { get } = fakeApi(items);

  const threads = await selectThreads(story, get);
  assert.equal(threads.length, TOP_LEVEL_COMMENTS);
  assert.equal(threads[0]?.author, "user1");
  assert.equal(threads[0]?.text, "top 1");
  assert.deepEqual(
    threads[0]?.replies.map((reply) => reply.text),
    ["reply 102", "reply 103", "reply 104"],
  );
  assert.equal(countComments(threads), TOP_LEVEL_COMMENTS * (1 + REPLIES_PER_COMMENT));
});

test("selectThreads caps long comments", async () => {
  const { get } = fakeApi([{ id: 2, type: "comment", by: "a", text: "x".repeat(10_000) }]);
  const [thread] = await selectThreads({ id: 1, type: "story", kids: [2] }, get);
  assert.ok(thread && thread.text.length < 2_000);
  assert.ok(thread?.text.endsWith("[…]"));
});
