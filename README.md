# mcp-navegator

MCP server that drives a **real Chromium/Chrome session** (via Playwright) so MCP clients can browse sites like **amazon.es** through a real browser with a persistent profile — instead of a flagged headless client.

## Why

Sites like Amazon aggressively fingerprint and block "bot" browsers (headless Chromium, datacenter IPs, missing cookies). This server launches a **real Chrome** with a **persistent user-data-dir**, so cookies, localStorage and accumulated trust survive across navigations.

## Requirements

- Node.js ≥ 18
- Google Chrome (or Chromium) installed — the server auto-detects it. Otherwise run `npx playwright install chromium`.

## Install

```bash
git clone <this repo> && cd mcp-navegator
npm install
```

## Client registration

Add the server to your MCP client config. Replace `/absolute/path/to/mcp-navegator` with the real path to this folder.

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "navegator": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-navegator/index.js"],
      "env": {
        "NAVEGATOR_HOME": "https://www.amazon.es"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add navegator -- node /absolute/path/to/mcp-navegator/index.js
```

### Cursor / Windsurf / other MCP clients

Same JSON shape as Claude Desktop — add the `mcpServers` entry above to your client's MCP config file.

## Configuration (env vars)

| Variable | Default | Purpose |
|---|---|---|
| `NAVEGATOR_HOME` | `https://www.amazon.es` | Default site and search host |
| `NAVEGATOR_HEADLESS` | `false` | Run browser without a visible window |
| `NAVEGATOR_PROFILE` | `~/.mcp-navegator/profile` | Persistent browser profile dir (cookies, session) |

## Tools

| Tool | Description |
|---|---|
| `navigate` | Go to a URL (defaults to `NAVEGATOR_HOME`); returns title + visible text |
| `search` | Search the site; returns structured results (title, price, rating, link, image, sponsored) |
| `get_text` | Visible text of the page (or a CSS selector) |
| `get_html` | Outer HTML of the page (or a selector) |
| `click` | Click an element by CSS selector |
| `type` | Type into an input by CSS selector (optionally press Enter) |
| `screenshot` | Capture a screenshot (page or selector) as an image |
| `extract_search_results` | Structured results from the current results page |
| `wait` | Wait N milliseconds |
| `status` | Current page URL/title + open pages |
| `close` | Close the controlled browser session |

## Test

```bash
npm test
```

Launches the browser, opens amazon.es, runs a search for "portátil" and prints the structured results.

## Project layout

```
index.js          MCP server (tools + stdio transport)
src/session.js   Browser session: persistent Chrome profile, navigation, extraction
test/smoke.js   End-to-end check: open amazon.es, search, print results
```

## Security notes

- The browser runs with a persistent profile on this machine — whoever can run the MCP client controls that browser.
- Screenshots and page text are returned as-is; scrub anything sensitive before sharing.
