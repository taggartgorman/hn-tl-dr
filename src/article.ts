import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";
import { type Browser, chromium } from "playwright";
import {
  ARTICLE_CHAR_CAP,
  MIN_ARTICLE_CHARS,
  NAVIGATION_TIMEOUT_MS,
  NETWORK_IDLE_WAIT_MS,
} from "./config.ts";
import { decodeEntities, errorMessage, normalizeWhitespace, truncate } from "./util.ts";

/** `permanent` marks a failure that another attempt cannot change, such as a link to a file. */
export type ArticleResult =
  | { ok: true; text: string }
  | { ok: false; reason: string; permanent?: boolean };

const FILE_DOWNLOAD: ArticleResult = {
  ok: false,
  reason: "link is a file download",
  permanent: true,
};

const BLOCKED_RESOURCES = new Set(["image", "media", "font"]);

const DOWNLOAD_EXTENSION =
  /\.(pdf|zip|gz|tgz|tar|bz2|xz|7z|rar|exe|dmg|pkg|deb|rpm|apk|iso|epub|mobi|docx?|xlsx?|pptx?|csv|mp3|mp4|m4a|mov|avi|mkv|webm|wav|flac|png|jpe?g|gif|webp|svg)$/i;

const READABLE_CONTENT_TYPE = /^(text\/html|application\/xhtml\+xml|text\/plain)\b/i;

/** True when the URL's path names a file that the browser would download rather than render. */
export function looksLikeDownload(url: string): boolean {
  try {
    return DOWNLOAD_EXTENSION.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** Converts Readability's article HTML to plain text, keeping block boundaries as line breaks. */
export function articleHtmlToText(html: string): string {
  const text = html
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(
      /<\/?(p|div|section|article|h[1-6]|ul|ol|li|blockquote|pre|table|tr|figure|figcaption|header|footer)\b[^>]*>/gi,
      "\n",
    )
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]*>/g, "");
  return normalizeWhitespace(decodeEntities(text));
}

/** Extracts the main content of a page with Readability. Returns "" when it finds nothing. */
export function extractReadable(html: string, url: string): string {
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  try {
    const parsed = new Readability(dom.window.document).parse();
    return parsed?.content ? articleHtmlToText(parsed.content) : "";
  } finally {
    dom.window.close();
  }
}

const UA_PLATFORM: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "Macintosh; Intel Mac OS X 10_15_7",
  win32: "Windows NT 10.0; Win64; x64",
};

/**
 * Builds an ordinary desktop Chrome user agent for the given browser version. The OS part
 * matches the machine the browser runs on, so it agrees with what the browser reports
 * elsewhere (client-hint headers, navigator.platform).
 */
export function desktopUserAgent(
  browserVersion: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const major = browserVersion.split(".")[0] ?? "140";
  const os = UA_PLATFORM[platform] ?? "X11; Linux x86_64";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * Loads articles in headless Chromium. One browser per run, launched on first use,
 * with a fresh context for each page.
 */
export class ArticleFetcher {
  private browser: Promise<Browser> | undefined;

  private getBrowser(): Promise<Browser> {
    // The "chromium" channel is the full browser in headless mode. The default headless shell
    // names itself "HeadlessChrome" in the Sec-CH-UA header whatever user agent is set.
    this.browser ??= chromium.launch({ headless: true, channel: "chromium" });
    return this.browser;
  }

  async close(): Promise<void> {
    if (!this.browser) return;
    const browser = await this.browser.catch(() => undefined);
    this.browser = undefined;
    await browser?.close();
  }

  async fetch(url: string): Promise<ArticleResult> {
    if (looksLikeDownload(url)) return FILE_DOWNLOAD;

    const browser = await this.getBrowser();
    const context = await browser.newContext({
      userAgent: desktopUserAgent(browser.version()),
      viewport: { width: 1280, height: 900 },
      locale: "en-US",
      acceptDownloads: false,
    });
    try {
      await context.route("**/*", (route) =>
        BLOCKED_RESOURCES.has(route.request().resourceType()) ? route.abort() : route.continue(),
      );
      const page = await context.newPage();

      let response: Awaited<ReturnType<typeof page.goto>>;
      try {
        response = await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: NAVIGATION_TIMEOUT_MS,
        });
      } catch (error) {
        const message = errorMessage(error);
        if (/download/i.test(message)) return FILE_DOWNLOAD;
        if (/timeout/i.test(message)) return { ok: false, reason: "page load timed out" };
        return { ok: false, reason: `navigation failed: ${message.split("\n")[0]}` };
      }

      if (!response) return { ok: false, reason: "no response" };
      if (response.status() >= 400) return { ok: false, reason: `HTTP ${response.status()}` };
      const contentType = response.headers()["content-type"] ?? "";
      if (contentType && !READABLE_CONTENT_TYPE.test(contentType)) {
        return {
          ok: false,
          reason: `not a web page (${contentType.split(";")[0]})`,
          permanent: true,
        };
      }

      // Give client-rendered pages a moment to fill in, without waiting on endless trackers.
      await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_WAIT_MS }).catch(() => {});

      const finalUrl = page.url();
      const html = await page.content();
      let text = extractReadable(html, finalUrl);
      if (text.length < MIN_ARTICLE_CHARS) {
        const body = page.locator("body");
        // biome-ignore lint/performance/useDomNodeTextContent: the fallback wants visible, rendered text
        const bodyText = await body.innerText({ timeout: 5_000 }).catch(() => "");
        text = normalizeWhitespace(bodyText);
      }
      if (text.length < MIN_ARTICLE_CHARS) {
        return { ok: false, reason: "too little text (likely a bot check or login wall)" };
      }
      return { ok: true, text: truncate(text, ARTICLE_CHAR_CAP) };
    } catch (error) {
      return { ok: false, reason: `page error: ${errorMessage(error).split("\n")[0]}` };
    } finally {
      await context.close().catch(() => {});
    }
  }
}
