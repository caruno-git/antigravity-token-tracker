---
name: token-usage
description: >-
  Track and inspect Antigravity token usage per day, week, month, and all time,
  broken down by input, cache read, and output tokens, models, and conversations.
  Use when the user asks about token consumption, usage limits, or wants to open
  the Token Tracker dashboard.
---

# Token Tracker

Use the `token-tracker_usage` MCP server tools to inspect token usage:

- Call `open_token_tracker` when the user wants to view the interactive dashboard,
  charts, or configure daily/weekly/monthly token budgets. It opens in the side
  pane (and is also pinned in the left sidebar as **Token Tracker**).
- Call `get_token_usage` when the user only wants a quick text summary in chat
  for `day`, `week`, `month`, or `all`.
