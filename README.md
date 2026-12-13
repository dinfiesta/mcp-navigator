# mcp-navigator

> ## ⚠️ Disclaimer
>
> **This project is a test and learning document.** It is an experiment to learn how MCP servers and browser
> automation work, not a product, and it is provided **"as is", without warranty of any kind**.
>
> **The author takes no responsibility** for how it is used or for any consequence of using it, including (but not
> limited to) account restrictions or bans, violations of third-party terms of service, purchases, financial loss,
> data loss, or the accuracy of anything it retrieves. Automating websites such as Amazon may be against their terms
> of service: **checking and complying with those terms is entirely your responsibility.** Use it at your own risk,
> on your own machine, and only for legitimate testing and learning.
>
> _Aviso (ES): este proyecto es un documento de pruebas y aprendizaje. No ofrece garantía alguna y el autor no asume
> ninguna responsabilidad sobre su uso ni sus consecuencias. Úsalo bajo tu propio riesgo._

MCP server that drives a **real Chromium/Chrome session** (via Playwright) with a **persistent profile**, so an MCP
client can browse **a site you configure** the way a person would: search, open products, read pages. No site is
hard-coded: set `NAVEGATOR_HOME` (until you do, tools fail with a clear "No site configured" message). The bundled
adapter in `src/sites/` targets an Amazon-style storefront; adapt it to your own test site.

## Requirements

- Node.js ≥ 18
- Google Chrome or Chromium installed (auto-detected on macOS, Linux and Windows). Otherwise run
  `npx playwright install chromium`, or point `NAVEGATOR_CHROME` at a browser executable.

## Install

```bash
git clone https://github.com/dinfiesta/mcp-navigator.git && cd mcp-navigator
npm install
```

## Client registration

Replace `/absolute/path/to/mcp-navigator` with the real path.

**Claude Code**

```bash
claude mcp add navegator -- node /absolute/path/to/mcp-navigator/index.js
```

**Claude Desktop** (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "navegator": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-navigator/index.js"],
      "env": { "NAVEGATOR_HOME": "https://PLACEHOLDER-SITE.example" }
    }
  }
}
```

Other MCP clients (Cursor, Windsurf, …) use the same `mcpServers` shape.

## Configuration (env vars)

| Variable                    | Default                    | Purpose                                                                            |
| --------------------------- | -------------------------- | ---------------------------------------------------------------------------------- |
| `NAVEGATOR_HOME`            | _(none, required)_         | Site to browse and search, e.g. `https://PLACEHOLDER-SITE.example`                 |
| `NAVEGATOR_HEADLESS`        | `false`                    | Run the browser without a visible window                                           |
| `NAVEGATOR_PROFILE`         | `~/.mcp-navigator/profile` | Persistent profile dir. Use a different one per running instance (Chrome locks it) |
| `NAVEGATOR_CHROME`          | auto-detected              | Path to a Chrome/Chromium executable                                               |
| `NAVEGATOR_ALLOWED_DOMAINS` | _(any http/https)_         | Comma-separated allowlist, e.g. `example.com,example.org` (subdomains included)    |

Only `http`/`https` URLs are ever opened; `file:`, `chrome:`, `javascript:` and similar are blocked.

## Tools

| Tool                           | Description                                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `navigate`                     | Go to a URL; returns title, URL and a short text preview (warns on captcha/bot pages)                                                                                                                        |
| `search`                       | Search the site; returns `asin`, title, price, rating, reviews, canonical link, image, sponsored. Options: `sort` (relevance, price_asc, price_desc, rating, newest), `min_price`, `max_price`, `min_rating` |
| `deals`                        | Items from the deals page with price, list price, discount %, rating and badges, sorted by discount (`min_discount` filter)                                                                                  |
| `compare`                      | 2-6 products (ASINs/URLs) side by side, plus cheapest / best rated / biggest discount                                                                                                                        |
| `reviews`                      | Reviews visible on a product page, most critical first. The full reviews page needs a login, which is never automated                                                                                        |
| `price_history`                | What the product page shows about price: current, list price, savings, "lowest price in 30 days" badge. No external price tracker is queried                                                                 |
| `product`                      | Product page by ASIN or URL: title, brand, price, rating, availability, bullets                                                                                                                              |
| `extract_search_results`       | Same structured results from the results page currently open                                                                                                                                                 |
| `get_text`                     | Visible text of the page or a CSS selector                                                                                                                                                                   |
| `snapshot`                     | Compact accessibility-tree snapshot (smaller than HTML)                                                                                                                                                      |
| `get_html`                     | Outer HTML of the page or a selector (truncated)                                                                                                                                                             |
| `click` / `type` / `press_key` | Interact by CSS selector or keyboard                                                                                                                                                                         |
| `scroll` / `back`              | Scroll by pixels or to top/bottom; history back                                                                                                                                                              |
| `screenshot`                   | Screenshot of the viewport, full page or a selector                                                                                                                                                          |
| `tabs`                         | List, open, switch or close tabs                                                                                                                                                                             |
| `wait`                         | Wait up to 30 s (does not launch the browser)                                                                                                                                                                |
| `status`                       | Open tabs with URL and title                                                                                                                                                                                 |
| `close`                        | Close the browser session                                                                                                                                                                                    |

Failures are returned as proper MCP errors (`isError`). If Amazon shows a captcha, the tool says so; solve it
manually in the visible browser window and retry. If the window is closed, the next call relaunches the browser.

## Development

```bash
npm test          # offline tests (saved HTML fixture, no network)
npm run test:live # opens the real site; for learning only
npm run lint
npm run format
```

## Project layout

```
index.js            MCP server (tools + stdio transport)
src/session.js      Browser session: lifecycle, tabs, navigation, extraction
src/policy.js       URL scheme/domain policy
src/sites/amazon.js Amazon adapter: URLs, selectors, extractors (swap for another site)
test/               Offline unit tests + HTML fixture
scripts/smoke.js    Live end-to-end check
```

## Security notes

- The browser runs with a persistent profile on your machine: whoever can run the MCP client controls that browser
  and any accounts logged in to it. Prefer a dedicated profile and never log in to accounts you can't afford to lose.
- Page text, HTML and screenshots are returned as-is; scrub anything sensitive before sharing.
- Web content is untrusted input for the model that reads it (prompt injection). Consider `NAVEGATOR_ALLOWED_DOMAINS`.

## License

MIT, with the additional no-responsibility disclaimer in [LICENSE](LICENSE).
