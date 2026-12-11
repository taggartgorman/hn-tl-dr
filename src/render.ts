import { HN_ITEM_URL } from "./config.ts";
import type { Summary } from "./summarize.ts";

export type SummaryView = { kind: "summary"; summary: Summary } | { kind: "note"; text: string };

export interface StoryView {
  rank: number;
  id: number;
  title: string;
  url?: string;
  points: number;
  author: string;
  /** Unix seconds. */
  time: number;
  comments: number;
  isJob: boolean;
  article: SummaryView;
  discussion: SummaryView;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** Returns the URL only if it is http(s); anything else (javascript:, data:, junk) is dropped. */
export function safeHttpUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function domainOf(url: string | undefined): string | undefined {
  const safe = safeHttpUrl(url);
  return safe ? new URL(safe).hostname.replace(/^www\./, "") : undefined;
}

export function timeAgo(unixSeconds: number, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() / 1000 - unixSeconds) / 60));
  if (minutes < 1) return "just now";
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, "hour");
  return plural(Math.floor(hours / 24), "day");
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

function formatGenerated(date: Date): string {
  const day = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const time = date.toISOString().slice(11, 16);
  return `${day}, ${time} UTC`;
}

function renderSummary(label: string, view: SummaryView): string {
  if (view.kind === "note") {
    return `<section class="summary"><h3>${label}</h3><p class="note">${escapeHtml(view.text)}</p></section>`;
  }
  const { tldr, points } = view.summary;
  const details =
    points.length > 0
      ? `<details><summary>Key points</summary><ul>${points
          .map((point) => `<li>${escapeHtml(point)}</li>`)
          .join("")}</ul></details>`
      : "";
  return `<section class="summary"><h3>${label}</h3><p>${escapeHtml(tldr)}</p>${details}</section>`;
}

/** A link that opens in a new tab. `html` is already-escaped link text. */
function link(href: string, html: string): string {
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${html}</a>`;
}

function renderStory(story: StoryView, now: Date): string {
  const hnUrl = `${HN_ITEM_URL}${story.id}`;
  const href = safeHttpUrl(story.url) ?? hnUrl;
  const domain = domainOf(story.url);
  const meta = [
    story.isJob ? undefined : `${story.points} point${story.points === 1 ? "" : "s"}`,
    story.isJob ? undefined : `by ${escapeHtml(story.author)}`,
    link(hnUrl, timeAgo(story.time, now)),
    story.isJob
      ? undefined
      : link(hnUrl, `${story.comments} comment${story.comments === 1 ? "" : "s"}`),
  ].filter(Boolean);

  return `<li class="story" id="story-${story.id}">
<span class="rank">${story.rank}.</span>
<div class="content">
<h2>${link(href, escapeHtml(story.title))}${
    domain ? ` <span class="domain">(${escapeHtml(domain)})</span>` : ""
  }</h2>
<p class="meta">${meta.join(" · ")}</p>
<div class="summaries">
${renderSummary("Article", story.article)}
${renderSummary("Discussion", story.discussion)}
</div>
</div>
</li>`;
}

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #f6f6ef;
  --surface: #ffffff;
  --text: #1c1c1a;
  --muted: #6b6b63;
  --line: #e4e4da;
  --accent: #ff6600;
  --link: #1c1c1a;
  --visited: #6b6b63;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161614;
    --surface: #1f1f1c;
    --text: #e9e9e2;
    --muted: #9a9a90;
    --line: #33332e;
    --accent: #ff7a26;
    --link: #e9e9e2;
    --visited: #9a9a90;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
a { color: var(--link); text-decoration-color: var(--line); text-underline-offset: 2px; }
a:hover { text-decoration-color: currentColor; }
header, main, footer { max-width: 48rem; margin: 0 auto; padding: 0 1rem; }
header { padding-top: 1.5rem; padding-bottom: 0.5rem; border-bottom: 3px solid var(--accent); }
header h1 { margin: 0; font-size: 1.5rem; letter-spacing: -0.01em; }
header h1 span { color: var(--accent); }
header p { margin: 0.25rem 0 0; color: var(--muted); font-size: 0.875rem; }
ol { list-style: none; margin: 0; padding: 0; }
.story {
  display: grid;
  grid-template-columns: 2.25rem 1fr;
  gap: 0 0.5rem;
  padding: 1.25rem 0;
  border-bottom: 1px solid var(--line);
}
.rank { color: var(--muted); font-variant-numeric: tabular-nums; text-align: right; padding-top: 0.1rem; }
.content { min-width: 0; }
h2 { margin: 0; font-size: 1.0625rem; line-height: 1.35; font-weight: 600; overflow-wrap: anywhere; }
h2 a { text-decoration: none; }
h2 a:visited { color: var(--visited); }
h2 a:hover { text-decoration: underline; }
.domain { color: var(--muted); font-size: 0.8125rem; font-weight: 400; }
.meta { margin: 0.2rem 0 0; color: var(--muted); font-size: 0.8125rem; }
.meta a { color: inherit; }
.summaries { display: grid; gap: 0.75rem; margin-top: 0.75rem; }
.summary {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 0.625rem 0.875rem;
}
.summary h3 {
  margin: 0 0 0.25rem;
  font-size: 0.6875rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--accent);
}
.summary p { margin: 0; }
.summary .note { color: var(--muted); font-style: italic; }
details { margin-top: 0.375rem; font-size: 0.9375rem; }
summary { cursor: pointer; color: var(--muted); font-size: 0.8125rem; width: fit-content; }
summary:hover { color: var(--text); }
details ul { margin: 0.375rem 0 0; padding-left: 1.25rem; }
details li { margin: 0.2rem 0; }
footer { padding-top: 1rem; padding-bottom: 2rem; color: var(--muted); font-size: 0.8125rem; }
footer a { color: inherit; }
@media (min-width: 52rem) {
  .summaries { grid-template-columns: 1fr 1fr; align-items: start; }
}
`;

export interface PageInfo {
  generatedAt: Date;
  model: string;
}

export function renderPage(stories: readonly StoryView[], info: PageInfo): string {
  const generated = formatGenerated(info.generatedAt);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>HN TL;DR</title>
<style>${STYLE}</style>
</head>
<body>
<header>
<h1>HN <span>TL;DR</span></h1>
<p>The ${link("https://news.ycombinator.com/", "Hacker News")} front page, summarized. Generated <time datetime="${info.generatedAt.toISOString()}">${generated}</time>.</p>
</header>
<main>
<ol>
${stories.map((story) => renderStory(story, info.generatedAt)).join("\n")}
</ol>
</main>
<footer>
<p>Summaries are machine-generated by ${escapeHtml(info.model)} from each article and the top-ranked comment threads, and may contain errors.</p>
</footer>
</body>
</html>
`;
}
