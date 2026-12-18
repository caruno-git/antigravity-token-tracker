# Token Tracker for Antigravity

A local Antigravity plugin and MCP App that reads your local transcript logs and tracks token usage per day, week, month, and all time.

## Features

- **Period summaries:** Day, week, month, and all-time totals broken down into `input`, `cache_read`, and `output` tokens, step counts, and cache hit rate.
- **Interactive chart:** Hourly breakdown for today and daily breakdown for week/month views.
- **Model and chat breakdowns:** Shows which models and conversations consumed the most tokens in the selected period.
- **Built-in settings:** Configure daily, weekly, and monthly token budgets with progress bars, switch between calendar and rolling periods, toggle whether `cache_read` is included in totals, and enable/disable log sources (`Antigravity`, `Antigravity IDE`, `Antigravity CLI`).
- **Local-only:** Parses `~/.gemini/<source>/brain/*/.system_generated/logs/transcript.jsonl` directly on your machine with `mtime`/`size` caching.

## Installation

1. Clone this repository into your Antigravity plugins directory:

```bash
git clone https://github.com/caruno-git/antigravity-token-tracker.git ~/.gemini/config/plugins/token-tracker
```

On Windows (PowerShell):

```powershell
git clone https://github.com/caruno-git/antigravity-token-tracker.git "$env:USERPROFILE\.gemini\config\plugins\token-tracker"
```

2. Install runtime dependencies:

```bash
cd ~/.gemini/config/plugins/token-tracker
npm install --omit=dev
```

3. Antigravity loads the plugin automatically. Open **Token Tracker** from the left sidebar (`global`), from the side pane `+` menu (`aux_pane`), or ask in chat for token usage.

## Building the UI (optional)

`ui/dist/app.html` is prebuilt in the repository. To rebuild after editing `ui/src/app.js` or `ui/src/template.html`:

```bash
npm install
node ui/build.mjs
```

## Tools exposed by `token-tracker_usage`

- `open_token_tracker`: Opens the interactive Token Tracker dashboard.
- `get_token_usage`: Returns a text summary for `day`, `week`, `month`, or `all` without opening the UI.
