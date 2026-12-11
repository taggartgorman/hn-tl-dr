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

## Hosted version

`.github/workflows/publish.yml` builds the page in GitHub Actions and deploys it to Cloudflare Pages at `hn-tl-dr.pages.dev`. It runs only when started, by hand from the repository's Actions tab or through GitHub's API. It has no schedule of its own, because GitHub's scheduler proved unreliable for this repository.

One-time setup:

1. Create the Pages project. Set the account explicitly, because Wrangler otherwise picks one of the accounts your login can reach:

   ```bash
   CLOUDFLARE_ACCOUNT_ID=<account id> pnpm exec wrangler pages project create hn-tl-dr --production-branch=main
   ```
2. Add these repository secrets under Settings > Secrets and variables > Actions:

| Secret | Value |
|---|---|
| `OPENROUTER_API_KEY` | An OpenRouter key made for CI, with a credit limit |
| `CLOUDFLARE_API_TOKEN` | A Cloudflare API token with the Pages edit permission |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account that owns the Pages project |

`OPENROUTER_MODEL` and `STORY_COUNT` can be set as repository variables to override the defaults.

The workflow only runs from `main`. A run fails, and does not deploy, when every model call in it failed, which is what a spent credit limit or a retired model looks like.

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
