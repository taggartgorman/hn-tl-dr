import assert from "node:assert/strict";
import { test } from "node:test";
import { formatThreads, isEmptySummary, parseSummary, Summarizer } from "./summarize.ts";

test("parseSummary accepts plain JSON and trims bullets", () => {
  const summary = parseSummary('{"tldr": " Hello. ", "points": ["- one", "two", " "]}');
  assert.deepEqual(summary, { tldr: "Hello.", points: ["one", "two"] });
});

test("parseSummary tolerates code fences and reasoning tags", () => {
  const reply = '<think>{"no": 1}</think>\n```json\n{"tldr": "A.", "points": []}\n```';
  assert.deepEqual(parseSummary(reply), { tldr: "A.", points: [] });
});

test("parseSummary caps the number of points", () => {
  const points = Array.from({ length: 9 }, (_, i) => `p${i}`);
  assert.equal(parseSummary(JSON.stringify({ tldr: "x", points })).points.length, 5);
});

test("parseSummary rejects the wrong shape", () => {
  assert.throws(() => parseSummary('{"tldr": 1, "points": []}'));
  assert.throws(() => parseSummary('{"tldr": "x", "points": [], "extra": true}'));
  assert.throws(() => parseSummary("no json here"));
});

test("isEmptySummary detects the not-an-article result", () => {
  assert.equal(isEmptySummary({ tldr: "", points: [] }), true);
  assert.equal(isEmptySummary({ tldr: "x", points: [] }), false);
});

test("formatThreads numbers threads in rank order and indents replies", () => {
  const text = formatThreads([
    { author: "a", text: "top\nsecond line", replies: [{ author: "b", text: "reply" }] },
    { author: "c", text: "next", replies: [] },
  ]);
  assert.equal(
    text,
    "[1] a:\n    top\n    second line\n    [1.1] b:\n        reply\n\n[2] c:\n    next",
  );
});

test("Summarizer counts summaries returned and summaries given up on", async (t) => {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const responses = [
    reply(200, { choices: [{ message: { content: '{"tldr":"t","points":["p"]}' } }] }),
    reply(401, { error: { message: "no credit" } }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift() as Response);

  const summarizer = new Summarizer({
    openRouterApiKey: "k",
    openRouterModel: "m",
    storyCount: 1,
  });
  assert.deepEqual(await summarizer.textPost("title", "body"), { tldr: "t", points: ["p"] });
  await assert.rejects(summarizer.textPost("title", "body"), /HTTP 401/);
  assert.equal(summarizer.succeeded, 1);
  assert.equal(summarizer.failed, 1);
});
