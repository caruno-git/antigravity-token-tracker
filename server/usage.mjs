import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_SETTINGS = {
  dailyLimit: 0,
  weeklyLimit: 0,
  monthlyLimit: 0,
  includeCacheInTotal: true,
  periodMode: 'calendar', // 'calendar' (today / Mon-Sun / 1st-end) | 'rolling' (today / 7d / 30d)
  sources: {
    antigravity: true,
    'antigravity-ide': true,
    'antigravity-cli': true,
  },
};

const SOURCE_DEFS = [
  { id: 'antigravity', label: 'Antigravity', dirName: 'antigravity' },
  { id: 'antigravity-ide', label: 'Antigravity IDE', dirName: 'antigravity-ide' },
  { id: 'antigravity-cli', label: 'Antigravity CLI', dirName: 'antigravity-cli' },
];

// In-memory caches for fast repeated reads
const fileCache = new Map(); // filePath -> { mtimeMs, size, entries }
const titleCache = new Map(); // dbPath -> { mtimeKey, titles: Map<id, string> }

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toLocalDayKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatShortDate(date) {
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return `${date.getDate()} ${months[date.getMonth()]}`;
}

export function loadSettings(dataDir) {
  const settingsPath = path.join(dataDir, 'settings.json');
  try {
    if (fs.existsSync(settingsPath)) {
      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      return {
        ...DEFAULT_SETTINGS,
        ...raw,
        sources: {
          ...DEFAULT_SETTINGS.sources,
          ...(raw.sources || {}),
        },
      };
    }
  } catch {
    // ignore corrupt settings and fall back to defaults
  }
  return structuredClone(DEFAULT_SETTINGS);
}

