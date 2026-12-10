import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ARTICLE_RETRY_BASE_HOURS,
  ARTICLE_RETRY_SLACK_MINUTES,
  CACHE_DIR,
  CACHE_TTL_DAYS,
  DISCUSSION_REFRESH_MIN_NEW,
  DISCUSSION_REFRESH_RATIO,
  MAX_ARTICLE_ATTEMPTS,
} from "./config.ts";
import type { Summary } from "./summarize.ts";

export type ArticleState =
  | { status: "ok"; summary: Summary; at: string }
  | { status: "unreadable"; reason: string; attempts: number; at: string };

export interface DiscussionState {
  summary: Summary;
  /** The story's comment count (`descendants`) when the summary was made. */
  commentCount: number;
  at: string;
}

export interface CacheEntry {
  id: number;
  title: string;
  /** When the story was last seen on the front page. */
  lastSeen: string;
  article?: ArticleState;
  discussion?: DiscussionState;
}

function entryPath(id: number, dir: string): string {
  return path.join(dir, `${id}.json`);
}

export async function readEntry(id: number, dir = CACHE_DIR): Promise<CacheEntry | undefined> {
  try {
    return JSON.parse(await readFile(entryPath(id, dir), "utf8")) as CacheEntry;
  } catch {
    return undefined;
  }
}

/** Writes an entry atomically, so an interrupted run never leaves a half-written file. */
export async function writeEntry(entry: CacheEntry, dir = CACHE_DIR): Promise<void> {
  await mkdir(dir, { recursive: true });
  const target = entryPath(entry.id, dir);
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(entry, null, 2)}\n`);
  await rename(temp, target);
}

/** True when an unreadable article has attempts left, whether or not a retry is due yet. */
export function willRetryArticle(article: ArticleState | undefined): boolean {
  return article?.status === "unreadable" && article.attempts < MAX_ARTICLE_ATTEMPTS;
}

/**
 * An article is fetched when it has no result yet, or was unreadable, has attempts left and
 * the wait since the last attempt is over. The wait grows with each attempt (about 3 hours
 * after the first, 6 after the second), so hourly runs do not use up every attempt in one
 * outage. Each wait is 15 minutes short of the round figure, because scheduled runs do not
 * start at exactly the same minute each hour.
 */
export function needsArticle(entry: CacheEntry | undefined, now = new Date()): boolean {
  const article = entry?.article;
  if (!article) return true;
  if (article.status !== "unreadable" || !willRetryArticle(article)) return false;
  const last = Date.parse(article.at);
  if (Number.isNaN(last)) return true;
  const waitMinutes =
    ARTICLE_RETRY_BASE_HOURS * article.attempts * 60 - ARTICLE_RETRY_SLACK_MINUTES;
  const waitMs = waitMinutes * 60 * 1000;
  return now.getTime() - last >= waitMs;
}

/**
 * A discussion is summarized when there is no summary yet, or when the comment count has grown
 * by at least 25% and by at least 10 comments since the last summary.
 */
export function needsDiscussion(entry: CacheEntry | undefined, commentCount: number): boolean {
  const discussion = entry?.discussion;
  if (!discussion) return true;
  const growth = commentCount - discussion.commentCount;
  return (
    growth >= DISCUSSION_REFRESH_MIN_NEW &&
    growth >= discussion.commentCount * DISCUSSION_REFRESH_RATIO
  );
}

/** Deletes entries for stories not seen on the front page for CACHE_TTL_DAYS. Returns the count. */
export async function pruneCache(now = new Date(), dir = CACHE_DIR): Promise<number> {
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return 0;
  }
  const cutoff = now.getTime() - CACHE_TTL_DAYS * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const file of files) {
    const filePath = path.join(dir, file);
    if (file.endsWith(".tmp")) {
      await rm(filePath, { force: true });
      continue;
    }
    if (!file.endsWith(".json")) continue;
    const id = Number.parseInt(file, 10);
    const entry = await readEntry(id, dir);
    const lastSeen = entry ? Date.parse(entry.lastSeen) : Number.NaN;
    if (!entry || Number.isNaN(lastSeen) || lastSeen < cutoff) {
      await rm(filePath, { force: true });
      removed++;
    }
  }
  return removed;
}
