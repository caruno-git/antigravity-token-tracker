import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'Token Tracker', version: '1.0.0' }, {});

let state = {
  report: null,
  period: 'month',
  loading: true,
  saving: false,
  showSettings: false,
  error: null,
  hoveredBarIdx: null,
};

const root = document.getElementById('root');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtCompact(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(2) + 'B';
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + 'M';
  if (v >= 1_000) return (v / 1_000).toFixed(1) + 'K';
  return String(v);
}

function fmtExact(n) {
  return (Number(n) || 0).toLocaleString('ru-RU');
}

function fmtTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function fmtDateShort(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  } catch {
    return '';
  }
}

function parseLimitInput(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
  if (!s || s === '0') return 0;
  const m = s.match(/^(\d+(?:\.\d+)?)([kmb])?$/);
  if (!m) return Math.max(0, Math.round(Number(s) || 0));
  const num = parseFloat(m[1]);
  const mult = m[2] === 'b' ? 1e9 : m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1;
  return Math.round(num * mult);
}

function formatLimitForInput(n) {
  if (!n) return '';
  if (n % 1_000_000 === 0) return `${n / 1_000_000}M`;
  if (n % 1_000 === 0) return `${n / 1_000}K`;
  return String(n);
}

function renderCard(key, card, isActive) {
  const pct = card.limitPct;
  let barClass = 'ok';
  if (pct !== null) {
    if (pct >= 100) barClass = 'danger';
    else if (pct >= 75) barClass = 'warn';
  }
  const barWidth = pct !== null ? Math.min(100, pct) : 0;

  return `
    <button
      type="button"
      class="kpi-card ${isActive ? 'active' : ''}"
      data-period="${key}"
      aria-pressed="${isActive ? 'true' : 'false'}"
      title="Точно: ${fmtExact(card.headline)} токенов"
    >
      <div class="kpi-top">
        <span class="kpi-label">${esc(card.label)}</span>
        <span class="kpi-range">${esc(card.rangeLabel)}</span>
      </div>
      <div class="kpi-value">${fmtCompact(card.headline)}</div>
      <div class="kpi-meta">
        <span>In ${fmtCompact(card.input)}</span>
        <span>·</span>
        <span>Cache ${fmtCompact(card.cache)}</span>
        <span>·</span>
        <span>Out ${fmtCompact(card.output)}</span>
      </div>
      <div class="kpi-sub">
        <span>${fmtExact(card.steps)} шаг. · ${card.conversations} чат.</span>
        <span>Кеш ${card.cacheHitRate}%</span>
      </div>
      ${
        card.limit > 0
          ? `
        <div class="limit-wrap">
          <div class="limit-bar"><div class="limit-fill ${barClass}" style="width:${barWidth}%"></div></div>
          <div class="limit-text">
            <span>Лимит: ${fmtCompact(card.limit)}</span>
            <span>${pct}%</span>
          </div>
        </div>`
          : ''
      }
    </button>
  `;
}

