import { COMMENT_CHAR_CAP, HN_API, REPLIES_PER_COMMENT, TOP_LEVEL_COMMENTS } from "./config.ts";
import { htmlToText, sleep, truncate } from "./util.ts";

/** An item from the official Firebase API. Fields are absent when they do not apply. */
export interface HnItem {
  id: number;
  type?: "story" | "comment" | "job" | "poll" | "pollopt";
  by?: string;
  time?: number;
  title?: string;
  url?: string;
  text?: string;
  score?: number;
  descendants?: number;
  kids?: number[];
  dead?: boolean;
  deleted?: boolean;
}

export interface Comment {
  author: string;
  text: string;
}

export interface Thread extends Comment {
  replies: Comment[];
}

export type GetItem = (id: number) => Promise<HnItem | null>;

async function fetchJson<T>(url: string, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(500 * attempt);
    }
  }
  throw lastError;
}

export async function getTopStoryIds(count: number): Promise<number[]> {
  const ids = await fetchJson<number[]>(`${HN_API}/topstories.json`);
  return ids.slice(0, count);
}

export const getItem: GetItem = (id) => fetchJson<HnItem | null>(`${HN_API}/item/${id}.json`);

function isLiveComment(item: HnItem | null): item is HnItem {
  return item !== null && !item.dead && !item.deleted && Boolean(item.text);
}

/**
 * Returns the first `count` live comments among `ids`, in the given order.
 * Fetches only as many items as are still needed, so dead or deleted comments
 * cost an extra request each but live ones are never over-fetched.
 */
export async function firstLiveComments(
  ids: readonly number[],
  count: number,
  get: GetItem,
): Promise<HnItem[]> {
  const live: HnItem[] = [];
  let index = 0;
  while (live.length < count && index < ids.length) {
    const batch = ids.slice(index, index + (count - live.length));
    index += batch.length;
    const items = await Promise.all(batch.map(get));
    for (const item of items) {
      if (isLiveComment(item)) live.push(item);
    }
  }
  return live.slice(0, count);
}

function toComment(item: HnItem): Comment {
  return {
    author: item.by ?? "[unknown]",
    text: truncate(htmlToText(item.text ?? ""), COMMENT_CHAR_CAP),
  };
}

/**
 * Samples a story's top threads using HN's rank order, which is the order of `kids`:
 * the first live top-level comments, each with its first live direct replies.
 */
export async function selectThreads(story: HnItem, get: GetItem = getItem): Promise<Thread[]> {
  const topLevel = await firstLiveComments(story.kids ?? [], TOP_LEVEL_COMMENTS, get);
  return Promise.all(
    topLevel.map(async (comment) => {
      const replies = await firstLiveComments(comment.kids ?? [], REPLIES_PER_COMMENT, get);
      return { ...toComment(comment), replies: replies.map(toComment) };
    }),
  );
}

export function countComments(threads: readonly Thread[]): number {
  return threads.reduce((sum, thread) => sum + 1 + thread.replies.length, 0);
}
