import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeEntities, htmlToText, mapPool, truncate } from "./util.ts";

test("htmlToText converts HN comment HTML to plain text", () => {
  const html =
    'First &amp; foremost.<p>See <a href="https://x.test/" rel="nofollow">https:&#x2F;&#x2F;x.test&#x2F;</a> &gt; <i>this</i>.<p><pre><code>a &lt; b</code></pre>';
  assert.equal(htmlToText(html), "First & foremost.\n\nSee https://x.test/ > this.\n\na < b");
});

test("decodeEntities handles numeric, hex and named entities and leaves unknown ones", () => {
  assert.equal(decodeEntities("&#39;&#x27;&quot;&bogus;"), "''\"&bogus;");
});

test("truncate marks the cut", () => {
  assert.equal(truncate("abcdef", 10), "abcdef");
  assert.equal(truncate("abcdef", 3), "abc […]");
});

test("mapPool keeps order and respects the limit", async () => {
  let inFlight = 0;
  let peak = 0;
  const results = await mapPool([5, 1, 4, 2, 3], 2, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, n));
    inFlight--;
    return n * 10;
  });
  assert.deepEqual(results, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
});