function renderChart(report) {
  const series = report.series || [];
  const includeCache = report.settings?.includeCacheInTotal !== false;
  if (series.length === 0) {
    return `<div class="state-box"><div>За выбранный период шагов с токенами не найдено.</div></div>`;
  }

  const maxVal = Math.max(1, ...series.map((s) => s.headline));
  const svgW = 680;
  const svgH = 180;
  const padL = 8;
  const padR = 8;
  const padT = 12;
  const padB = 26;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const stepW = plotW / series.length;
  const barW = Math.max(3, Math.min(28, stepW * 0.68));

  const barsSvg = series
    .map((s, idx) => {
      const x = padL + idx * stepW + (stepW - barW) / 2;
      const totalH = (s.headline / maxVal) * plotH;
      const inpH = (s.input / maxVal) * plotH;
      const cacheH = includeCache ? (s.cache / maxVal) * plotH : 0;
      const outH = (s.output / maxVal) * plotH;

      const yBottom = padT + plotH;
      const yOut = yBottom - outH;
      const yInp = yOut - inpH;
      const yCache = yInp - cacheH;

      const showLabel =
        series.length <= 10 ||
        idx === 0 ||
        idx === series.length - 1 ||
        idx % Math.ceil(series.length / 7) === 0;

      return `
        <g class="bar-group" data-bar-idx="${idx}" tabindex="0" aria-label="${esc(s.label)}: ${fmtCompact(s.headline)} токенов">
          <rect x="${padL + idx * stepW}" y="${padT}" width="${stepW}" height="${plotH}" fill="transparent" />
          ${
            totalH > 0
              ? `
            ${cacheH > 0 ? `<rect x="${x.toFixed(1)}" y="${yCache.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0.8, cacheH).toFixed(1)}" rx="1.5" class="seg-cache" />` : ''}
            ${inpH > 0 ? `<rect x="${x.toFixed(1)}" y="${yInp.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0.8, inpH).toFixed(1)}" rx="1.5" class="seg-input" />` : ''}
            ${outH > 0 ? `<rect x="${x.toFixed(1)}" y="${yOut.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0.8, outH).toFixed(1)}" rx="1.5" class="seg-output" />` : ''}
          `
              : `<rect x="${x.toFixed(1)}" y="${(yBottom - 1).toFixed(1)}" width="${barW.toFixed(1)}" height="1" class="seg-empty" />`
          }
          ${
            showLabel
              ? `<text x="${(x + barW / 2).toFixed(1)}" y="${svgH - 7}" text-anchor="middle" class="axis-label">${esc(s.label)}</text>`
              : ''
          }
        </g>
      `;
    })
    .join('');

  const hovered =
    state.hoveredBarIdx !== null && series[state.hoveredBarIdx]
      ? series[state.hoveredBarIdx]
      : null;

  const hoverLine = hovered
    ? `<strong>${esc(hovered.label)}</strong>: ${fmtCompact(hovered.headline)} (${fmtExact(hovered.headline)}), In ${fmtCompact(hovered.input)} · Cache ${fmtCompact(hovered.cache)} · Out ${fmtCompact(hovered.output)} · ${hovered.steps} шаг.`
    : `Наведите или выберите столбец · Пик: ${fmtCompact(maxVal)}`;

  return `
    <div class="chart-meta">
      <div class="chart-readout" id="chart-readout">${hoverLine}</div>
      <div class="legend">
        <span class="leg"><i class="sw sw-input" aria-hidden="true"></i>Input</span>
        ${includeCache ? `<span class="leg"><i class="sw sw-cache" aria-hidden="true"></i>Cache</span>` : ''}
        <span class="leg"><i class="sw sw-output" aria-hidden="true"></i>Output</span>
      </div>
    </div>
    <svg class="chart-svg" viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="none" role="img" aria-label="Распределение расхода токенов по времени">
      <line x1="${padL}" y1="${padT}" x2="${svgW - padR}" y2="${padT}" class="grid-line" />
      <line x1="${padL}" y1="${padT + plotH / 2}" x2="${svgW - padR}" y2="${padT + plotH / 2}" class="grid-line" />
      <line x1="${padL}" y1="${padT + plotH}" x2="${svgW - padR}" y2="${padT + plotH}" class="grid-line" />
      ${barsSvg}
    </svg>
  `;
}

function renderModels(byModel) {
  if (!byModel || byModel.length === 0) {
    return `<div class="state-box"><div>За выбранный период вызовов моделей не зафиксировано.</div></div>`;
  }
  return `
    <div class="list">
      ${byModel
        .map(
          (m) => `
        <div class="list-row">
          <div class="list-main">
            <div class="row-title">
              <span class="mono">${esc(m.model)}</span>
              <span class="val" title="${fmtExact(m.headline)}">${fmtCompact(m.headline)}</span>
            </div>
            <div class="share-track"><div class="share-fill" style="width:${Math.max(1.5, m.sharePct)}%"></div></div>
            <div class="row-sub">
              <span>In ${fmtCompact(m.input)} · Cache ${fmtCompact(m.cache)} · Out ${fmtCompact(m.output)}</span>
              <span>${m.sharePct}% · ${m.steps} шаг. · кеш ${m.cacheHitRate}%</span>
            </div>
          </div>
        </div>`
        )
        .join('')}
    </div>
  `;
}

function renderConversations(convs) {
  if (!convs || convs.length === 0) {
    return `<div class="state-box"><div>Чатов за этот период не найдено.</div></div>`;
  }
  return `
    <div class="list">
      ${convs
        .slice(0, 12)
        .map(
          (c) => `
        <div class="list-row">
          <div class="list-main">
            <div class="row-title">
              <span class="conv-title" title="${esc(c.title)}">${esc(c.title)}</span>
              <span class="val" title="${fmtExact(c.headline)}">${fmtCompact(c.headline)}</span>
            </div>
            <div class="row-sub">
              <span>${esc(c.model)} · ${c.steps} шаг.</span>
              <span>${esc(c.source)} · ${fmtDateShort(c.lastActive)}</span>
            </div>
          </div>
        </div>`
        )
        .join('')}
    </div>
  `;
}

