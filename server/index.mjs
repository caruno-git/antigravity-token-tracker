import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { getUsageReport, saveSettings, formatUsageSummaryText } from './usage.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://token-tracker/app.html';
const APP_HTML_PATH = path.join(PLUGIN_ROOT, 'ui', 'dist', 'app.html');

function resolveDataDir() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--data-dir' && args[i + 1]) return args[i + 1];
    if (args[i].startsWith('--data-dir=')) return args[i].slice('--data-dir='.length);
  }
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'token-tracker');
}

const DATA_DIR = resolveDataDir();

const server = new McpServer({
  name: 'token-tracker',
  version: '1.0.0',
});

// UI Resource
server.registerResource(
  'token-tracker-app',
  APP_URI,
  {
    title: 'Token Tracker Dashboard',
    description: 'Interactive token usage dashboard (day, week, month, models, conversations, and limits).',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const html = fs.readFileSync(APP_HTML_PATH, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  }
);

// Primary UI tool (also registered as global sidebar + aux_pane entrypoints)
server.registerTool(
  'open_token_tracker',
  {
    title: 'Token Tracker',
    description: 'Open the interactive Token Tracker dashboard showing token consumption for day, week, month, and all time, plus budget settings.',
    inputSchema: {
      period: z
        .enum(['day', 'week', 'month', 'all'])
        .optional()
        .describe('Initial period tab to display: day, week, month, or all.'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Token Tracker' },
          { type: 'aux_pane', title: 'Token Tracker' },
        ],
      },
    },
  },
  async ({ period } = {}) => {
    const report = getUsageReport(period || 'month', DATA_DIR);
    return {
      content: [{ type: 'text', text: formatUsageSummaryText(report) }],
      structuredContent: report,
    };
  }
);

// Lightweight text summary tool for chat queries
server.registerTool(
  'get_token_usage',
  {
    title: 'Get Token Usage Summary',
    description: 'Return exact Antigravity token usage statistics for day, week, month, and all time without opening the UI pane.',
    inputSchema: {
      period: z
        .enum(['day', 'week', 'month', 'all'])
        .optional()
        .describe('Period for top models and conversations breakdown (default: month).'),
    },
  },
  async ({ period } = {}) => {
    const report = getUsageReport(period || 'month', DATA_DIR);
    return {
      content: [{ type: 'text', text: formatUsageSummaryText(report) }],
      structuredContent: report,
    };
  }
);

// App-only: refresh or switch period
server.registerTool(
  'app_get_usage',
  {
    title: 'Fetch Usage Data (App Only)',
    description: 'Internal tool called by the Token Tracker UI to refresh data or switch periods.',
    inputSchema: {
      period: z.enum(['day', 'week', 'month', 'all']).optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ period } = {}) => {
    const report = getUsageReport(period || 'month', DATA_DIR);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: report,
    };
  }
);

// App-only: save settings (limits, period mode, cache toggle, sources)
server.registerTool(
  'app_save_settings',
  {
    title: 'Save Token Tracker Settings (App Only)',
    description: 'Internal tool called by the Token Tracker UI to persist user settings.',
    inputSchema: {
      dailyLimit: z.number().min(0).optional(),
      weeklyLimit: z.number().min(0).optional(),
      monthlyLimit: z.number().min(0).optional(),
      includeCacheInTotal: z.boolean().optional(),
      periodMode: z.enum(['calendar', 'rolling']).optional(),
      sources: z.record(z.string(), z.boolean()).optional(),
      activePeriod: z.enum(['day', 'week', 'month', 'all']).optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args = {}) => {
    const { activePeriod, ...patch } = args;
    saveSettings(DATA_DIR, patch);
    const report = getUsageReport(activePeriod || 'month', DATA_DIR);
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: report,
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
