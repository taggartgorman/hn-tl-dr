import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ArticleFetcher,
  articleHtmlToText,
  desktopUserAgent,
  extractReadable,
  looksLikeDownload,
} from "./article.ts";

test("looksLikeDownload spots files by extension", () => {
  assert.equal(looksLikeDownload("https://arxiv.org/pdf/2401.00001.pdf"), true);
  assert.equal(looksLikeDownload("https://x.test/file.PDF?dl=1"), true);
  assert.equal(looksLikeDownload("https://x.test/blog/post"), false);
  assert.equal(looksLikeDownload("https://x.test/post.html"), false);
});

test("desktopUserAgent reports an ordinary Chrome", () => {
  const ua = desktopUserAgent("141.0.7390.37");
  assert.match(ua, /Chrome\/141\.0\.0\.0 Safari/);
  assert.ok(!ua.includes("Headless"));
  assert.match(desktopUserAgent("141.0.0.0", "darwin"), /\(Macintosh; /);
  assert.match(desktopUserAgent("141.0.0.0", "win32"), /\(Windows NT /);
  assert.match(desktopUserAgent("141.0.0.0", "linux"), /\(X11; Linux /);
});

test("articleHtmlToText keeps block boundaries", () => {
  assert.equal(
    articleHtmlToText("<h1>Title</h1><p>One &amp; two.</p><ul><li>a</li><li>b</li></ul>"),
    "Title\n\nOne & two.\n\n- a\n\n- b",
  );
});

test("extractReadable finds the main content and drops navigation", () => {
  const paragraph = "This is a sentence of the article body, long enough to count. ".repeat(8);
  const html = `<!doctype html><html><head><title>T</title></head><body>
    <nav><a href="/">Home</a> <a href="/about">About</a></nav>
    <article><h1>Headline</h1><p>${paragraph}</p><p>${paragraph}</p><p>${paragraph}</p></article>
    <footer>Copyright footer links</footer></body></html>`;
  const text = extractReadable(html, "https://x.test/a");
  assert.ok(text.includes("This is a sentence of the article body"));
  assert.ok(!text.includes("Copyright footer links"));
});

test("a link to a file is a permanent failure and needs no browser", async () => {
  const fetcher = new ArticleFetcher();
  assert.deepEqual(await fetcher.fetch("https://x.test/paper.pdf"), {
    ok: false,
    reason: "link is a file download",
    permanent: true,
  });
  await fetcher.close();
});