function renderSettingsPanel(report) {
  const s = report.settings;
  const sources = report.availableSources || [];
  return `
    <section class="panel settings-panel" aria-labelledby="settings-heading">
      <div class="panel-header">
        <h2 id="settings-heading">Настройки отслеживания</h2>
        <button type="button" class="btn" id="btn-close-settings">Закрыть</button>
      </div>
      <form id="settings-form" class="settings-form">
        <div class="settings-grid">
          <label class="field">
            <span>Лимит на день (5M, 500K, 0 выкл)</span>
            <input type="text" name="dailyLimit" value="${esc(formatLimitForInput(s.dailyLimit))}" placeholder="0 (без лимита)" />
          </label>
          <label class="field">
            <span>Лимит на неделю</span>
            <input type="text" name="weeklyLimit" value="${esc(formatLimitForInput(s.weeklyLimit))}" placeholder="0 (без лимита)" />
          </label>
          <label class="field">
            <span>Лимит на месяц</span>
            <input type="text" name="monthlyLimit" value="${esc(formatLimitForInput(s.monthlyLimit))}" placeholder="0 (без лимита)" />
          </label>
          <label class="field">
            <span>Режим периодов</span>
            <select name="periodMode">
              <option value="calendar" ${s.periodMode === 'calendar' ? 'selected' : ''}>Календарные (пн..вс / с 1-го числа)</option>
              <option value="rolling" ${s.periodMode === 'rolling' ? 'selected' : ''}>Скользящие (7 дней / 30 дней)</option>
            </select>
          </label>
        </div>

        <label class="checkbox-row">
          <input type="checkbox" name="includeCacheInTotal" ${s.includeCacheInTotal ? 'checked' : ''} />
          <span>Включать <strong>Cache Read</strong> в общую сумму токенов</span>
        </label>

        <div class="sources-block">
          <div class="field-label">Источники логов Antigravity</div>
          <div class="sources-list">
            ${sources
              .map(
                (src) => `
              <label class="checkbox-row">
                <input type="checkbox" name="source:${esc(src.id)}" ${src.enabled ? 'checked' : ''} />
                <span>${esc(src.label)} <span class="muted">(${src.transcriptCount} логов${src.exists ? '' : ', папка не найдена'})</span></span>
              </label>`
              )
              .join('')}
          </div>
        </div>

        <div class="settings-actions">
          <button type="submit" class="btn btn-primary" ${state.saving ? 'disabled' : ''}>
            ${state.saving ? 'Сохранение...' : 'Сохранить настройки'}
          </button>
        </div>
      </form>
    </section>
  `;
}

function render() {
  if (state.error && !state.report) {
    root.innerHTML = `
      <main class="app">
        <div class="banner-error" role="alert">
          <span>Не удалось загрузить статистику токенов: ${esc(state.error)}</span>
          <button type="button" class="btn" id="btn-retry">Повторить</button>
        </div>
      </main>`;
    document.getElementById('btn-retry')?.addEventListener('click', () => fetchUsage(state.period));
    return;
  }

  if (!state.report) {
    root.innerHTML = `
      <main class="app">
        <div class="state-box" role="status" aria-live="polite">
          <div>Загрузка статистики токенов из локальных логов...</div>
        </div>
      </main>`;
    return;
  }

  const r = state.report;
  const activeCard = r.cards[state.period] || r.cards.month;

  root.innerHTML = `
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <h1>Token Tracker</h1>
          <span class="meta-tag">${esc(r.timeZone)} · обновлено ${fmtTime(r.generatedAt)}</span>
        </div>
        <div class="actions">
          <button
            type="button"
            class="btn ${state.showSettings ? 'btn-primary' : ''}"
            id="btn-settings"
            aria-expanded="${state.showSettings ? 'true' : 'false'}"
          >
            Настройки
          </button>
          <button type="button" class="btn" id="btn-refresh" ${state.loading ? 'disabled' : ''}>
            ${state.loading ? 'Обновление...' : 'Обновить'}
          </button>
        </div>
      </header>

      <main style="display:flex;flex-direction:column;gap:16px">
        ${
          state.error
            ? `<div class="banner-error" role="alert">
                <span>${esc(state.error)}</span>
                <button type="button" class="btn" id="btn-retry">Повторить</button>
              </div>`
            : ''
        }

        ${state.showSettings ? renderSettingsPanel(r) : ''}

        <section class="kpi-grid" aria-label="Сводка по периодам">
          ${renderCard('day', r.cards.day, state.period === 'day')}
          ${renderCard('week', r.cards.week, state.period === 'week')}
          ${renderCard('month', r.cards.month, state.period === 'month')}
          ${renderCard('all', r.cards.all, state.period === 'all')}
        </section>

        <section class="panel" aria-labelledby="chart-heading">
          <div class="panel-header">
            <h2 id="chart-heading">Сколько токенов ушло по шагам: ${esc(activeCard.label)} <span class="muted">(${esc(activeCard.rangeLabel)})</span></h2>
            <span class="muted">${r.settings.includeCacheInTotal ? 'Input + Cache + Output' : 'Input + Output (без кеша)'}</span>
          </div>
          ${renderChart(r)}
        </section>

        <div class="two-col">
          <section class="panel" aria-labelledby="models-heading">
            <div class="panel-header">
              <h2 id="models-heading">Расход по моделям</h2>
              <span class="muted">${r.byModel.length} шт.</span>
            </div>
            ${renderModels(r.byModel)}
          </section>

          <section class="panel" aria-labelledby="convs-heading">
            <div class="panel-header">
              <h2 id="convs-heading">Самые затратные чаты</h2>
              <span class="muted">за период</span>
            </div>
            ${renderConversations(r.topConversations)}
          </section>
        </div>
      </main>
    </div>
  `;

  bindEvents();
}

