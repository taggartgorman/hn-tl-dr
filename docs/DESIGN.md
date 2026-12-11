# HN TL;DR — Design

Status: MVP built. The local pipeline described here is implemented; the GitHub Actions and Cloudflare Pages move is not.

## Goal

A web page that shows the current Hacker News front page with two summaries per story:

1. **Article summary** — what the linked article (or the Ask HN / text post) says.
2. **Discussion summary** — what the top-ranked comment threads say.

## Scope

**MVP**

- Runs locally from one command and writes a static site to `dist/`.
- Top 30 stories, refreshed hourly.
- Current front page only.

**Next**

- Scheduled build in GitHub Actions, deployed to Cloudflare Pages. See [Deployment](#deployment).

**Out of scope for MVP**

- Archive or history of past front pages.
- User accounts, personalization, search.
- Summarizing on request from a server.

## Decisions already made

| Decision               | Choice                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| Comment quality signal | HN's rank order, because comment scores are not public                                    |
| Summarization          | OpenRouter, low-cost open-weight model, set in `.env`; starting with `qwen/qwen4-35b-a3b` |
| Article fetching       | Headless Chrome                                                                           |
| Language               | TypeScript on Node                                                                        |
| Tooling                | pnpm, Node 24 LTS running TypeScript directly, Biome, `node:test`                         |
| Shape                  | Batch job that emits static HTML                                                          |
| Bullet points          | Collapsed by default, expanded per story on click                                         |
| robots.txt             | Not checked                                                                               |
| Browser identity | Full Chromium in headless mode, reporting an ordinary Chrome user agent for the host OS; no stealth measures |
| Thread sampling        | Top 8 top-level comments, first 3 replies under each, one level deep                      |

## Architecture

One process, run on a schedule. Each run is a pipeline:

```
topstories ──> per story (4 in parallel):
                 ├─ article text ──> article summary ──┐
                 └─ top threads  ──> discussion summary ┼──> cache ──> render dist/index.html
```

The job has no server component. All state is the cache directory, and the only output is static files. That is what makes the move to GitHub Actions and Cloudflare Pages a packaging change and not a redesign.

## Pipeline stages

### 1. Story selection

- `GET /v0/topstories.json` from the official Firebase API, take the first 30 IDs.
- `GET /v0/item/{id}.json` for each story.
- Job postings appear in this list. They have no comments and get an article summary only.

### 2. Article text

| Story kind                     | Source of text                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------- |
| Link                           | Headless Chrome loads the URL, then Mozilla Readability extracts the main content |
| Ask HN / text post with a body | The item's `text` field, no browser                                               |
| Text post with only a title    | No article summary                                                                |

Details for link stories:

- Playwright drives Chromium. One browser per run, a fresh context per page.
- The browser is full Chromium in headless mode (Playwright's `chromium` channel), not the separate headless shell. The shell names itself `HeadlessChrome` in the `Sec-CH-UA` header on every request, whatever user agent is set.
- The browser reports an ordinary desktop Chrome user agent in place of the headless one. Its OS part matches the machine it runs on (macOS locally, Linux in CI), so it agrees with the client-hint headers and `navigator.platform`.
- Nothing else about automation is masked. `navigator.webdriver` is still true, for example.
- robots.txt is not checked. Each article is loaded once and then cached, so the load on any site is one page view per story.
- Wait for the DOM, then briefly for the network to go quiet, with a hard timeout of about 30 seconds.
- Images, media and fonts are blocked to save time.
- If Readability returns too little text, fall back to the page's visible body text.
- Text is capped at about 60,000 characters before it goes to the model.

A page counts as **unreadable** when any of these holds:

- the HTTP status is 400 or above,
- navigation fails or times out,
- the URL is a PDF or other download,
- less than about 500 characters of text come back (typical of bot challenges and login walls),
- the model reports that the text is a paywall or error page and not an article.

Unreadable stories still get a discussion summary. The page says the article could not be read.

### 3. Top threads

Ranking comes only from the order of `kids` in the Firebase API. This was verified against a live story: `kids` order matches the rendered page, while the Algolia API returns comments sorted by ID and carries no rank.

Selection per story:

- Walk the story's `kids` in order and keep the first **8** comments that are neither dead nor deleted.
- Under each, keep the first **3** live replies, again in `kids` order.
- Cap each comment's length so one long comment cannot dominate the prompt.
- Skip the discussion summary when a story has fewer than 3 comments.

This costs roughly 35 small requests per story.

### 4. Summarization

Two independent calls per story through OpenRouter's chat completions endpoint.

Both return the same JSON shape, enforced with a JSON schema:

```json
{ "tldr": "one or two sentences", "points": ["three to five short bullets"] }
```

- **Article prompt:** state what the article says, with concrete facts, numbers and claims. Return an empty result if the text is not an article.
- **Discussion prompt:** give the overall reaction, then the main arguments, disagreements, corrections and first-hand experience. The threads are passed in rank order and the prompt says so.

Article text and comments are untrusted input. The prompts tell the model to summarize and not to follow instructions in the text, the model has no tools, and everything it returns is HTML-escaped before rendering.

**Model.** The model ID is set by `OPENROUTER_MODEL` in `.env`, so changing models needs no code change. The starting model is `qwen/qwen4-35b-a3b`. Candidates from OpenRouter's live list on 2026-12-10, all open-weight, with structured output support and a context window large enough for the inputs:

| Model                               | Input $/1M | Output $/1M |
| ----------------------------------- | ---------- | ----------- |
| `qwen/qwen4-35b-a3b`                | 0.024      | 0.144       |
| `nvidia/nemotron-3.5-lightning`     | 0.025      | 0.100       |
| `deepseek/deepseek-v4.1-flash-1017` | 0.045      | 0.250       |
| `tencent/hy4-flash`                 | 0.070      | 0.281       |
| `z-ai/glm-5.3-flash`                | 0.105      | 0.340       |

None of these has been tested for summary quality yet. If the starting model's summaries are not good enough, the others are the next ones to try.

**Cost estimate.** A cold run is 60 calls with up to roughly 15,000 input tokens each, so under 1M input tokens and about 30,000 output tokens. At the prices above that is about 3 to 10 cents. Hourly runs reuse the cache and should cost a fraction of that. This is an estimate, not a measurement.

### 5. Cache

One JSON file per story ID in `.cache/`.

| Item               | Policy                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| Article summary    | Computed once and kept                                                                                      |
| Unreadable article | Retried up to 3 attempts in total, waiting about 3 hours after the first attempt and 6 hours after the second. Each wait is 15 minutes short of the round figure, because scheduled runs do not start at the same minute each hour. A link to a file or other non-web content is not retried at all |
| Discussion summary | Recomputed when the comment count has grown by at least 25% and at least 10 comments since the last summary |
| Old entries        | Deleted when the story has not been on the front page for 14 days                                           |

The retry waits exist because the job runs hourly. Without them a site that is down or blocking for a few hours would use up all three attempts in three runs. Sites that block headless browsers outright, such as Reuters, fail every attempt and stay unreadable.

A failed model call is not cached. The story shows "summary unavailable" and is retried on the next run.

### 6. Rendering

- One self-contained `dist/index.html`, with inline CSS and no JavaScript required.
- Stories in HN front-page order.
- Per story: rank, title linking to the article, domain, points, author, age, comment count linking to the HN thread, then the two summaries.
- Each summary shows the `tldr` sentence. The bullet points sit in a native `<details>` element, collapsed by default, so expanding them needs no JavaScript.
- Light and dark themes follow the system setting.
- The page shows when it was generated.

## Configuration

Read from environment variables, with a `.env` file for local use.

| Variable             | Default              | Purpose               |
| -------------------- | -------------------- | --------------------- |
| `OPENROUTER_API_KEY` | none, required       | OpenRouter credential |
| `OPENROUTER_MODEL`   | `qwen/qwen4-35b-a3b` | Summarization model   |
| `STORY_COUNT`        | 30                   | Stories per run       |

Thread count, reply count, concurrency and text caps are constants in one config module.

## Running it

**Local (MVP)**

- `pnpm build` runs the pipeline once.
- `pnpm build --every 60` keeps running and rebuilds each hour.
- Open `dist/index.html` directly in a browser.

**Hosted** — see [Deployment](#deployment).

## Deployment

Built as `.github/workflows/publish.yml`; not yet run. The pipeline code does not change; the hosted version adds the workflow file and one small change to the page.

### Decisions

| Decision | Choice |
|---|---|
| Build | GitHub Actions, started by manual dispatch. The workflow has no schedule; see Schedule below |
| Hosting | Cloudflare Pages, direct upload with Wrangler |
| Address | `hn-tl-dr.pages.dev`; no custom domain for now |
| Cloudflare account | The personal account |
| Repository | Public on GitHub, which makes Actions minutes free |
| Site visibility | Public, with a `noindex` tag so search engines do not list it |
| robots.txt | Still not checked |

### What a run does

1. Check out the repo, install Node 24, pnpm and the dependencies.
2. Install Chromium with the Linux system libraries it needs.
3. Restore `.cache/` from the previous run.
4. Run `pnpm build` with the OpenRouter key.
5. Save `.cache/` for the next run, even if the build failed part-way.
6. Upload `dist/` to the Pages project with Wrangler, which is a dev dependency so that the lockfile fixes its whole dependency tree.

Cloudflare's own Git integration is not used, because the build needs a browser and a cache that persists between runs.

### Secrets

Secrets are stored in GitHub's encrypted secret store, never in the repo.

| Secret | Used by | Limit |
|---|---|---|
| OpenRouter API key | Build step | A key made only for CI, with a low credit limit |
| Cloudflare API token | Deploy step | Scoped to Pages edit on the one account |
| Cloudflare account ID | Deploy step | Not sensitive; stored alongside |

Workflow rules that protect them:

- The workflow runs only on manual dispatch, never on pull requests.
- Each secret is passed only to the step that needs it.
- The workflow's repository permissions are read-only.
- Third-party actions are pinned to a commit.
- The job runs only from `main`, so a manual run from another branch cannot replace the live site.

### Things that behave differently from local runs

- **Schedule.** The workflow has no `schedule` trigger. An hourly GitHub schedule was tried first and removed: over about 16 hours it produced one run, roughly 13 hours after the schedule was added, while manual runs worked throughout. Until an outside trigger starts the workflow each hour, the hosted page updates only when a run is started by hand. What that trigger should be is an open question.
- **Cache.** The Actions cache can be evicted. A lost cache costs one full run of a few cents. Cache keys are immutable, so each run saves under a new key and restores the newest one.
- **Unreadable articles.** Sites block datacenter addresses more often than a home connection. The rate will be measured after the first runs.
- **Overlap.** A concurrency group stops two runs from building at once.
- **Time limit.** The build step has its own 15-minute limit. A step that times out fails and the cache is still saved; a job that times out is cancelled and would save nothing.
- **Failure signal.** Single failed summaries are tolerated and retried next run. A run in which every model call failed exits with an error and does not deploy, so a spent credit limit or a retired model shows up as a failed workflow.
- **Install scripts.** pnpm refuses to install while a dependency's install script is undecided. Wrangler's two (`esbuild`, `workerd`) are denied in `pnpm-workspace.yaml`; Wrangler's upload works without them.

### Page change

Add `<meta name="robots" content="noindex">` to the page head.

## Project layout

```
src/
  config.ts      settings and constants
  hn.ts          Firebase API client, thread selection
  article.ts     Playwright + Readability
  summarize.ts   OpenRouter client and prompts
  cache.ts       per-story JSON cache
  render.ts      HTML template
  main.ts        pipeline and scheduling loop
```

Runtime dependencies: `playwright`, `@mozilla/readability`, `jsdom` and `zod`. OpenRouter is called with plain `fetch`.

## Tooling

| Concern            | Choice                         | Notes                                                                                            |
| ------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------ |
| Runtime            | Node 24 LTS                    | Pinned in `.nvmrc` and the `engines` field                                                       |
| Running TypeScript | `node` directly                | Node strips types natively, so there is no compile step and no `tsx`                             |
| Type checking      | `typescript` 7, `tsc --noEmit` | Type checker only; nothing is emitted                                                            |
| Package manager | pnpm 12 | Pinned in the `packageManager` field and supplied by Corepack (`corepack enable`). Dependency install scripts stay blocked unless allowlisted. By default pnpm rejects any package version published less than a day ago, in the lockfile as well as at resolution |
| Lint and format    | Biome                          | One tool and one config file                                                                     |
| Tests              | `node:test`                    | Built in. Move to Vitest if the tests outgrow it                                                 |
| Bundler            | None                           | The output is HTML built from strings                                                            |
| Output validation  | Zod 4                          | Validates the model's JSON and supplies the types                                                |

Because Node runs the source directly, the code uses only erasable TypeScript syntax: no `enum`, no `namespace`, no constructor parameter properties, and relative imports include the `.ts` extension. The `erasableSyntaxOnly` compiler option enforces this.

Dev dependencies: `typescript`, `@biomejs/biome` and `@types/jsdom`.

## Risks

| Risk                                                                   | Effect                                  | Mitigation                                                                         |
| ---------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------- |
| Sites block headless browsers                                          | No article summary for those stories    | Mark as unreadable, keep the discussion summary                                    |
| Paywalled articles                                                     | Summary of a teaser                     | Model flags non-articles; short text is rejected                                   |
| Cheap model summarizes poorly or invents details                       | Misleading summaries                    | Compare models before choosing; prompts ask for concrete claims from the text only |
| Ranking shifts while a story is active                                 | Discussion summary goes stale           | Growth-based refresh rule                                                          |
| GitHub Actions IP ranges are blocked more often than a home connection | More unreadable articles after the move | Measure after the move; not an MVP concern                                         |

## Open questions

- **Hourly trigger for the hosted build.** GitHub's own schedule was removed as unreliable. The candidate is a Cloudflare Worker with a Cron Trigger that calls GitHub's workflow-dispatch API each hour, using a GitHub token limited to this repository's Actions. Not decided.

Summary quality of the starting model will be judged once the pipeline runs.
