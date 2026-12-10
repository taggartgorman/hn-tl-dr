import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { ArticleFetcher } from "./article.ts";
import {
  type CacheEntry,
  needsArticle,
  needsDiscussion,
  pruneCache,
  readEntry,
  willRetryArticle,
  writeEntry,
} from "./cache.ts";
import {
  DIST_DIR,
  HN_REQUEST_CONCURRENCY,
  loadSettings,
  MAX_ARTICLE_ATTEMPTS,
  MIN_COMMENTS_FOR_DISCUSSION,
  type Settings,
  STORY_CONCURRENCY,
} from "./config.ts";
import { countComments, getItem, getTopStoryIds, type HnItem, selectThreads } from "./hn.ts";
import { renderPage, type StoryView, type SummaryView } from "./render.ts";
import { isEmptySummary, Summarizer } from "./summarize.ts";
import { errorMessage, htmlToText, log, mapPool, sleep } from "./util.ts";

const UNAVAILABLE: SummaryView = { kind: "note", text: "Summary unavailable. It will be retried." };

interface RunContext {
  fetcher: ArticleFetcher;
  summarizer: Summarizer;
  now: string;
}

async function articleView(
  item: HnItem,
  title: string,
  entry: CacheEntry,
  ctx: RunContext,
): Promise<SummaryView> {
  // Link story: load the page, then summarize it.
  if (item.url) {
    if (needsArticle(entry, new Date(ctx.now))) {
      const result = await ctx.fetcher.fetch(item.url);
      const attempts = (entry.article?.status === "unreadable" ? entry.article.attempts : 0) + 1;
      if (!result.ok) {
        entry.article = {
          status: "unreadable",
          reason: result.reason,
          // A permanent failure uses up every attempt at once, so it is never retried.
          attempts: result.permanent ? MAX_ARTICLE_ATTEMPTS : attempts,
          at: ctx.now,
        };
      } else {
        try {
          const summary = await ctx.summarizer.article(title, item.url, result.text);
          entry.article = isEmptySummary(summary)
            ? {
                status: "unreadable",
                reason: "not an article (paywall or error page)",
                attempts,
                at: ctx.now,
              }
            : { status: "ok", summary, at: ctx.now };
        } catch (error) {
          log(`  article summary failed for ${item.id}: ${errorMessage(error)}`);
          return UNAVAILABLE;
        }
      }
    }
    const article = entry.article;
    if (article?.status === "ok") return { kind: "summary", summary: article.summary };
    const retry = willRetryArticle(article) ? " It will be retried." : "";
    return {
      kind: "note",
      text: `The article could not be read: ${article?.reason ?? "unknown error"}.${retry}`,
    };
  }

  // Text post (Ask HN and similar): summarize the body. No browser needed.
  if (item.text) {
    if (entry.article?.status !== "ok") {
      try {
        const summary = await ctx.summarizer.textPost(title, htmlToText(item.text));
        if (isEmptySummary(summary))
          return { kind: "note", text: "The post text could not be summarized." };
        entry.article = { status: "ok", summary, at: ctx.now };
      } catch (error) {
        log(`  post summary failed for ${item.id}: ${errorMessage(error)}`);
        return UNAVAILABLE;
      }
    }
    return { kind: "summary", summary: entry.article.summary };
  }

  return { kind: "note", text: "No article: this post has only a title." };
}

async function discussionView(
  item: HnItem,
  title: string,
  entry: CacheEntry,
  ctx: RunContext,
): Promise<SummaryView> {
  if (item.type === "job") return { kind: "note", text: "Job postings have no comments." };

  const commentCount = item.descendants ?? 0;
  const cached = (): SummaryView | undefined =>
    entry.discussion ? { kind: "summary", summary: entry.discussion.summary } : undefined;
  const tooFew: SummaryView = { kind: "note", text: "Too few comments to summarize yet." };

  if (commentCount < MIN_COMMENTS_FOR_DISCUSSION) return cached() ?? tooFew;
  if (!needsDiscussion(entry, commentCount)) return cached() ?? tooFew;

  try {
    const threads = await selectThreads(item);
    if (countComments(threads) < MIN_COMMENTS_FOR_DISCUSSION) return cached() ?? tooFew;
    const summary = await ctx.summarizer.discussion(title, threads);
    entry.discussion = { summary, commentCount, at: ctx.now };
    return { kind: "summary", summary };
  } catch (error) {
    log(`  discussion summary failed for ${item.id}: ${errorMessage(error)}`);
    return cached() ?? UNAVAILABLE;
  }
}