function bindEvents() {
  root.querySelectorAll('[data-period]').forEach((el) => {
    el.addEventListener('click', () => {
      const nextPeriod = el.getAttribute('data-period');
      if (nextPeriod && nextPeriod !== state.period) {
        state.period = nextPeriod;
        state.hoveredBarIdx = null;
        fetchUsage(nextPeriod);
      }
    });
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => fetchUsage(state.period));
  document.getElementById('btn-retry')?.addEventListener('click', () => fetchUsage(state.period));

  document.getElementById('btn-settings')?.addEventListener('click', () => {
    state.showSettings = !state.showSettings;
    render();
  });

  document.getElementById('btn-close-settings')?.addEventListener('click', () => {
    state.showSettings = false;
    render();
  });

  const form = document.getElementById('settings-form');
  if (form) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const sources = {};
      for (const src of state.report?.availableSources || []) {
        sources[src.id] = fd.get(`source:${src.id}`) === 'on';
      }
      const payload = {
        dailyLimit: parseLimitInput(fd.get('dailyLimit')),
        weeklyLimit: parseLimitInput(fd.get('weeklyLimit')),
        monthlyLimit: parseLimitInput(fd.get('monthlyLimit')),
        periodMode: fd.get('periodMode') === 'rolling' ? 'rolling' : 'calendar',
        includeCacheInTotal: fd.get('includeCacheInTotal') === 'on',
        sources,
        activePeriod: state.period,
      };
      state.saving = true;
      state.error = null;
      render();
      try {
        const res = await app.callServerTool({
          name: 'app_save_settings',
          arguments: payload,
        });
        if (res?.structuredContent) {
          state.report = res.structuredContent;
          state.period = res.structuredContent.activePeriod || state.period;
        }
        state.showSettings = false;
      } catch (err) {
        state.error = `Не удалось сохранить настройки: ${err?.message || err}`;
      } finally {
        state.saving = false;
        render();
      }
    });
  }

  const readout = document.getElementById('chart-readout');
  const series = state.report?.series || [];
  const updateReadout = (idx) => {
    const item = series[idx];
    if (!item || !readout) return;
    state.hoveredBarIdx = idx;
    readout.innerHTML = `<strong>${esc(item.label)}</strong>: ${fmtCompact(item.headline)} (${fmtExact(item.headline)}), In ${fmtCompact(item.input)} · Cache ${fmtCompact(item.cache)} · Out ${fmtCompact(item.output)} · ${item.steps} шаг.`;
  };

  root.querySelectorAll('.bar-group').forEach((g) => {
    const idx = Number(g.getAttribute('data-bar-idx'));
    g.addEventListener('mouseenter', () => updateReadout(idx));
    g.addEventListener('focus', () => updateReadout(idx));
  });
}

async function fetchUsage(period) {
  state.loading = true;
  state.error = null;
  render();
  try {
    const res = await app.callServerTool({
      name: 'app_get_usage',
      arguments: { period },
    });
    if (res?.structuredContent) {
      state.report = res.structuredContent;
      state.period = res.structuredContent.activePeriod || period;
    }
  } catch (err) {
    state.error = `Ошибка обновления: ${err?.message || err}`;
  } finally {
    state.loading = false;
    render();
  }
}

let receivedInitialResult = false;

app.ontoolinput = ({ arguments: args }) => {
  if (args?.period) state.period = args.period;
  state.loading = true;
  render();
};

app.ontoolresult = (result) => {
  receivedInitialResult = true;
  if (result?.structuredContent) {
    state.report = result.structuredContent;
    state.period = result.structuredContent.activePeriod || state.period;
    state.loading = false;
    state.error = null;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  render();
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  setTimeout(() => {
    if (!receivedInitialResult && !state.report) {
      fetchUsage(state.period);
    }
  }, 250);
}

init().catch((err) => {
  state.error = `Ошибка подключения MCP App: ${err?.message || err}`;
  render();
});
