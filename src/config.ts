import { existsSync } from "node:fs";
import path from "node:path";

/** Project root: the directory above src/. */
export const ROOT = path.resolve(import.meta.dirname, "..");

const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) {
  // Values already in the environment win over the file.
  process.loadEnvFile(envFile);
}

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export interface Settings {
  openRouterApiKey: string;
  openRouterModel: string;
  storyCount: number;
}

/** Reads settings from the environment. Throws if a required value is missing. */
export function loadSettings(): Settings {
  const openRouterApiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!openRouterApiKey) {
    throw new Error("OPENROUTER_API_KEY is not set. Put it in .env or the environment.");
  }
  return {
    openRouterApiKey,
    openRouterModel: process.env.OPENROUTER_MODEL?.trim() || "qwen/qwen4-35b-a3b",
    storyCount: intFromEnv("STORY_COUNT", 30),
  };
}

// Paths
export const CACHE_DIR = path.join(ROOT, ".cache");
export const DIST_DIR = path.join(ROOT, "dist");

// Hacker News
export const HN_API = "https://hacker-news.firebaseio.com/v0";
export const HN_ITEM_URL = "https://news.ycombinator.com/item?id=";

// Pipeline
export const STORY_CONCURRENCY = 4;
export const HN_REQUEST_CONCURRENCY = 8;

// Thread sampling
export const TOP_LEVEL_COMMENTS = 8;
export const REPLIES_PER_COMMENT = 3;
export const MIN_COMMENTS_FOR_DISCUSSION = 3;
export const COMMENT_CHAR_CAP = 1_500;

// Article fetching
export const NAVIGATION_TIMEOUT_MS = 25_000;
export const NETWORK_IDLE_WAIT_MS = 5_000;
export const ARTICLE_CHAR_CAP = 60_000;
export const MIN_ARTICLE_CHARS = 500;

// Summarization
export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const MODEL_TIMEOUT_MS = 120_000;
export const MODEL_MAX_ATTEMPTS = 3;
export const MAX_SUMMARY_POINTS = 5;

// Cache policy
export const MAX_ARTICLE_ATTEMPTS = 3;
/** An unreadable article is retried no sooner than this many hours times the attempts made. */
export const ARTICLE_RETRY_BASE_HOURS = 3;
/** Taken off each wait, so a scheduled run that starts a few minutes early still retries. */
export const ARTICLE_RETRY_SLACK_MINUTES = 15;
export const DISCUSSION_REFRESH_RATIO = 0.25;
export const DISCUSSION_REFRESH_MIN_NEW = 10;
export const CACHE_TTL_DAYS = 14;