export function saveSettings(dataDir, patch) {
  const current = loadSettings(dataDir);
  const next = {
    dailyLimit: sanitizeLimit(patch.dailyLimit ?? current.dailyLimit),
    weeklyLimit: sanitizeLimit(patch.weeklyLimit ?? current.weeklyLimit),
    monthlyLimit: sanitizeLimit(patch.monthlyLimit ?? current.monthlyLimit),
    includeCacheInTotal:
      typeof patch.includeCacheInTotal === 'boolean'
        ? patch.includeCacheInTotal
        : current.includeCacheInTotal,
    periodMode:
      patch.periodMode === 'rolling' || patch.periodMode === 'calendar'
        ? patch.periodMode
        : current.periodMode,
    sources: {
      ...current.sources,
      ...(patch.sources && typeof patch.sources === 'object' ? patch.sources : {}),
    },
  };
  fs.mkdirSync(dataDir, { recursive: true });
  const settingsPath = path.join(dataDir, 'settings.json');
  const tmpPath = `${settingsPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, settingsPath);
  return next;
}

function sanitizeLimit(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function loadConversationTitles(sourceRoot) {
  const dbPath = path.join(sourceRoot, 'conversation_summaries.db');
  if (!fs.existsSync(dbPath)) return new Map();

  let mtimeKey = '';
  try {
    const st = fs.statSync(dbPath);
    mtimeKey = `${st.mtimeMs}:${st.size}`;
    const walPath = `${dbPath}-wal`;
    if (fs.existsSync(walPath)) {
      const wst = fs.statSync(walPath);
      mtimeKey += `|${wst.mtimeMs}:${wst.size}`;
    }
  } catch {
    return new Map();
  }

  const cached = titleCache.get(dbPath);
  if (cached && cached.mtimeKey === mtimeKey) {
    return cached.titles;
  }

  const titles = new Map();
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare('SELECT conversation_id, title FROM conversation_summaries WHERE title != ""')
      .all();
    for (const r of rows) {
      if (r.conversation_id && r.title) {
        titles.set(r.conversation_id, r.title);
      }
    }
    titleCache.set(dbPath, { mtimeKey, titles });
  } catch {
    // DB might be busy or schema different; fallback gracefully
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
  return titles;
}

function parseTranscriptFile(filePath) {
  let st;
  try {
    st = fs.statSync(filePath);
  } catch {
    return { entries: [], firstUserPrompt: '' };
  }

  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached;
  }

  const entries = [];
  let firstUserPrompt = '';
  let text = '';
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return { entries: [], firstUserPrompt: '' };
  }

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (!firstUserPrompt && line.includes('"USER_INPUT"')) {
      try {
        const obj = JSON.parse(line);
        if (obj.type === 'USER_INPUT' && typeof obj.content === 'string') {
          let raw = obj.content;
          const m = raw.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
          if (m) raw = m[1];
          const clean = raw.replace(/\s+/g, ' ').trim();
          if (clean) {
            firstUserPrompt = clean.length > 72 ? clean.slice(0, 71) + '…' : clean;
          }
        }
      } catch {
        // ignore
      }
      continue;
    }
    if (!line.includes('tokens')) continue;
    try {
      const obj = JSON.parse(line);
      const input = Number(obj.input_tokens) || 0;
      const cache = Number(obj.cache_read_tokens) || 0;
      const output = Number(obj.output_tokens) || 0;
      if (input === 0 && cache === 0 && output === 0) continue;

      const tsMs = obj.created_at ? Date.parse(obj.created_at) : st.mtimeMs;
      if (!Number.isFinite(tsMs)) continue;
      const d = new Date(tsMs);

      entries.push({
        ts: tsMs,
        dayKey: toLocalDayKey(d),
        hour: d.getHours(),
        model: obj.model || 'unknown',
        input,
        cache,
        output,
      });
    } catch {
      // skip malformed/partial JSONL line being written
    }
  }

  const record = { mtimeMs: st.mtimeMs, size: st.size, entries, firstUserPrompt };
  fileCache.set(filePath, record);
  return record;
}

function getPeriodBounds(now, periodMode) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

  let startOfWeek;
  let weekRangeLabel;
  if (periodMode === 'rolling') {
    startOfWeek = new Date(startOfToday);
    startOfWeek.setDate(startOfWeek.getDate() - 6);
    weekRangeLabel = `${formatShortDate(startOfWeek)} – ${formatShortDate(startOfToday)}`;
  } else {
    // Monday as start of week
    const dow = (startOfToday.getDay() + 6) % 7; // 0 = Mon, 6 = Sun
    startOfWeek = new Date(startOfToday);
    startOfWeek.setDate(startOfWeek.getDate() - dow);
    weekRangeLabel = `с ${formatShortDate(startOfWeek)} (пн)`;
  }

  let startOfMonth;
  let monthRangeLabel;
  if (periodMode === 'rolling') {
    startOfMonth = new Date(startOfToday);
    startOfMonth.setDate(startOfMonth.getDate() - 29);
    monthRangeLabel = `${formatShortDate(startOfMonth)} – ${formatShortDate(startOfToday)}`;
  } else {
    startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const monthsNom = [
      'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
      'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
    ];
    monthRangeLabel = `${monthsNom[now.getMonth()]} ${now.getFullYear()}`;
  }

  return {
    day: { startMs: startOfToday.getTime(), label: 'Сегодня', rangeLabel: formatShortDate(startOfToday) },
    week: {
      startMs: startOfWeek.getTime(),
      label: periodMode === 'rolling' ? 'За 7 дней' : 'Эта неделя',
      rangeLabel: weekRangeLabel,
    },
    month: {
      startMs: startOfMonth.getTime(),
      label: periodMode === 'rolling' ? 'За 30 дней' : 'Этот месяц',
      rangeLabel: monthRangeLabel,
    },
    all: { startMs: 0, label: 'Всё время', rangeLabel: 'Все логи' },
  };
}

function makeBucket() {
  return {
    input: 0,
    cache: 0,
    output: 0,
    steps: 0,
    convIds: new Set(),
  };
}

function finalizeCard(bucket, meta, includeCache, limit) {
  const nonCached = bucket.input + bucket.output;
  const total = bucket.input + bucket.cache + bucket.output;
  const headline = includeCache ? total : nonCached;
  const totalInputAll = bucket.input + bucket.cache;
  const cacheHitRate = totalInputAll > 0 ? Math.round((bucket.cache / totalInputAll) * 1000) / 10 : 0;
  const limitPct = limit > 0 ? Math.round((headline / limit) * 1000) / 10 : null;
  return {
    label: meta.label,
    rangeLabel: meta.rangeLabel,
    input: bucket.input,
    cache: bucket.cache,
    output: bucket.output,
    nonCached,
    total,
    headline,
    steps: bucket.steps,
    conversations: bucket.convIds.size,
    cacheHitRate,
    limit,
    limitPct,
  };
}

export function getUsageReport(activePeriod = 'month', dataDir) {
  const validPeriods = new Set(['day', 'week', 'month', 'all']);
  const period = validPeriods.has(activePeriod) ? activePeriod : 'month';
  const settings = loadSettings(dataDir);
  const includeCache = settings.includeCacheInTotal;
  const geminiRoot = path.join(os.homedir(), '.gemini');
  const now = new Date();
  const bounds = getPeriodBounds(now, settings.periodMode);

  const availableSources = [];
  const cards = {
    day: makeBucket(),
    week: makeBucket(),
    month: makeBucket(),
    all: makeBucket(),
  };

  const activeStartMs = bounds[period].startMs;
  const modelMap = new Map();
  const convMap = new Map();
  const seriesMap = new Map();

  // Pre-populate chart buckets so empty days/hours show up cleanly
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  let chartKind = 'daily';
  if (period === 'day') {
    chartKind = 'hourly';
    for (let h = 0; h < 24; h++) {
      const key = pad2(h);
      seriesMap.set(key, { key, label: `${key}:00`, input: 0, cache: 0, output: 0, steps: 0 });
    }
  } else if (period === 'week' || period === 'month') {
    const startDate = new Date(activeStartMs);
    const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    while (cursor <= startOfToday) {
      const key = toLocalDayKey(cursor);
      seriesMap.set(key, {
        key,
        label: formatShortDate(cursor),
        input: 0,
        cache: 0,
        output: 0,
        steps: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  const seenPaths = new Set();

  for (const src of SOURCE_DEFS) {
    const sourceRoot = path.join(geminiRoot, src.dirName);
    const brainDir = path.join(sourceRoot, 'brain');
    let convDirs = [];
    try {
      if (fs.existsSync(brainDir)) {
        convDirs = fs.readdirSync(brainDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      }
    } catch {
      convDirs = [];
    }

    let transcriptCount = 0;
    const enabled = settings.sources[src.id] !== false;
    const titles = enabled ? loadConversationTitles(sourceRoot) : new Map();

    for (const d of convDirs) {
      const transcriptPath = path.join(brainDir, d.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(transcriptPath)) continue;
      transcriptCount++;
      if (!enabled) continue;

      seenPaths.add(transcriptPath);
      const { entries, firstUserPrompt } = parseTranscriptFile(transcriptPath);
      if (entries.length === 0) continue;

      const convKey = `${src.id}:${d.name}`;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];

        // Update all 4 summary cards
        const addTo = (b) => {
          b.input += e.input;
          b.cache += e.cache;
          b.output += e.output;
          b.steps += 1;
          b.convIds.add(convKey);
        };
        addTo(cards.all);
        if (e.ts >= bounds.month.startMs) addTo(cards.month);
        if (e.ts >= bounds.week.startMs) addTo(cards.week);
        if (e.ts >= bounds.day.startMs) addTo(cards.day);

        // Update active period breakdowns
        if (e.ts >= activeStartMs) {
          // Model breakdown
          let m = modelMap.get(e.model);
          if (!m) {
            m = { model: e.model, input: 0, cache: 0, output: 0, steps: 0 };
            modelMap.set(e.model, m);
          }
          m.input += e.input;
          m.cache += e.cache;
          m.output += e.output;
          m.steps += 1;

          // Conversation breakdown
          let c = convMap.get(convKey);
          if (!c) {
            c = {
              id: d.name,
              title: titles.get(d.name) || firstUserPrompt || `Чат ${d.name.slice(0, 8)}`,
              source: src.label,
              lastTs: e.ts,
              model: e.model,
              input: 0,
              cache: 0,
              output: 0,
              steps: 0,
            };
            convMap.set(convKey, c);
          }
          c.input += e.input;
          c.cache += e.cache;
          c.output += e.output;
          c.steps += 1;
          if (e.ts >= c.lastTs) {
            c.lastTs = e.ts;
            c.model = e.model;
          }

          // Chart series
          const sKey = period === 'day' ? pad2(e.hour) : e.dayKey;
          let s = seriesMap.get(sKey);
          if (!s) {
            const dt = new Date(e.ts);
            s = {
              key: sKey,
              label: period === 'day' ? `${sKey}:00` : formatShortDate(dt),
              input: 0,
              cache: 0,
              output: 0,
              steps: 0,
            };
            seriesMap.set(sKey, s);
          }
          s.input += e.input;
          s.cache += e.cache;
          s.output += e.output;
          s.steps += 1;
        }
      }
    }

    availableSources.push({
      id: src.id,
      label: src.label,
      exists: fs.existsSync(brainDir),
      transcriptCount,
      enabled,
    });
  }

  // Prune deleted files from cache
  for (const key of fileCache.keys()) {
    if (!seenPaths.has(key)) fileCache.delete(key);
  }

  const finalCards = {
    day: finalizeCard(cards.day, bounds.day, includeCache, settings.dailyLimit),
    week: finalizeCard(cards.week, bounds.week, includeCache, settings.weeklyLimit),
    month: finalizeCard(cards.month, bounds.month, includeCache, settings.monthlyLimit),
    all: finalizeCard(cards.all, bounds.all, includeCache, 0),
  };

  const activeHeadlineTotal = finalCards[period].headline || 1;

  const byModel = Array.from(modelMap.values())
    .map((m) => {
      const nonCached = m.input + m.output;
      const total = m.input + m.cache + m.output;
      const headline = includeCache ? total : nonCached;
      const inpAll = m.input + m.cache;
      return {
        ...m,
        nonCached,
        total,
        headline,
        sharePct: Math.round((headline / activeHeadlineTotal) * 1000) / 10,
        cacheHitRate: inpAll > 0 ? Math.round((m.cache / inpAll) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.headline - a.headline);

  const topConversations = Array.from(convMap.values())
    .map((c) => {
      const nonCached = c.input + c.output;
      const total = c.input + c.cache + c.output;
      const headline = includeCache ? total : nonCached;
      return {
        ...c,
        nonCached,
        total,
        headline,
        lastActive: new Date(c.lastTs).toISOString(),
      };
    })
    .sort((a, b) => b.headline - a.headline)
    .slice(0, 20);

  const series = Array.from(seriesMap.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((s) => {
      const nonCached = s.input + s.output;
      const total = s.input + s.cache + s.output;
      return {
        ...s,
        nonCached,
        total,
        headline: includeCache ? total : nonCached,
      };
    });

  return {
    generatedAt: now.toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
    activePeriod: period,
    chartKind,
    settings,
    availableSources,
    cards: finalCards,
    series,
    byModel,
    topConversations,
  };
}

export function formatTokensCompact(n) {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatUsageSummaryText(report) {
  const { cards, byModel, activePeriod } = report;
  const line = (c) =>
    `- **${c.label}** (${c.rangeLabel}): **${formatTokensCompact(c.headline)}** ` +
    `(input: ${formatTokensCompact(c.input)}, cache: ${formatTokensCompact(c.cache)}, output: ${formatTokensCompact(c.output)}, шагов: ${c.steps}, кеш-хит: ${c.cacheHitRate}%)` +
    (c.limit > 0 ? ` — лимит ${c.limitPct}% от ${formatTokensCompact(c.limit)}` : '');

  const lines = [
    `Расход токенов Antigravity (${report.timeZone}):`,
    line(cards.day),
    line(cards.week),
    line(cards.month),
    line(cards.all),
  ];

  if (byModel.length > 0) {
    lines.push('', `Топ моделей (${cards[activePeriod].label}):`);
    for (const m of byModel.slice(0, 5)) {
      lines.push(
        `- \`${m.model}\`: ${formatTokensCompact(m.headline)} (${m.sharePct}%, шагов: ${m.steps})`
      );
    }
  }
  return lines.join('\n');
}
