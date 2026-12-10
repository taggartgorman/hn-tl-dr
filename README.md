# HN TL;DR

A static page that summarizes the Hacker News front page: one summary of each linked article and one of its top-ranked comment threads.

See [docs/DESIGN.md](docs/DESIGN.md) for how it works.

## Setup

Requires Node 24 (see `.nvmrc`). pnpm comes from Corepack, which reads the version pinned in `package.json`.

```bash
nvm use
corepack enable        # once per Node version; puts `pnpm` on the PATH
pnpm install
pnpm browser:install   # downloads the Chromium build Playwright uses
```

Create `.env`:

```
OPENROUTER_API_KEY=sk-or-...
OPENROUTER_MODEL=qwen/qwen4-35b-a3b   # optional
STORY_COUNT=30                        # optional
```

## Running

```bash
pnpm build             # run the pipeline once
pnpm build --every 60  # keep running, rebuilding every 60 minutes
```

Then open `dist/index.html` in a browser. Per-story results are cached in `.cache/`, so later runs only fetch and summarize what is new or changed.

## Development

```bash
pnpm check   # typecheck, lint and test
pnpm format  # apply Biome formatting and safe fixes
```

| File | Role |
|---|---|
| `src/config.ts` | Settings from the environment, and constants |
| `src/hn.ts` | Firebase API client and thread selection |
| `src/article.ts` | Playwright and Readability article extraction |
| `src/summarize.ts` | OpenRouter client and prompts |
| `src/cache.ts` | Per-story JSON cache and refresh rules |
| `src/render.ts` | HTML template |
| `src/main.ts` | Pipeline and scheduling loop |
| `src/util.ts` | Small shared helpers |
