# feature.agent

Describe a feature, get it running on any website. An AI widget for web
extensions that writes a small script and styles for the page you are on, shows
them for review, and runs them inside the page (no iframes) with the login you
already have. Each feature gets a hosted backend on c0mpute.

Free for 30 days. No credit card, no email. Then 3 builds a day free, or Pro
paid with crypto through CoinPay.

- Site: https://feature.agent.pit.world (Moshpit name `feature.agent`)
- Docs: https://feature.agent.pit.world/docs

## What is in here

| Path | What |
| --- | --- |
| `src/` | The server (Node 24, Hono, `node:sqlite`): accounts and the daily allowance, the builder, code checks, versions, sharing, the hosted store, API, MCP, pages |
| `packages/widget/` | `@profullstack/feature-agent`: the drop-in widget. `content.js` is the panel, `background.js` the service-worker half, `runtime.js` the `fa` object features run with |
| `extension/` | A reference extension that is nothing but the widget |
| `cli/` | `feature-agent`: CLI, terminal dashboard (hqtui) and a stdio MCP bridge |
| `scripts/build-extension.mjs` | Packages the extension (Chromium and Firefox zips), no dependencies |

## Put the widget in your own extension

```js
// service worker
import { installFeatureAgent } from '@profullstack/feature-agent';
installFeatureAgent();
```

Add `content.js` to `content_scripts` and the `userScripts`, `storage`,
`activeTab`, `scripting` and `alarms` permissions. See the docs page for the
manifest.

## How a feature runs

The browser's `userScripts` API is the supported way for a Manifest V3
extension to run code that was not shipped inside it. The person flips "Allow
User Scripts" once for the extension; features they keep are registered for the
one site they were built for. A feature's code talks to the extension over the
user-script message channel, so a page can never pose as a feature and the
account key never enters a page.

What leaves the page when someone asks for a feature: their request and an
outline of the page's structure (tags, ids, classes, labels of buttons, links
and headings). Typed values and body text are not read.

Generated code is parsed and screened before anyone sees it (`src/lint.js`):
no `eval`, no injected scripts, no extension APIs, and every other host it names
must be declared and is shown in the review step. That is a review aid, not a
sandbox.

## AI

c0mpute first through `@profullstack/ai-providers`, with OpenAI and Anthropic as
the fallback when c0mpute cannot answer in time. Every model call is a job the
client polls.

## Run it

```sh
pnpm install && npm ci --prefix cli
pnpm test                      # server + CLI
node scripts/build-extension.mjs --api http://127.0.0.1:18787
node test/e2e/browser.mjs      # the whole loop in real Chrome, model stubbed
SITE_URL=http://127.0.0.1:8080/ pnpm start
```

Environment: `C0MPUTE_API_KEY`, `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`
(fallback), `COINPAY_API_KEY`, `COINPAY_WEBHOOK_SECRET`,
`COINPAY_OAUTH_CLIENT_ID`, `COINPAY_OAUTH_CLIENT_SECRET`, `SITE_URL`, `DB_PATH`.
Limits: `TRIAL_DAYS`, `TRIAL_BUILDS_PER_DAY`, `FREE_BUILDS_PER_DAY`,
`PRO_BUILDS_PER_DAY`.

## Deploy

`sh deploy/deploy.sh` from vienna deploys to c0mpute Apps (see the script).

MIT
