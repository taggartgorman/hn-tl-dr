import assert from "node:assert/strict";
import { test } from "node:test";
import { formatThreads, isEmptySummary, parseSummary } from "./summarize.ts";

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