async function processStory(item: HnItem, rank: number, ctx: RunContext): Promise<StoryView> {
  const title = item.title ?? "[untitled]";
  const entry: CacheEntry = (await readEntry(item.id)) ?? { id: item.id, title, lastSeen: ctx.now };
  entry.title = title;
  entry.lastSeen = ctx.now;

  const [article, discussion] = await Promise.all([
    articleView(item, title, entry, ctx).catch((error: unknown) => {
      log(`  article failed for ${item.id}: ${errorMessage(error)}`);
      return UNAVAILABLE;
    }),
    discussionView(item, title, entry, ctx),
  ]);
  await writeEntry(entry);

  log(`#${rank} ${title}`);
  return {
    rank,
    id: item.id,
    title,
    url: item.url,
    points: item.score ?? 0,
    author: item.by ?? "[unknown]",
    time: item.time ?? 0,
    comments: item.descendants ?? 0,
    isJob: item.type === "job",
    article,
    discussion,
  };
}

async function writePage(html: string): Promise<string> {
  await mkdir(DIST_DIR, { recursive: true });
  const target = path.join(DIST_DIR, "index.html");
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, html);
  await rename(temp, target);
  return target;
}

async function runOnce(settings: Settings): Promise<void> {
  const started = Date.now();
  const generatedAt = new Date();
  log(`Fetching top ${settings.storyCount} stories (model: ${settings.openRouterModel})`);

  const ids = await getTopStoryIds(settings.storyCount);
  const items = (await mapPool(ids, HN_REQUEST_CONCURRENCY, getItem)).filter(
    (item): item is HnItem => item !== null && !item.dead && !item.deleted,
  );

  const ctx: RunContext = {
    fetcher: new ArticleFetcher(),
    summarizer: new Summarizer(settings),
    now: generatedAt.toISOString(),
  };
  let stories: StoryView[];
  try {
    stories = await mapPool(items, STORY_CONCURRENCY, (item, i) => processStory(item, i + 1, ctx));
  } finally {
    await ctx.fetcher.close();
  }

  const target = await writePage(
    renderPage(stories, { generatedAt, model: settings.openRouterModel }),
  );
  const pruned = await pruneCache(generatedAt);

  const { calls, promptTokens, completionTokens, cost } = ctx.summarizer.usage;
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  log(
    `Wrote ${path.relative(process.cwd(), target)} in ${seconds}s. ` +
      `${calls} model calls, ${promptTokens} input and ${completionTokens} output tokens, ` +
      `$${cost.toFixed(4)}. Pruned ${pruned} cache entries.`,
  );

  // Individual failures are tolerated, but a run where no summary could be made means the key,
  // the credit or the model is broken. Fail so an unattended run is noticed, not published.
  const { succeeded, failed } = ctx.summarizer;
  if (failed > 0 && succeeded === 0) {
    throw new Error(`all ${failed} summaries failed; see the errors above`);
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { every: { type: "string" } } });
  const settings = loadSettings();

  if (values.every === undefined) {
    await runOnce(settings);
    return;
  }

  const minutes = Number(values.every);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error(`--every takes a number of minutes, got "${values.every}"`);
  }
  const interval = minutes * 60_000;
  for (;;) {
    const started = Date.now();
    try {
      await runOnce(settings);
    } catch (error) {
      log(`Run failed: ${errorMessage(error)}`);
    }
    const wait = Math.max(0, started + interval - Date.now());
    log(`Next run at ${new Date(Date.now() + wait).toTimeString().slice(0, 8)}`);
    await sleep(wait);
  }
}

main().catch((error: unknown) => {
  log(`Fatal: ${errorMessage(error)}`);
  process.exitCode = 1;
});
