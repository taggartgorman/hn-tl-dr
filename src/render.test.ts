import assert from "node:assert/strict";
import { test } from "node:test";
import { domainOf, renderPage, type StoryView, safeHttpUrl, timeAgo } from "./render.ts";

const now = new Date("2026-12-10T12:00:00.000Z");

function story(overrides: Partial<StoryView> = {}): StoryView {
  return {
    rank: 1,
    id: 42,
    title: "A story",
    url: "https://www.example.com/post",
    points: 10,
    author: "pg",
    time: now.getTime() / 1000 - 3 * 3600,
    comments: 5,
    isJob: false,
    article: { kind: "summary", summary: { tldr: "Article tldr.", points: ["one", "two"] } },
    discussion: { kind: "note", text: "Too few comments to summarize yet." },
    ...overrides,
  };
}

test("renderPage escapes model output and titles", () => {
  const html = renderPage(
    [
      story({
        title: "<script>alert(1)</script>",
        article: {
          kind: "summary",
          summary: { tldr: '<img src=x onerror="alert(1)">', points: ["<b>bold</b>"] },
        },
      }),
    ],
    { generatedAt: now, model: "m" },
  );
  assert.ok(!html.includes("<script>alert"));
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("<b>bold"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("renderPage puts bullet points in a collapsed details element and needs no script", () => {
  const html = renderPage([story()], { generatedAt: now, model: "m" });
  assert.match(
    html,
    /<details><summary>Key points<\/summary><ul><li>one<\/li><li>two<\/li><\/ul><\/details>/,
  );
  assert.ok(!html.includes("<details open"));
  assert.ok(!html.includes("<script"));
  assert.ok(html.includes("(example.com)"));
  assert.ok(html.includes("3 hours ago"));
  assert.ok(html.includes("https://news.ycombinator.com/item?id=42"));
  assert.ok(html.includes("prefers-color-scheme: dark"));
  assert.ok(html.includes('<meta name="robots" content="noindex">'));
});

test("renderPage opens every link in a new tab", () => {
  const html = renderPage([story()], { generatedAt: now, model: "m" });
  const anchors = html.match(/<a [^>]*>/g) ?? [];
  assert.equal(anchors.length, 4, "header, title, age and comments links");
  for (const anchor of anchors) {
    assert.match(anchor, / target="_blank" rel="noopener"/);
  }
});

test("renderPage links unsafe URLs to the HN thread instead", () => {
  const html = renderPage([story({ url: "javascript:alert(1)" })], {
    generatedAt: now,
    model: "m",
  });
  assert.ok(!html.includes("javascript:"));
});

test("helpers", () => {
  assert.equal(safeHttpUrl("ftp://x"), undefined);
  assert.equal(domainOf("https://www.news.example.org/a"), "news.example.org");
  assert.equal(timeAgo(now.getTime() / 1000 - 60, now), "1 minute ago");
  assert.equal(timeAgo(now.getTime() / 1000 - 2 * 86400, now), "2 days ago");
});
