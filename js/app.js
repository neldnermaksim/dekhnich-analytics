// Интерфейс дашборда: вкладки, фильтры, таблицы, карточка материала, сравнение, план и затраты.
// Расчёты лежат в data.js, настройки в config.js. Каждая вкладка = одна функция render… ниже.
(function () {
  'use strict';
  const D = window.Data, C = window.CONFIG;

  const DIRS = ['Органика', 'Платный', 'Работа с базой', 'Не определено'];
  const DIR_CLASS = {'Органика': 'organic', 'Платный': 'paid', 'Работа с базой': 'base', 'Не определено': 'unknown'};
  const DIR_COLOR = {'Органика': '#14794f', 'Платный': '#a65b00', 'Работа с базой': '#6d48c5', 'Не определено': '#b42318'};

  // Вкладки. filters: какие фильтры показывать (all — период, направления, каналы; channels — период и каналы своего направления).
  // Отдельной «Динамики» больше нет: график и таблица по дням есть на «Сводке» и на каждой вкладке направления.
  const TABS = [
    {id: 'summary', label: 'Сводка', filters: 'all', render: renderSummary},
    {id: 'organic', label: 'Органика', dir: 'Органика', filters: 'channels', render: renderDirection},
    {id: 'paid', label: 'Платный трафик', dir: 'Платный', filters: 'channels', render: renderPaid},
    {id: 'base', label: 'Работа с базой', dir: 'Работа с базой', filters: 'channels', render: renderDirection},
    {id: 'plan', label: 'План и затраты', filters: 'none', render: renderPlan},
    {id: 'quality', label: 'Качество данных', filters: 'period', render: renderQuality},
  ];
  const TAB_OF_DIR = {'Органика': 'organic', 'Платный': 'paid', 'Работа с базой': 'base', 'Не определено': 'quality'};

  // Состояние: что выбрано сейчас. ui хранит сортировки, поиск и переключатели внутри вкладок.
  // cmp — материалы, отмеченные для сравнения; card — открытая карточка; editKey — код правок плана и затрат.
  const S = {db: null, fromCache: false, tab: 'summary', from: '', to: '', preset: '', dirs: null, chans: null, ui: {},
    cmp: new Set(), card: null, cardMode: null, editKey: '', busy: false, msg: ''};
  const TABLES = {}; // видимые строки каждой таблицы, для выгрузки в CSV

  const $ = id => document.getElementById(id);
  const esc = v => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';
  const tab = () => TABS.find(t => t.id === S.tab) || TABS[0];
  const ui = (k, def) => (k in S.ui ? S.ui[k] : def);
  const M = (k, v) => D.fmtMetric(k, v);
  const store = {get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} }};

  // ================= Загрузка =================
  async function start() {
    $('logo').textContent = C.LOGO; $('appTitle').textContent = C.TITLE; document.title = C.TITLE;
    $('sheetLink').href = C.SHEET_URL;
    S.editKey = store.get('dash-edit-key');
    readHash();
    bindEvents();
    await reload(false);
  }

  async function reload(fresh) {
    const btn = $('reloadBtn'); btn.disabled = true;
    if (!S.db) { // пока таблица отвечает (3–8 секунд), показываем последние сохранённые данные
      const c = D.cached();
      if (c) { S.db = c; S.fromCache = 'loading'; if (!S.from) applyPreset(S.preset || C.DEFAULT_PERIOD); clampPeriod(); render(); }
    }
    if (S.db) $('view').classList.add('busy');
    try {
      const r = await D.load({fresh: fresh});
      S.db = r.db; S.fromCache = r.fromCache;
      if (r.db.sheetUrl) $('sheetLink').href = r.db.sheetUrl;
      if (!S.from) applyPreset(S.preset || C.DEFAULT_PERIOD);
      clampPeriod();
      render();
    } catch (e) {
      if (S.db) { S.fromCache = true; render(); return; }
      $('view').innerHTML = `<div class="error-box"><b>Не получилось загрузить данные из таблицы.</b><br>${esc(e.message)}<br><br>
        <button class="btn" data-action="retry">Попробовать ещё раз</button></div>`;
      $('updatedLabel').innerHTML = '<i class="warn"></i> Нет связи с таблицей';
    } finally {
      btn.disabled = false; $('view').classList.remove('busy');
    }
  }

  // ================= Период и фильтры =================
  function applyPreset(p) {
    const db = S.db, today = db.maxDate;
    S.preset = p;
    if (p === 'today') { S.from = S.to = today; }
    else if (p === 'yesterday') { S.from = S.to = D.addDays(today, -1); }
    else if (p === '7') { S.from = D.addDays(today, -6); S.to = today; }
    else if (p === '30') { S.from = D.addDays(today, -29); S.to = today; }
    else if (p === 'prevmonth') { S.from = D.monthStart(D.addDays(D.monthStart(today), -1)); S.to = D.monthEnd(S.from); }
    else if (p === 'all') { S.from = db.minDate; S.to = today; }
    else { S.preset = 'month'; S.from = D.monthStart(today); S.to = today; }
  }
  function clampPeriod() {
    if (!S.from || !S.to) applyPreset('month');
    if (S.from > S.to) { const x = S.from; S.from = S.to; S.to = x; }
  }
  function currentFilter() {
    const t = tab();
    if (t.dir) {
      const own = S.chans ? [...S.chans].filter(k => k.indexOf(t.dir + '|') === 0) : [];
      return {from: S.from, to: S.to, directions: new Set([t.dir]), channels: own.length ? new Set(own) : null};
    }
    if (t.filters === 'period') return {from: S.from, to: S.to, directions: null, channels: null};
    return {from: S.from, to: S.to, directions: S.dirs, channels: S.chans};
  }
  function rowsNow() { return D.filter(S.db, currentFilter()); }

  function filterHeading() {
    const t = tab(), f = currentFilter();
    const parts = [D.rangeLabel(S.from, S.to) + ' (' + D.daysBetween(S.from, S.to) + ' дн.)'];
    if (t.dir) parts.push(t.dir);
    else if (t.filters === 'all') parts.push(S.dirs ? [...S.dirs].join(', ') : 'все направления');
    if (t.filters === 'all' || t.filters === 'channels') parts.push(f.channels ? [...f.channels].map(k => k.split('|')[1]).join(', ') : 'все каналы');
    return parts.join(' · ');
  }
  function toggleChan(k) {
    const t = tab();
    if (!k) { S.chans = S.chans && t.dir ? new Set([...S.chans].filter(x => x.indexOf(t.dir + '|') !== 0)) : null; }
    else { S.chans = S.chans || new Set(); S.chans.has(k) ? S.chans.delete(k) : S.chans.add(k); }
    if (S.chans && !S.chans.size) S.chans = null;
  }
  function toggleDir(d) {
    if (!d) S.dirs = null;
    else { S.dirs = S.dirs || new Set(); S.dirs.has(d) ? S.dirs.delete(d) : S.dirs.add(d); if (!S.dirs.size) S.dirs = null; }
    if (S.chans && S.dirs) { S.chans = new Set([...S.chans].filter(k => S.dirs.has(k.split('|')[0]))); if (!S.chans.size) S.chans = null; }
  }
  function chanList() {
    const t = tab(), db = S.db;
    const dirs = t.dir ? [t.dir] : (S.dirs ? [...S.dirs] : DIRS), out = [];
    dirs.forEach(d => (db.channelsByDir[d] || []).forEach(c => out.push([d, c])));
    return out;
  }
  function chanChips(compact) {
    const t = tab(), chans = chanList();
    const own = S.chans ? chans.filter(p => S.chans.has(p[0] + '|' + p[1])).length : 0;
    return `<button type="button" class="${!own ? 'active' : ''}" data-chan="">Все</button>` +
      chans.map(p => `<button type="button" class="${DIR_CLASS[p[0]]} ${S.chans && S.chans.has(p[0] + '|' + p[1]) ? 'active' : ''}" data-chan="${esc(p[0] + '|' + p[1])}">${esc(p[1])}${!compact && !t.dir && (p[1] === 'Общие расходы' || p[1] === 'Instagram') ? `<em>${esc(p[0])}</em>` : ''}</button>`).join('');
  }
  function dirChips() {
    return `<button type="button" class="${!S.dirs ? 'active' : ''}" data-dir="">Все</button>` +
      DIRS.map(d => `<button type="button" class="${DIR_CLASS[d]} ${S.dirs && S.dirs.has(d) ? 'active' : ''}" data-dir="${esc(d)}">${esc(d === 'Платный' ? 'Платный трафик' : d)}</button>`).join('');
  }

  // ================= Отрисовка =================
  function render() {
    const db = S.db; if (!db) return;
    const t = tab();
    $('nav').innerHTML = TABS.map(x => `<button type="button" class="nav-btn ${x.id === S.tab ? 'active' : ''}" data-tab="${x.id}">${esc(x.label)}</button>`).join('');
    const upd = db.updated || '';
    $('updatedLabel').innerHTML = S.fromCache === 'loading' ? `<i class="warn"></i> Данные на ${esc(upd)}, загружаю свежие…`
      : S.fromCache ? `<i class="warn"></i> Таблица не ответила, показаны сохранённые данные на ${esc(upd)}`
      : `<i></i> Данные таблицы на ${esc(upd)} · обновляются каждый час`;
    const broken = brokenSources();
    if (broken.length && !S.fromCache) $('updatedLabel').innerHTML += ` · <a href="#quality" class="head-alert">⚠ не обновляется: ${esc(broken.map(x => x.source).join(', '))}</a>`;

    // фильтры
    $('filters').hidden = t.filters === 'none';
    $('dirFilter').hidden = t.filters !== 'all';
    $('chanFilter').hidden = !(t.filters === 'all' || t.filters === 'channels');
    $('filterHeading').textContent = filterHeading();
    $('dateFrom').value = S.from; $('dateTo').value = S.to;
    $('dateFrom').min = $('dateTo').min = db.minDate; $('dateFrom').max = $('dateTo').max = db.maxDate;
    document.querySelectorAll('#presets button').forEach(b => b.classList.toggle('active', b.dataset.preset === S.preset));
    $('dirChips').innerHTML = dirChips();
    $('chanChips').innerHTML = chanChips(false);
    $('stickyBar').innerHTML = stickyBar();

    // вкладка
    const active = document.activeElement, focusKey = active && active.dataset ? active.dataset.search : null;
    const caret = focusKey ? active.selectionStart : 0;
    $('view').innerHTML = t.render();
    if (focusKey) { const el = document.querySelector(`[data-search="${focusKey}"]`); if (el) { el.focus(); el.setSelectionRange(caret, caret); } }
    renderCmpBar();
    if (S.card) renderCard();
    writeHash();
  }

  // Короткая полоса фильтров: прилипает к верху, когда большие фильтры уехали из виду при прокрутке.
  function stickyBar() {
    const t = tab(); if (t.filters === 'none') return '';
    const pr = [['7', '7 дней'], ['30', '30 дней'], ['month', 'Этот месяц'], ['prevmonth', 'Прошлый месяц'], ['all', 'Всё время']]
      .map(p => `<button type="button" data-preset="${p[0]}" class="${S.preset === p[0] ? 'active' : ''}">${p[1]}</button>`).join('');
    const chips = t.filters === 'all' ? `<div class="sb-chips direction-switch">${dirChips()}</div>` : t.filters === 'channels' ? `<div class="sb-chips channel-switch">${chanChips(true)}</div>` : '';
    return `<div class="sb-inner"><b title="${esc(filterHeading())}">${esc(filterHeading())}</b><div class="sb-presets">${pr}</div>${chips}
      <button type="button" class="sb-link" data-action="toFilters">Все фильтры ↑</button><button type="button" class="sb-link" data-action="reset">Сбросить</button></div>`;
  }

  function pageTitle(eyebrow, title, text) {
    const db = S.db;
    return `<div class="page-title"><div><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${text}</p></div>
      <div class="source-status"><b>${S.fromCache ? 'Сохранённые данные' : 'Живые данные из таблицы'}</b><span>обновлено ${esc(db.updated || '—')}</span></div></div>`;
  }
  function kpi(label, value, small, cls) {
    return `<article class="${cls || ''}"><span>${esc(label)}</span><strong>${value}</strong><small>${small || '&nbsp;'}</small></article>`;
  }
  function pill(dir, text) { return `<span class="pill ${DIR_CLASS[dir] || 'gray'}">${esc(text || dir)}</span>`; }
  function share(a, b) { return b ? D.fmt(a / b, 'pct') : '—'; }

  // ---------- таблица с сортировкой, поиском, итогом, страницами и CSV ----------
  // cols: [{key, label, fmt, num, get(r), html(r), sum: true|false}]. Итог стоит сразу под заголовком и не уезжает при прокрутке.
  // opt.pageSize — сколько строк показывать сразу (можно переключить 10 / 25 / 50 / все); opt.select — галочки для сравнения.
  function table(id, cols, rows, opt) {
    opt = opt || {};
    const st = S.ui['t:' + id] || (S.ui['t:' + id] = {sort: opt.sort || null, asc: !!opt.asc, q: ''});
    if (opt.pageSize && st.size === undefined) st.size = opt.pageSize;
    let list = rows;
    if (opt.search && st.q) { const q = st.q.toLowerCase(); list = list.filter(r => opt.search(r).toLowerCase().indexOf(q) >= 0); }
    if (st.sort) {
      const c = cols.find(x => x.key === st.sort) || cols[0], g = c.get || (r => r[c.key]);
      const tie = (opt.tie || []).filter(k => k !== st.sort);
      list = list.slice().sort((a, b) => cmp(g(a), g(b), st.asc) || tie.reduce((r, k) => r || cmp(a[k], b[k], false), 0));
    }
    let tot = null;
    const totList = opt.totalsRows || list; // итог можно считать по части строк (например, только по выбранным каналам)
    if (opt.totals !== false) {
      tot = D.sum(totList);
      cols.forEach(c => { if (c.sum && !(c.key in tot && D.BASE.indexOf(c.key) >= 0)) { const g = c.get || (r => r[c.key]); tot[c.key] = totList.reduce((s, r) => s + (Number(g(r)) || 0), 0); } });
    }
    TABLES[id] = {cols, rows: list, tot, name: opt.csvName || id};
    const size = opt.pageSize ? st.size : 0, shown = size ? list.slice(0, size) : list;
    const all = opt.select ? [{key: '_sel', label: '', html: r => selBox(r.key), noSort: true}].concat(cols) : cols;
    const val = (c, r) => c.html ? c.html(r) : (c.fmt ? D.fmt((c.get || (x => x[c.key]))(r), c.fmt) : esc((c.get || (x => x[c.key]))(r)));
    const th = all.map(c => c.noSort ? '<th class="sel-col"></th>' : `<th class="${c.num ? 'num' : ''} ${st.sort === c.key ? 'sorted' + (st.asc ? ' asc' : '') : ''}" data-sort="${id}|${c.key}" ${c.tip ? `title="${esc(c.tip)}"` : ''}>${esc(c.label)}</th>`).join('');
    const body = shown.length ? shown.map(r => {
      const attrs = opt.rowAttrs ? opt.rowAttrs(r) : '';
      return `<tr ${attrs}>${all.map(c => `<td class="${c.num ? 'num' : ''} ${c.cls || ''}">${val(c, r)}</td>`).join('')}</tr>` + (opt.after ? opt.after(r) : '');
    }).join('') : `<tr><td colspan="${all.length}" class="empty">${esc(opt.empty || 'Нет данных за выбранный период')}</td></tr>`;
    const hasTot = c => !c.noTotal && c.fmt && tot && (c.key in tot);
    let span = all.findIndex((c, i) => i > 0 && hasTot(c)); if (span < 1) span = all.length;
    const totRow = tot && list.length ? `<tr class="total-row"><td colspan="${span}">${opt.totalsRows ? 'Итого по выбранным: ' + totList.length : 'Итого: ' + list.length + ' ' + plural(list.length, 'строка', 'строки', 'строк')}${size && list.length > size ? ' (все, не только показанные)' : ''}</td>${all.slice(span).map(c =>
      hasTot(c) ? `<td class="num">${D.fmt(tot[c.key], c.fmt)}</td>` : '<td></td>').join('')}</tr>` : '';
    const foot = opt.pageSize && list.length > 10 ? `<div class="table-foot"><span>Показано ${shown.length} из ${list.length}</span><span class="seg small">${[10, 25, 50, 0].map(n =>
      `<button type="button" data-psize="${id}|${n}" class="${size === n ? 'active' : ''}">${n || 'все'}</button>`).join('')}</span></div>` : '';
    return `<div class="table-wrap ${opt.short ? 'short' : ''}"><table><thead><tr>${th}</tr>${totRow}</thead><tbody>${body}</tbody></table></div>${foot}`;
  }
  function tableTools(id, opt) {
    opt = opt || {};
    const q = (S.ui['t:' + id] || {}).q || '';
    return (opt.search ? `<input type="search" placeholder="${esc(opt.search)}" value="${esc(q)}" data-search="${id}">` : '') +
      `<button type="button" class="btn" data-csv="${id}">Скачать CSV</button>`;
  }
  function cmp(a, b, asc) {
    const ea = a === null || a === undefined || a === '', eb = b === null || b === undefined || b === '';
    if (ea || eb) return ea && eb ? 0 : ea ? 1 : -1; // пустые всегда внизу
    const r = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ru');
    return asc ? r : -r;
  }
  function downloadCsv(id) {
    const t = TABLES[id]; if (!t) return;
    const cell = (c, r) => {
      const v = (c.get || (x => x[c.key]))(r);
      if (v === null || v === undefined) return '';
      if (typeof v === 'number') {
        if (c.fmt === 'pct' || c.fmt === 'pct0') return (Math.round(v * 1000) / 10).toString().replace('.', ',') + '%';
        if (c.fmt === 'usd') return v.toFixed(2).replace('.', ',');
        if (c.fmt === 'dec') return (Math.round(v * 10) / 10).toString().replace('.', ',');
        return String(Math.round(v));
      }
      return String(c.csv ? c.csv(r) : v);
    };
    const q = s => /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    const lines = [t.cols.map(c => q(c.label)).join(';')];
    t.rows.forEach(r => lines.push(t.cols.map(c => q(cell(c, r))).join(';')));
    if (t.tot) lines.push(t.cols.map((c, i) => i === 0 ? 'Итого' : (c.noTotal || !(c.key in t.tot) || !c.fmt) ? '' : q(cell(Object.assign({}, c, {get: x => x[c.key]}), t.tot))).join(';'));
    const blob = new Blob(['﻿' + lines.join('\r\n')], {type: 'text/csv;charset=utf-8'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${t.name}_${S.from}_${S.to}.csv`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const selBox = key => `<input type="checkbox" class="cmp-box" data-cmp="${esc(key)}" ${S.cmp.has(key) ? 'checked' : ''} title="Отметить для сравнения">`;

  // ---------- общие кусочки ----------
  function titleCell(r) {
    const link = safeUrl(r.link);
    const sub = [r.code ? esc(r.code) : '', link ? `<a class="ext" href="${esc(link)}" target="_blank" rel="noreferrer" title="Открыть публикацию в новой вкладке">открыть ↗</a>` : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="unit-link" data-unit="${esc(r.key)}" title="${esc(r.title)}">${esc(r.title)}</button>` +
      (sub ? `<span class="code">${sub}</span>` : '');
  }
  function igViews(r) {
    const ig = r.info && r.info.instagram;
    return ig && r.pubDate && r.pubDate >= S.from && r.pubDate <= S.to ? ig.views : null;
  }
  const COL = {
    pub: {key: 'pubDate', label: 'Дата', get: r => r.pubDate || null, html: r => r.pubDate ? D.dShort(r.pubDate) : '<span class="muted">—</span>'},
    chan: {key: 'channel', label: 'Тип / канал', html: r => `<span class="pill gray">${esc(r.channel)}</span>`},
    dir: {key: 'direction', label: 'Направление', html: r => pill(r.direction)},
    title: {key: 'title', label: 'Публикация / единица', cls: 'title-cell', html: titleCell, csv: r => r.title},
    kw: {key: 'keyword', label: 'Слово'},
    format: {key: 'format', label: 'Формат'},
    views: {key: 'views', label: 'Просмотры', num: true, fmt: 'int', sum: true, get: igViews, tip: 'Из Instagram, за всё время публикации. Показываем, если публикация вышла в выбранный период'},
  };
  const metricCol = (k, extra) => Object.assign({key: k, label: D.METRIC[k].label.replace(' в бота', ''), num: true, fmt: D.METRIC[k].fmt}, extra || {});
  function unitRows(rows, opt) {
    opt = opt || {};
    return D.byUnit(S.db, rows).filter(u => (opt.ads || !u.isAds) && (opt.unknown !== false || !u.isUnknown));
  }
  function unitSearch(r) { return [r.title, r.code, r.keyword, r.format, r.channel, r.material, r.info && r.info.details && r.info.details.scenario].join(' '); }
  const scrollToId = id => setTimeout(() => { const el = $(id); if (el && el.getBoundingClientRect) window.scrollTo({top: el.getBoundingClientRect().top + window.scrollY - 120, behavior: 'smooth'}); }, 30);

  // ---------- Топ-10: таблица с ключевыми показателями ----------
  // Место считается по выбранному показателю; «Доля» — какая часть всего показателя за период пришлась на материал.
  const TOP_METRICS = ['revenue', 'sales', 'valid', 'forms', 'registrations', 'reach', 'actions'];
  function topTable(id, units, opt) {
    opt = opt || {};
    const kind = opt.kind || 'mixed';
    const types = [...new Set(units.map(u => u.channel))].filter(Boolean);
    const typeSel = ui('top:type:' + id, '');
    const sel = typeSel ? typeSel.split('\u0001') : [];
    const list = sel.length ? units.filter(u => sel.indexOf(u.channel) >= 0) : units;
    const auto = [opt.def || 'revenue'].concat(TOP_METRICS).find(k => list.some(u => (u[k] || 0) > 0)) || opt.def || 'revenue';
    const metric = ui('top:' + id, auto);
    const top = list.filter(u => (u[metric] || 0) > 0).sort((a, b) => b[metric] - a[metric] || b.revenue - a.revenue || b.sales - a.sales || b.forms - a.forms).slice(0, C.TOP_N);
    const total = list.reduce((s, u) => s + (u[metric] || 0), 0);
    const mcols = kind === 'paid' ? ['forms', 'valid', 'validShare', 'sales', 'revenue', 'formToSale']
      : kind === 'organic' ? ['views', 'reach', 'registrations', 'forms', 'valid', 'sales', 'revenue']
      : ['reach', 'registrations', 'forms', 'valid', 'sales', 'revenue'];
    const label = {views: 'Просмотры', validShare: '% валидных', reach: 'Охват', registrations: 'Регистрации', forms: 'Анкеты', valid: 'Валидные', sales: 'Продажи', revenue: 'Сумма продаж', formToSale: 'Анкета → продажа'};
    const val = (u, k) => k === 'views' ? D.fmt(igViews(u), 'int') : k === 'validShare' ? (u.forms ? D.fmt(u.valid / u.forms, 'pct0') : '—') : M(k, u[k]);
    const head = `<tr><th>#</th><th class="sel-col"></th><th>Материал</th>${kind === 'mixed' ? '<th>Направление</th>' : '<th>Тип</th>'}${mcols.map(k => `<th class="num ${k === metric ? 'sorted' : ''}">${esc(label[k])}</th>`).join('')}<th class="num" title="Какая часть всего показателя «${esc(D.METRIC[metric].label.toLowerCase())}» за период пришлась на этот материал">Доля</th></tr>`;
    const body = top.map((u, i) => `<tr><td class="rank">${i + 1}</td><td>${selBox(u.key)}</td><td class="title-cell">${titleCell(u)}${u.pubDate ? `<span class="code">${D.dShort(u.pubDate)}${u.keyword ? ' · слово «' + esc(u.keyword) + '»' : ''}</span>` : ''}</td>
      <td>${kind === 'mixed' ? pill(u.direction, u.direction === 'Платный' ? u.channel : u.direction + ' · ' + u.channel) : `<span class="pill gray">${esc(u.channel)}</span>`}</td>
      ${mcols.map(k => `<td class="num ${k === metric ? 'hl' : ''}">${val(u, k)}</td>`).join('')}
      <td class="num share-cell"><span class="share-bar"><i style="width:${total ? Math.max(2, u[metric] / total * 100) : 0}%"></i></span>${total ? D.fmt(u[metric] / total, 'pct0') : '—'}</td></tr>`).join('');
    const chips = types.length > 1 ? `<div class="mini-chips"><span>Тип:</span><button type="button" class="${!sel.length ? 'active' : ''}" data-toptype="${id}|">Все</button>${types.map(c =>
      `<button type="button" class="${sel.indexOf(c) >= 0 ? 'active' : ''}" data-toptype="${id}|${esc(c)}">${esc(c)}</button>`).join('')}</div>` : '';
    return `<div class="panel" id="top-${id}"><div class="panel-head"><div><h2>${esc(opt.title || 'Топ-' + C.TOP_N)}</h2><p>${opt.text || ''} Место — по показателю «${esc(D.METRIC[metric].label.toLowerCase())}». «Доля» — сколько процентов всего показателя за период дал материал. Отметьте галочкой 2–4 материала, чтобы сравнить их.</p></div>
      <div class="panel-tools"><label>Место по <select data-ui="top:${id}">${TOP_METRICS.map(k => `<option value="${k}" ${k === metric ? 'selected' : ''}>${esc(D.METRIC[k].label.toLowerCase())}</option>`).join('')}</select></label></div></div>
      ${chips}${top.length ? `<div class="table-wrap short"><table class="top-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>` : '<div class="empty">За период по этому показателю пусто</div>'}</div>`;
  }

  // ================= Вкладка «Сводка» =================
  function renderSummary() {
    const db = S.db, rows = rowsNow(), t = D.sum(rows);
    const adsCost = rows.filter(r => r.unit.indexOf('ads:') === 0).reduce((s, r) => s + r.cost, 0);
    const periodRows = D.filter(db, {from: S.from, to: S.to, directions: null, channels: null});
    const dcAll = D.byDirChannel(db, periodRows), tAll = D.sum(periodRows);
    const unk = (D.byDirChannel(db, rows)['Не определено'] || {}).total || D.zero();
    const costsEmpty = /пусто/i.test(statusOf('Затраты'));
    let h = pageTitle('Сводка · ' + D.rangeLabel(S.from, S.to), 'Сколько вложили и сколько вернулось', `${esc(filterHeading())}. Все цифры считаются по выбранным фильтрам.`);
    h += `<div class="kpi-grid">` +
      kpi('Охват', M('reach', t.reach), 'публикации и показы рекламы') +
      kpi('Регистрации в бота', M('registrations', t.registrations), 'регистрация → анкета ' + M('regToForm', t.regToForm)) +
      kpi('Анкеты', M('forms', t.forms), 'цена анкеты (CPL) ' + M('cpl', t.cpl), 'strong-card') +
      kpi('Валидные анкеты', M('valid', t.valid), share(t.valid, t.forms) + ' от анкет · цена ' + M('cpValid', t.cpValid)) +
      kpi('Продажи', M('sales', t.sales), 'анкета → продажа ' + M('formToSale', t.formToSale)) +
      kpi('Сумма продаж', M('revenue', t.revenue), 'средний чек ' + (t.sales ? D.fmt(t.revenue / t.sales, 'money') : '—'), 'strong-card') +
      kpi('Затраты', M('cost', t.cost), 'реклама ' + D.fmt(adsCost, 'money') + (t.cost - adsCost ? ' · прочие ' + D.fmt(t.cost - adsCost, 'money') : '')) +
      kpi('ROMI', M('romi', t.romi), t.cost ? 'окупаемость ' + M('payback', t.payback) : 'затрат за период нет', t.romi === null ? '' : t.romi >= 0 ? 'profit-card' : 'loss-card') +
      `</div>`;
    h += planSummary();
    if (unk.forms) h += `<div class="alert"><strong>${M('forms', unk.forms)} ${plural(unk.forms, 'анкета', 'анкеты', 'анкет')} без источника (${share(unk.forms, t.forms)})</strong>
      <span>В amoCRM у сделки нет метки или кода, поэтому направление не определено.</span><button type="button" data-tab="quality">Подробнее</button></div>`;
    if (costsEmpty) h += `<div class="alert info"><strong>Затраты команды не внесены</strong><span>ROMI и окупаемость сейчас считаются только по рекламе. Зарплаты и подрядчиков можно внести прямо здесь, на вкладке «План и затраты».</span><button type="button" data-tab="plan">Внести затраты</button></div>`;

    // Направления: нажатие выбирает направление прямо на этой странице (можно несколько), вкладка открывается ссылкой в карточке.
    h += `<div class="panel"><div class="panel-head"><div><h2>Направления</h2><p>Нажмите на карточку, чтобы смотреть всю страницу только по этому направлению; можно выбрать несколько. Ещё раз — снять выбор. Подробности направления — по ссылке «Открыть вкладку».</p></div>
      ${S.dirs ? '<div class="panel-tools"><button type="button" class="btn" data-dir="">Показать все направления</button></div>' : ''}</div><div class="direction-grid">` +
      DIRS.map(d => {
        const x = (dcAll[d] || {}).total || D.derive(D.zero()), on = S.dirs && S.dirs.has(d), off = S.dirs && !on;
        return `<div class="direction-card ${DIR_CLASS[d]} ${on ? 'on' : ''} ${off ? 'off' : ''}" data-dir="${esc(d)}" role="button" tabindex="0"><header><span>${on ? '✓ ' : ''}${esc(d)}</span><b>${share(x.forms, tAll.forms)} анкет</b></header><dl>
          <dt>Регистрации</dt><dd>${M('registrations', x.registrations)}</dd><dt>Анкеты</dt><dd>${M('forms', x.forms)}</dd>
          <dt>Валидные</dt><dd>${M('valid', x.valid)}</dd><dt>Продажи</dt><dd>${M('sales', x.sales)}</dd>
          <dt>Сумма продаж</dt><dd>${M('revenue', x.revenue)}</dd><dt>Затраты</dt><dd>${M('cost', x.cost)}</dd><dt>CPL</dt><dd>${M('cpl', x.cpl)}</dd></dl>
          <button type="button" class="card-link" data-tab="${TAB_OF_DIR[d]}">${d === 'Не определено' ? 'Почему не определено →' : 'Открыть вкладку →'}</button></div>`;
      }).join('') + `</div></div>`;

    const steps = [['reach', 'Охват'], ['actions', 'Целевые действия'], ['registrations', 'Регистрации'], ['forms', 'Анкеты'], ['valid', 'Валидные'], ['sales', 'Продажи']];
    const funnel = steps.map((s, i) => {
      const prev = i ? t[steps[i - 1][0]] : 0, v = t[s[0]];
      const conv = i && prev && v <= prev ? D.fmt(v / prev, 'pct') + ' от прошлого шага' : i ? '&nbsp;' : 'начало воронки';
      return `<div class="funnel-step"><div><span>${esc(s[1])}</span><strong>${M(s[0], v)}</strong><small>${conv}</small></div></div>`;
    }).join('');
    const dc = D.byDirChannel(db, rows);
    const donutBy = t.revenue ? 'revenue' : 'forms';
    const parts = DIRS.map(d => [d, ((dc[d] || {}).total || {})[donutBy] || 0]).filter(p => p[1] > 0);
    const all = parts.reduce((s, p) => s + p[1], 0);
    let acc = 0;
    const grad = parts.map(p => { const a = acc / all * 360, b = (acc += p[1]) / all * 360; return `${DIR_COLOR[p[0]]} ${a}deg ${Math.max(a, b - 1)}deg, #fff ${Math.max(a, b - 1)}deg ${b}deg`; }).join(', ');
    h += `<div class="two-col"><div class="panel"><div class="panel-head"><div><h2>Путь до продажи</h2><p>От охвата до оплаты. Конверсия больше 100% не показывается: часть анкет приходит не через бота.</p></div></div><div class="funnel">${funnel}</div></div>
      <div class="panel"><div class="panel-head"><div><h2>${donutBy === 'revenue' ? 'Распределение выручки' : 'Распределение анкет'}</h2><p>Доля каждого направления.</p></div></div>
      <div class="attribution"><div class="donut" style="background:${all ? `conic-gradient(${grad})` : '#eef1f5'}"><span>${all ? (donutBy === 'revenue' ? D.fmtShort(all) : M(donutBy, all)) : '—'}</span><small>${donutBy === 'revenue' ? 'сумма продаж' : 'анкеты'}</small></div>
      <div class="legend-list">${parts.map(p => `<div class="legend-row"><i style="background:${DIR_COLOR[p[0]]}"></i><span>${esc(p[0])}</span><b>${M(donutBy, p[1])}</b><em>${D.fmt(p[1] / all, 'pct0')}</em></div>`).join('') || '<span class="muted">Нет данных</span>'}</div></div></div></div>`;

    h += dynamicsBlock('summary', rows);
    h += topTable('summary', unitRows(rows, {unknown: false}), {title: `Топ-${C.TOP_N} публикаций и креативов`, text: 'Самые результативные за период по всем выбранным направлениям.', kind: 'mixed'});
    return h;
  }

  // План на месяц коротко: идём в плане или отстаём, по каждой из четырёх цифр.
  function planSummary() {
    const db = S.db, month = S.from.slice(0, 7) === S.to.slice(0, 7) ? S.to.slice(0, 7) : db.maxDate.slice(0, 7);
    const plan = D.planFor(db, month);
    if (!plan.total) return `<div class="alert info"><strong>План на ${esc(D.monthLabel(month + '-01').toLowerCase())} не заполнен</strong>
      <span>План анкет, валидных, продаж и суммы вносится прямо в дашборде, на вкладке «План и затраты». Тогда здесь будет видно, идём ли в плане.</span><button type="button" data-tab="plan">Внести план</button></div>`;
    const fact = D.sum(D.filter(db, {from: month + '-01', to: D.monthEnd(month + '-01')}));
    const sts = D.PLAN_METRICS.map(k => D.planStatus(fact[k], plan.total[k], month, db.maxDate, k));
    const worst = sts.some(s => s.cls === 'bad') ? 'bad' : sts.some(s => s.cls === 'warn') ? 'warn' : sts.some(s => s.cls === 'ok') ? 'ok' : '';
    const head = worst === 'ok' ? 'Идём в плане' : worst === 'warn' ? 'Немного отстаём от плана' : worst === 'bad' ? 'Отстаём от плана' : 'План';
    return `<div class="panel plan-panel ${worst}"><div class="panel-head"><div><h2>${esc(head)} · ${esc(D.monthLabel(month + '-01').toLowerCase())}</h2><p>Весь месяц, все направления. Черта на полосе: где надо быть сегодня, чтобы выполнить план.</p></div>
      <div class="panel-tools"><button type="button" class="btn" data-tab="plan">Подробно и изменить план</button></div></div>
      <div class="plan-grid">${D.PLAN_METRICS.map(k => planCard(k, fact[k], plan.total[k], month)).join('')}</div></div>`;
  }
  function planProgress(fact, plan, month) {
    const today = S.db.maxDate, start = month + '-01', end = D.monthEnd(start);
    const exp = today < start ? 0 : today > end ? 1 : D.daysBetween(start, today) / D.daysBetween(start, end);
    const p = plan ? fact / plan : 0;
    const cls = p >= 1 ? 'done' : (today >= start && p < exp - 0.1) ? 'behind' : '';
    return {p, exp, cls, bar: `<div class="progress"><i class="${cls}" style="width:${Math.min(100, p * 100)}%"></i>${exp > 0 && exp < 1 ? `<u style="left:${exp * 100}%"></u>` : ''}</div>`};
  }
  function planCard(k, fact, plan, month) {
    const m = D.METRIC[k];
    if (plan === null || plan === undefined) return `<div class="plan-card"><span>${esc(m.label)}</span><strong>${M(k, fact)}</strong><small>плана нет</small></div>`;
    const pr = planProgress(fact, plan, month), fc = D.forecast(fact, month, S.db.maxDate), st = D.planStatus(fact, plan, month, S.db.maxDate, k);
    const left = plan - fact;
    return `<div class="plan-card"><span>${esc(m.label)} <i class="st ${st.cls}">${esc(st.text.split(':')[0])}</i></span><strong>${M(k, fact)} <em>из ${M(k, plan)}</em></strong>${pr.bar}
      <small>${left > 0 ? 'осталось ' + M(k, left) : 'план выполнен'} · ${D.fmt(pr.p, 'pct0')}</small>
      <small>${fc !== null && month >= S.db.maxDate.slice(0, 7) ? 'прогноз к концу месяца ' + M(k, fc) : '&nbsp;'}</small></div>`;
  }

  // ================= Вкладки «Органика» и «Работа с базой» =================
  function renderDirection() {
    const db = S.db, t0 = tab(), dir = t0.dir, rows = rowsNow(), t = D.sum(rows);
    const units = unitRows(rows);
    const hasCost = t.cost > 0;
    let h = pageTitle('Направление', dir, `${esc(D.rangeLabel(S.from, S.to))}. Публикации, входы в бота, анкеты и продажи${dir === 'Органика' ? ' из Instagram' : ' из базы (ТГ-канал, бот, почта, рассылки)'}.`);
    h += `<div class="kpi-grid">` +
      kpi('Публикации', M('publications', t.publications), 'вышло за период') +
      kpi('Охват', M('reach', t.reach), 'по опубликованным за период') +
      kpi('Целевые действия', M('actions', t.actions), 'переходы, ответы, клики') +
      kpi('Регистрации в бота', M('registrations', t.registrations), 'регистрация → анкета ' + M('regToForm', t.regToForm)) +
      kpi('Анкеты', M('forms', t.forms), hasCost ? 'CPL ' + M('cpl', t.cpl) : 'валидных ' + share(t.valid, t.forms), 'strong-card') +
      kpi('Валидные анкеты', M('valid', t.valid), share(t.valid, t.forms) + ' от анкет') +
      kpi('Продажи', M('sales', t.sales), 'анкета → продажа ' + M('formToSale', t.formToSale)) +
      kpi('Сумма продаж', M('revenue', t.revenue), hasCost ? 'затраты ' + M('cost', t.cost) + ' · ROMI ' + M('romi', t.romi) : 'затрат нет', 'strong-card') +
      `</div>`;
    if (dir === 'Органика') h += kanalAlert();
    h += channelsPanel(t0.id, dir);
    h += dynamicsBlock(t0.id, rows);
    h += topTable(t0.id, units.filter(u => !u.isUnknown), {title: `Топ-${C.TOP_N} ${dir === 'Органика' ? 'публикаций' : 'материалов'}`, text: 'Самые результативные за период.', kind: dir === 'Органика' ? 'organic' : 'base'});
    h += materialsPanel(t0.id, dir, units, t);
    if (dir === 'Органика') h += formatPanel(units) + igPanel(rows);
    return h;
  }

  // Каналы: все каналы направления видны всегда. Нажатие выбирает канал (можно несколько), остальные бледнеют, но не пропадают.
  function channelsPanel(id, dir) {
    const db = S.db;
    const rowsDir = D.filter(db, {from: S.from, to: S.to, directions: new Set([dir]), channels: null});
    const dc = D.byDirChannel(db, rowsDir)[dir] || {channels: {}};
    const sel = S.chans ? [...S.chans].filter(k => k.indexOf(dir + '|') === 0) : [];
    const chRows = Object.keys(dc.channels).map(c => Object.assign({channel: c, direction: dir, key: dir + '|' + c}, dc.channels[c]))
      .filter(r => D.BASE.some(k => r[k]) || sel.indexOf(r.key) >= 0);
    const hasCost = chRows.some(r => r.cost > 0);
    const chCols = [{key: 'channel', label: 'Канал', html: r => `<span class="chan-name">${sel.indexOf(r.key) >= 0 ? '☑' : '☐'} ${esc(r.channel)}</span>`},
      metricCol('publications'), metricCol('reach'), metricCol('registrations'), metricCol('forms'), metricCol('valid'), metricCol('sales'), metricCol('revenue')]
      .concat(hasCost ? [metricCol('cost'), metricCol('cpl', {label: 'CPL'})] : []);
    const shownRows = sel.length ? chRows.filter(r => sel.indexOf(r.key) >= 0) : chRows;
    const totalsNote = sel.length ? `Итог строкой ниже заголовка — по выбранным каналам (${sel.length}).` : 'Итог — по всем каналам.';
    return `<div class="panel"><div class="panel-head"><div><h2>Каналы</h2><p>Нажмите на строку канала, чтобы показать на странице только его; можно выбрать несколько. Невыбранные каналы остаются в списке. ${totalsNote}</p></div>
      <div class="panel-tools">${sel.length ? `<button type="button" class="btn" data-chan="">Все каналы</button>` : ''}${tableTools('ch-' + id)}</div></div>
      ${table('ch-' + id, chCols, chRows, {sort: 'forms', short: true, csvName: 'kanaly_' + id, totalsRows: sel.length ? shownRows : null,
        rowAttrs: r => `class="clickable chan-row-sel ${sel.indexOf(r.key) >= 0 ? 'sel' : sel.length ? 'dim' : ''}" data-chan="${esc(r.key)}" title="Нажмите, чтобы выбрать или снять канал"`})}</div>`;
  }

  // Все материалы направления: фильтры по типу, кодовому слову, формату; сколько строк показывать; итог сверху.
  function materialsPanel(id, dir, units, t) {
    const kwSel = ui('u:kw:' + id, ''), fmtSel = ui('u:fmt:' + id, ''), resOnly = ui('u:res:' + id, '') === '1';
    const kws = [...new Set(units.map(u => u.keyword).filter(Boolean))].sort();
    const fmts = [...new Set(units.map(u => u.format || 'Не указан'))].sort();
    let list = units;
    if (kwSel) list = list.filter(u => (u.keyword || '') === kwSel);
    if (fmtSel) list = list.filter(u => (u.format || 'Не указан') === fmtSel);
    if (resOnly) list = list.filter(u => u.registrations || u.forms || u.sales);
    const unitCost = units.some(u => u.cost > 0);
    const cols = [COL.pub, COL.chan, COL.title, COL.kw, COL.format]
      .concat(dir === 'Органика' ? [COL.views] : [])
      .concat([metricCol('reach', {tip: 'У рилсов и пробников здесь просмотры (как в рабочей таблице), у остальных публикаций охват'}), metricCol('actions', {label: 'Действия'}), metricCol('registrations'), metricCol('forms'), metricCol('valid'), metricCol('sales'), metricCol('revenue'),
        metricCol('regToForm', {label: 'Рег. → анкета'})])
      .concat(unitCost ? [metricCol('cost'), metricCol('cpl', {label: 'CPL'})] : []);
    const tid = 'u-' + id;
    const filtersOn = kwSel || fmtSel || resOnly;
    const chips = chanList().length > 1 ? `<div class="mini-chips channel-switch"><span>Тип:</span>${chanChips(true)}</div>` : '';
    return `<div class="panel" id="materials-${id}"><div class="panel-head"><div><h2>Все материалы</h2><p>Каждая строка — публикация (или своя ссылка) и что она принесла за период. Отфильтруйте по типу, кодовому слову или формату; сортировка — кликом по заголовку. Итог закреплён сверху. Нажмите на название, чтобы открыть карточку со сценарием и сравнением.</p></div>
      <div class="panel-tools">${tableTools(tid, {search: 'Название, код, слово или текст сценария'})}</div></div>
      ${chips}<div class="mini-filters">
        <label>Кодовое слово <select data-ui="u:kw:${id}"><option value="">все</option>${kws.map(k => `<option ${k === kwSel ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
        <label>Формат <select data-ui="u:fmt:${id}"><option value="">все</option>${fmts.map(k => `<option ${k === fmtSel ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" data-toggle="u:res:${id}" ${resOnly ? 'checked' : ''}> только с результатом</label>
        ${filtersOn ? `<button type="button" class="sb-link" data-clear="${id}">Сбросить фильтры таблицы</button>` : ''}
        <span class="muted small">Опубликовано за период: ${M('publications', t.publications)} · с анкетами: ${list.filter(u => u.forms > 0).length} · с продажами: ${list.filter(u => u.sales > 0).length}</span></div>
      ${table(tid, cols, list, {sort: 'revenue', tie: ['sales', 'forms', 'valid', 'registrations', 'reach', 'pubDate'], search: unitSearch, csvName: 'materialy_' + id, pageSize: 25, select: true})}</div>`;
  }

  // Слово «Канал» до 29.11 вело в бота воркшопа @Yeswebbot, входы с него не записывались.
  // С 29.11 оно ведёт в основного бота и подключено к таблице. Предупреждаем только про публикации до этой даты.
  const KANAL_FROM = '2026-11-29';
  function kanalPubs() {
    return Object.keys(S.db.units).map(k => Object.assign({key: k}, S.db.units[k]))
      .filter(u => u.direction === 'Органика' && u.date >= S.from && u.date <= S.to && u.date < KANAL_FROM && /^канал$/i.test(String(u.keyword || '').trim()));
  }
  function kanalAlert() {
    const n = kanalPubs().length;
    return n ? `<div class="alert info"><strong>${n} ${plural(n, 'публикация', 'публикации', 'публикаций')} на слово «Канал»</strong>
      <span>До 29.11 это слово вело в бота воркшопа, и входы с него в таблицу не записывались: охват виден, а результат за те дни нет. С 29.11 «Канал» подключён, новые входы, анкеты и продажи с этих публикаций считаются.</span><button type="button" data-tab="quality">Подробнее</button></div>` : '';
  }

  // Какой формат (из колонки «Формат» рабочей таблицы) приносит больше. Нажатие на формат показывает его публикации в «Всех материалах».
  function formatPanel(units) {
    const m = {};
    units.filter(u => !u.isUnknown && u.code).forEach(u => {
      const f = u.format || 'Не указан', x = m[f] || (m[f] = Object.assign({format: f, views: 0}, D.zero()));
      D.add(x, u); x.views += igViews(u) || 0;
    });
    const rows = Object.values(m).map(D.derive);
    if (rows.length < 2 && rows[0] && rows[0].format === 'Не указан') return '';
    const id = tab().id;
    const cols = [{key: 'format', label: 'Формат', html: r => `<button type="button" class="unit-link" data-fmt="${esc(r.format)}">${esc(r.format)}</button>`}, metricCol('publications'), {key: 'views', label: 'Просмотры', num: true, fmt: 'int', sum: true},
      metricCol('reach'), metricCol('registrations'), metricCol('forms'), metricCol('valid'), metricCol('sales'), metricCol('revenue'),
      {key: 'perK', label: 'Анкет на 1000 охвата', num: true, fmt: 'dec', noTotal: true, get: r => r.reach ? r.forms / r.reach * 1000 : null}];
    return `<div class="panel"><div class="panel-head"><div><h2>Форматы</h2><p>Что лучше работает: личное, польза, продающий и т. д. Нажмите на формат — в «Всех материалах» останутся только его публикации. Формат берётся из колонки «Формат» рабочей таблицы; где не заполнен, строка «Не указан».</p></div>
      <div class="panel-tools">${tableTools('fmt')}</div></div>${table('fmt', cols, rows, {sort: 'forms', tie: ['revenue', 'reach'], short: true, csvName: 'formaty',
        rowAttrs: r => `class="clickable ${ui('u:fmt:' + id, '') === r.format ? 'sel' : ''}" data-fmt="${esc(r.format)}"`})}</div>`;
  }

  // Аккаунт Instagram: график охвата аккаунта по дням и сколько публикаций вышло в этот день. Таблица свёрнута ниже.
  function igPanel(rows) {
    const list = S.db.igDaily.filter(r => r.date >= S.from && r.date <= S.to);
    if (!list.length) return '';
    const pubs = {}; (rows || []).forEach(r => { if (r.publications) pubs[r.date] = (pubs[r.date] || 0) + r.publications; });
    const withReach = list.filter(r => r.accountReach);
    const max = Math.max.apply(null, withReach.map(r => r.accountReach).concat([0]));
    const fol = list.filter(r => r.followers), first = fol[0], last = fol[fol.length - 1];
    const growth = list.reduce((s, r) => s + (r.growth || 0), 0);
    const avg = withReach.length ? withReach.reduce((s, r) => s + r.accountReach, 0) / withReach.length : null;
    const best = withReach.reduce((m, r) => !m || r.accountReach > m.accountReach ? r : m, null);
    const step = Math.ceil(list.length / 16);
    const bars = list.map(r => {
      const v = r.accountReach || 0, ht = max ? Math.max(1, v / max * 100) : 0, p = pubs[r.date] || 0;
      return `<div class="bar-item ${v ? '' : 'zero'}" data-tip-v="${esc(v ? 'охват ' + D.fmt(v, 'int') : 'охвата нет')}" data-tip-l="${esc(D.dShort(r.date) + ' ' + D.weekday(r.date) + (p ? ' · публикаций ' + p : '') + (r.followers ? ' · подписчиков ' + D.fmt(r.followers, 'int') : ''))}">
        ${p ? `<span class="pub-dot" style="bottom:calc(${ht}% + 4px)">${p}</span>` : ''}<div class="bar-rect ig" style="height:${ht}%"></div></div>`;
    }).join('');
    const cols = [{key: 'date', label: 'День', html: r => D.dShort(r.date) + ' ' + D.weekday(r.date)},
      {key: 'accountReach', label: 'Охват аккаунта', num: true, fmt: 'int', noTotal: true, tip: 'Уникальные люди за сутки по времени Meta (тихоокеанское). За сегодня Meta отдаёт цифру на следующий день'},
      {key: 'pubs', label: 'Публикаций', num: true, fmt: 'int', sum: true, get: r => pubs[r.date] || 0},
      {key: 'followers', label: 'Подписчики', num: true, fmt: 'int', noTotal: true}, {key: 'growth', label: 'Прирост', num: true, fmt: 'int', sum: true}];
    return `<div class="panel"><div class="panel-head"><div><h2>Аккаунт Instagram</h2><p>Как менялся охват всего аккаунта по дням (столбики) и сколько публикаций вышло в этот день (цифра над столбиком). Видно, после каких публикаций аккаунт растёт. Охват аккаунта не равен сумме охватов публикаций: один человек мог видеть несколько.</p></div></div>
      <div class="chart-summary"><div><span>Подписчики сейчас</span><strong>${last ? D.fmt(last.followers, 'int') : '—'}</strong></div>
        <div><span>Прирост за период</span><strong>${growth > 0 ? '+' : ''}${D.fmt(growth, 'int')}</strong></div>
        <div><span>Охват аккаунта в среднем за день</span><strong>${D.fmt(avg, 'int')}</strong></div>
        <div><span>Лучший день</span><strong>${best ? D.dShort(best.date) + ': ' + D.fmt(best.accountReach, 'int') : '—'}</strong></div></div>
      <div class="bars ig-bars ${list.length > 40 ? 'dense' : ''}">${bars}</div>
      <div class="bar-axis ${list.length > 40 ? 'dense' : ''}">${list.map((r, i) => `<span>${i % step === 0 ? D.dShort(r.date) : ''}</span>`).join('')}</div>
      <details class="more"><summary>Таблица по дням</summary><div class="panel-tools" style="margin:8px 0">${tableTools('ig')}</div>${table('ig', cols, list, {sort: 'date', short: true, csvName: 'instagram_po_dnyam'})}</details></div>`;
  }

  // ================= Вкладка «Платный трафик» =================
  function renderPaid() {
    const db = S.db, rows = rowsNow(), t = D.sum(rows);
    const ads = db.ads.filter(a => a.date >= S.from && a.date <= S.to);
    const usd = ads.reduce((s, a) => s + (a.spendUsd || 0), 0);
    const lastAds = db.ads.length ? db.ads[db.ads.length - 1].date : '';
    const ctr = t.reach ? t.actions / t.reach : null;
    let h = pageTitle('Платный трафик · ' + D.rangeLabel(S.from, S.to), 'Таргет: расходы, анкеты и продажи', `Расход, показы, клики и входы из таблицы таргетолога; анкеты и продажи по меткам в amoCRM.`);
    h += `<div class="kpi-grid">` +
      kpi('Расход', M('cost', t.cost), usd ? D.fmt(usd, 'usd') + ' по курсу месяца' : 'нет расхода за период', 'strong-card') +
      kpi('Показы', M('reach', t.reach), 'CTR ' + (ctr === null ? '—' : D.fmt(ctr, 'pct'))) +
      kpi('Клики', M('actions', t.actions), 'цена клика ' + (t.actions ? D.fmt(t.cost / t.actions, 'money') : '—')) +
      kpi('Входы в бота', M('registrations', t.registrations), 'цена входа ' + (t.registrations ? D.fmt(t.cost / t.registrations, 'money') : '—')) +
      kpi('Анкеты', M('forms', t.forms), 'CPL ' + M('cpl', t.cpl), 'strong-card') +
      kpi('Валидные анкеты', M('valid', t.valid), share(t.valid, t.forms) + ' · цена ' + M('cpValid', t.cpValid)) +
      kpi('Продажи', M('sales', t.sales), 'на ' + M('revenue', t.revenue)) +
      kpi('ROMI', M('romi', t.romi), t.cost ? 'окупаемость ' + M('payback', t.payback) : 'расхода нет', t.romi === null ? '' : t.romi >= 0 ? 'profit-card' : 'loss-card') +
      `</div>`;
    if (lastAds && D.daysBetween(lastAds, db.maxDate) > 2) h += `<div class="alert"><strong>Реклама в таблице таргетолога по ${D.dFull(lastAds)}</strong><span>Дни после этой даты без расхода, показов и кликов, пока таргетолог их не внесёт.</span></div>`;

    h += dynamicsBlock('paid', rows);
    const creatives = unitRows(rows).filter(u => !u.isAds);
    h += topTable('paid', creatives.filter(u => !u.isUnknown), {title: `Креативы по результату: топ-${C.TOP_N}`, text: 'По меткам в amoCRM: какой креатив привёл анкету и продажу.', kind: 'paid', def: 'forms'});

    const crCols = [{key: 'title', label: 'Креатив', cls: 'title-cell', html: titleCell, csv: r => r.title}, metricCol('forms'), metricCol('valid'),
      {key: 'validShare', label: '% валидных', num: true, fmt: 'pct', noTotal: true, get: r => r.forms ? r.valid / r.forms : null},
      metricCol('sales'), metricCol('revenue'), metricCol('formToSale', {label: 'Анкета → продажа'})];
    h += `<div class="panel"><div class="panel-head"><div><h2>Результат каждого креатива</h2><p>Анкеты и продажи по креативам за период. «Креатив не указан в метке»: в метке amo есть только группа объявлений. «Источник не определён»: платная сделка без метки. Отметьте 2–4 креатива галочкой, чтобы сравнить.</p></div>
      <div class="panel-tools">${tableTools('cr', {search: 'Креатив или группа'})}</div></div>
      ${table('cr', crCols, creatives, {sort: 'forms', tie: ['revenue', 'valid'], search: r => r.title, csvName: 'kreativy', pageSize: 25, select: true})}</div>`;

    // по дням: показатели «Платного» + доллары из таблицы таргетолога
    const days = D.byPeriod(rows, S.from, S.to, 'day');
    const usdBy = {}; ads.forEach(a => { usdBy[a.date] = a.spendUsd; });
    const dayRows = days.filter(b => D.BASE.some(k => b[k]) || usdBy[b.start]).map(b => Object.assign(b, {date: b.start, usd: usdBy[b.start] || 0}));
    const dCols = [{key: 'date', label: 'День', html: r => D.dShort(r.date) + ' ' + D.weekday(r.date)},
      {key: 'usd', label: 'Расход, $', num: true, fmt: 'usd', sum: true}, metricCol('cost', {label: 'Расход, ₸'}),
      metricCol('reach', {label: 'Показы'}), metricCol('actions', {label: 'Клики'}),
      {key: 'ctr', label: 'CTR', num: true, fmt: 'pct', noTotal: true, get: r => r.reach ? r.actions / r.reach : null},
      metricCol('registrations', {label: 'Входы в бота'}), metricCol('forms'), metricCol('valid'), metricCol('cpl', {label: 'CPL'}),
      metricCol('sales'), metricCol('revenue')];
    h += `<div class="panel"><div class="panel-head"><div><h2>Данные рекламы по дням</h2><p>Дни, где был расход или результат. Пустой расход в день с анкетами: таргетолог ещё не внёс этот день.</p></div><div class="panel-tools">${tableTools('ads')}</div></div>
      ${table('ads', dCols, dayRows, {sort: 'date', csvName: 'reklama_po_dnyam', pageSize: 25})}</div>`;
    h += `<p class="note">Что видно по рекламе: расход, показы, клики и входы в бота — из таблицы таргетолога по дням, без разбивки по креативам (поэтому цены анкеты по креативу нет). Анкеты и продажи привязаны к креативу по метке трафика в amoCRM. Расход в долларах переводится в тенге по среднему курсу месяца.</p>`;
    return h;
  }

  // ================= Динамика: график и таблица по дням / неделям / месяцам =================
  // Есть на «Сводке» и на вкладке каждого направления; считается по фильтрам этой вкладки.
  function dynamicsBlock(id, rows) {
    const db = S.db;
    const grain = ui('dyn:grain:' + id, D.daysBetween(S.from, S.to) > 120 ? 'week' : 'day');
    const metric = ui('dyn:metric:' + id, id === 'organic' || id === 'base' ? 'reach' : 'forms');
    const buckets = D.byPeriod(rows, S.from, S.to, grain);
    const ig = {}; db.igDaily.forEach(r => { ig[r.date] = r; });
    buckets.forEach(b => { b.date = b.start; if (grain === 'day' && ig[b.start] && (id === 'summary' || id === 'organic')) { b.accountReach = ig[b.start].accountReach; } });
    const vals = buckets.map(b => b[metric] === null || b[metric] === undefined ? 0 : b[metric]);
    const max = Math.max.apply(null, vals.concat([0]));
    const tot = D.sum(rows);
    const unitName = grain === 'day' ? 'день' : grain === 'week' ? 'неделю' : 'месяц';
    const best = buckets.reduce((m, b) => (b[metric] || 0) > ((m && m[metric]) || 0) ? b : m, null);
    const step = Math.ceil(buckets.length / 16);
    const open = ui('dyn:open:' + id, '');
    const pubsOf = {};
    rows.forEach(r => { if (!r.publications || !r.unit) return; const b = D.bucketOf(r.date, grain); (pubsOf[b] = pubsOf[b] || {})[r.unit] = r.channel; });
    const pubTitle = k => (db.units[k] && db.units[k].title) || D.unitTitle(k);
    buckets.forEach(b => { b.pubs = Object.keys(pubsOf[b.start] || {}).map(k => ({key: k, channel: pubsOf[b.start][k], title: pubTitle(k)})); });

    let h = `<div class="panel" id="dyn-${id}"><div class="panel-head"><div><h2>Динамика</h2><p>Как менялся показатель за период. Нажмите на столбик или строку таблицы: откроются публикации этого ${grain === 'day' ? 'дня' : 'периода'} и что принесло результат.</p></div>
      <div class="panel-tools"><div class="seg">${[['day', 'Дни'], ['week', 'Недели'], ['month', 'Месяцы']].map(g => `<button type="button" data-seg="dyn:grain:${id}" data-val="${g[0]}" class="${g[0] === grain ? 'active' : ''}">${g[1]}</button>`).join('')}</div>
      <label>Показатель <select data-ui="dyn:metric:${id}">${D.METRICS.map(m => `<option value="${m.key}" ${m.key === metric ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label></div></div>
      <div class="chart-summary"><div><span>${esc(D.METRIC[metric].label)} за период</span><strong>${M(metric, tot[metric])}</strong></div>
        ${D.METRIC[metric].fmt === 'int' || D.METRIC[metric].fmt === 'money' ? `<div><span>В среднем за ${unitName}</span><strong>${avgText(metric, buckets.length ? tot[metric] / buckets.length : 0)}</strong></div>` : ''}
        <div><span>${grain === 'week' ? 'Лучшая неделя' : grain === 'month' ? 'Лучший месяц' : 'Лучший день'}</span><strong>${best && best[metric] ? esc(D.periodLabel(best, grain)) + ': ' + M(metric, best[metric]) : '—'}</strong></div></div>
      <div class="bars ${buckets.length > 40 ? 'dense' : ''}">${buckets.map((b, i) => {
        const v = vals[i], ht = max ? Math.max(1, v / max * 100) : 0;
        return `<div class="bar-item ${v ? '' : 'zero'} ${b.start === open ? 'open' : ''}" data-day="${id}|${b.start}" data-tip-v="${esc(M(metric, b[metric]))}" data-tip-l="${esc(D.periodLabel(b, grain))}">
          ${b === best && v ? `<span class="bar-value" style="bottom:calc(${ht}% + 4px)">${esc(M(metric, v))}</span>` : ''}<div class="bar-rect" style="height:${ht}%"></div></div>`;
      }).join('')}</div>
      <div class="bar-axis ${buckets.length > 40 ? 'dense' : ''}">${buckets.map((b, i) => `<span>${i % step === 0 ? esc(grain === 'month' ? D.monthLabel(b.start).split(' ')[0].slice(0, 3) : D.dShort(b.from)) : ''}</span>`).join('')}</div>`;

    const pubCell = r => {
      if (!r.pubs.length) return '<span class="muted">—</span>';
      if (grain !== 'day') { const by = {}; r.pubs.forEach(p => { by[p.channel] = (by[p.channel] || 0) + 1; }); return esc(Object.keys(by).map(c => c + ' ' + by[c]).join(' · ')); }
      return r.pubs.slice(0, 3).map(p => `<div class="pub-line"><span class="pill gray">${esc(p.channel)}</span> <button type="button" class="unit-link" data-unit="${esc(p.key)}" title="${esc(p.title)}">${esc(p.title)}</button></div>`).join('') +
        (r.pubs.length > 3 ? `<span class="muted small">и ещё ${r.pubs.length - 3}</span>` : '');
    };
    const cols = [{key: 'date', label: grain === 'day' ? 'День' : grain === 'week' ? 'Неделя' : 'Месяц', html: r => `<b>${esc(D.periodLabel(r, grain))}</b> <span class="muted small">${r.start === open ? '▲' : '▼'}</span>`},
      {key: 'pubList', label: 'Что вышло', cls: 'pub-cell', get: r => r.pubs.map(p => p.channel + ': ' + p.title).join('; ') || null, html: pubCell},
      metricCol('publications'), metricCol('reach'), metricCol('actions', {label: 'Действия'}), metricCol('registrations'), metricCol('forms'), metricCol('valid'),
      metricCol('sales'), metricCol('revenue'), metricCol('cost'), metricCol('cpl', {label: 'CPL'})]
      .concat(grain === 'day' && (id === 'summary' || id === 'organic') ? [{key: 'accountReach', label: 'Охват аккаунта IG', num: true, fmt: 'int', noTotal: true, tip: 'Охват всего аккаунта Instagram за сутки (время Meta)'}] : []);
    const tid = 'dyn-' + id;
    h += `<details class="more" ${ui('dyn:table:' + id, '') === '1' || open ? 'open' : ''} data-details="dyn:table:${id}"><summary>Таблица по ${grain === 'day' ? 'дням' : grain === 'week' ? 'неделям' : 'месяцам'} (итог закреплён сверху)</summary>
      <div class="panel-tools" style="margin:8px 0">${tableTools(tid)}</div>
      ${table(tid, cols, buckets.filter(r => D.BASE.some(k => r[k]) || r.accountReach), {sort: 'date', csvName: 'dinamika_' + id + '_' + grain, empty: 'За период нет данных',
        rowAttrs: r => `class="clickable ${r.start === open ? 'open' : ''}" data-day="${id}|${r.start}"`,
        after: r => r.start === open ? `<tr class="details"><td colspan="${cols.length}">${periodDetails(r)}</td></tr>` : ''})}</details></div>`;
    return h;
  }
  // среднее меньше 10 показываем с одним знаком после запятой, иначе 0,4 анкеты в день превратится в «0»
  function avgText(k, v) { return D.METRIC[k].fmt === 'int' && v > 0 && v < 10 ? D.fmt(v, 'dec') : M(k, v); }
  function periodDetails(b) {
    const rows = D.filter(S.db, Object.assign(currentFilter(), {from: b.from, to: b.to}));
    const units = D.byUnit(S.db, rows);
    const pubs = units.filter(u => u.publications > 0).sort((a, c) => (a.pubDate || '').localeCompare(c.pubDate || ''));
    const res = units.filter(u => u.registrations || u.forms || u.sales).sort((a, c) => c.revenue - a.revenue || c.forms - a.forms || c.registrations - a.registrations);
    const line = u => `<div>${pill(u.direction, u.channel)} ${titleCell(u)} ${u.pubDate && b.from !== b.to ? `<span class="muted small">${D.dShort(u.pubDate)}</span>` : ''}
      <span class="muted small">${[u.reach ? 'охват ' + M('reach', u.reach) : '', u.registrations ? 'рег. ' + u.registrations : '', u.forms ? 'анкет ' + u.forms : '', u.valid ? 'валидных ' + u.valid : '', u.sales ? 'продаж ' + u.sales + ' на ' + M('revenue', u.revenue) : '', u.isAds && u.cost ? 'расход ' + M('cost', u.cost) : ''].filter(Boolean).join(' · ')}</span></div>`;
    return `<div class="half"><div><h3 class="small muted">ВЫШЛО (${pubs.length})</h3><div class="day-list">${pubs.map(line).join('') || '<span class="muted">Публикаций нет</span>'}</div></div>
      <div><h3 class="small muted">ПРИНЕСЛО РЕЗУЛЬТАТ (${res.length})</h3><div class="day-list">${res.map(line).join('') || '<span class="muted">Регистраций, анкет и продаж нет</span>'}</div></div></div>`;
  }

  // ================= Вкладка «План и затраты» =================
  // План и затраты вносятся прямо здесь (по коду правок) и записываются в листы «План» и «Затраты» таблицы.
  const PLAN_DIRS = ['Все', 'Органика', 'Платный', 'Работа с базой'];
  function canEdit() { return !!(S.db && S.db.editEnabled && S.editKey); }
  function renderPlan() {
    const db = S.db, today = db.maxDate;
    const months = [];
    for (let m = (db.since || db.minDate).slice(0, 7); m <= D.addDays(D.monthEnd(today), 1).slice(0, 7); m = D.addDays(D.monthEnd(m + '-01'), 1).slice(0, 7)) months.push(m);
    (db.plan || []).forEach(p => { if (p.month && months.indexOf(p.month) < 0) months.push(p.month); });
    months.sort();
    const month = ui('plan:month', today.slice(0, 7));
    const plan = D.planFor(db, month);
    const rows = D.filter(db, {from: month + '-01', to: D.monthEnd(month + '-01')});
    const total = D.sum(rows), dc = D.byDirChannel(db, rows);
    const edit = canEdit();
    const ownPlan = {}; (db.plan || []).filter(p => p.month === month && !p.channel).forEach(p => { ownPlan[p.direction] = p; });

    let h = pageTitle('План и затраты', 'План на месяц, факт и затраты', `План и затраты вносятся прямо здесь и сохраняются в таблицу. Факт считается за весь месяц сам.`);
    h += editBox();
    h += `<div class="panel"><div class="panel-head"><div><h2>${esc(D.monthLabel(month + '-01'))}</h2><p>${month === today.slice(0, 7) ? `Прошло ${D.daysBetween(month + '-01', today)} из ${D.daysBetween(month + '-01', D.monthEnd(month + '-01'))} дней. «В плане» — если факт не меньше, чем нужно к сегодняшнему дню при ровном темпе.` : month > today.slice(0, 7) ? 'Месяц ещё не начался.' : 'Месяц закончился.'}</p></div>
      <div class="panel-tools"><label>Месяц <select data-ui="plan:month">${months.map(m => `<option value="${m}" ${m === month ? 'selected' : ''}>${esc(D.monthLabel(m + '-01'))}</option>`).join('')}</select></label></div></div>`;
    h += `<div class="plan-grid">${D.PLAN_METRICS.map(k => planCard(k, total[k], plan.total ? plan.total[k] : null, month)).join('')}</div></div>`;

    // Таблица плана: строка «Все» и три направления. В режиме правки вместо цифр плана — поля ввода.
    const cell = (k, d) => {
      const f = d === 'Все' ? total[k] || 0 : (((dc[d] || {}).total || {})[k] || 0);
      const own = ownPlan[d] ? ownPlan[d][k] : null;
      const eff = d === 'Все' ? (plan.total ? plan.total[k] : null) : (plan.dirs[d] ? plan.dirs[d][k] : null);
      const st = D.planStatus(f, eff, month, today, k), pr = eff ? planProgress(f, eff, month) : null;
      const input = edit ? `<input class="plan-in" inputmode="numeric" data-plan="${esc(d)}|${k}" value="${own === null || own === undefined ? '' : Math.round(own)}" placeholder="${eff !== null && eff !== undefined && (own === null || own === undefined) ? 'сумма: ' + Math.round(eff) : 'план'}">` : '';
      return `<td><div class="plan-cell"><b>${M(k, f)}</b> <span class="muted">${eff !== null && eff !== undefined ? 'из ' + M(k, eff) + ' · ' + D.fmt(pr.p, 'pct0') : ''}</span>${pr ? pr.bar : ''}
        <small class="st ${st.cls}">${esc(st.text)}</small>${input}</div></td>`;
    };
    h += `<div class="panel"><div class="panel-head"><div><h2>План по направлениям</h2><p>${edit ? 'Впишите план и нажмите «Сохранить план». Пустое поле — плана нет. Если у «Все» плана нет, он считается как сумма направлений.' : 'Чтобы изменить план, введите код правок вверху страницы.'}</p></div>
      ${edit ? `<div class="panel-tools"><button type="button" class="btn primary" data-action="savePlan" ${S.busy ? 'disabled' : ''}>Сохранить план</button></div>` : ''}</div>
      <div class="table-wrap short"><table class="plan-table"><thead><tr><th>Направление</th>${D.PLAN_METRICS.map(k => `<th>${esc(D.METRIC[k].label)}</th>`).join('')}</tr></thead><tbody>
      ${PLAN_DIRS.map(d => `<tr class="dir-row"><td>${d === 'Все' ? '<b>Все направления</b>' : pill(d, d === 'Платный' ? 'Платный трафик' : d)}</td>${D.PLAN_METRICS.map(k => cell(k, d)).join('')}</tr>`).join('')}
      </tbody></table></div>${chanPlanTable(month, plan, dc)}</div>`;
    h += costsPanel(month);
    return h;
  }
  function editBox() {
    const db = S.db;
    if (!db.editEnabled) return `<div class="alert info"><strong>Правки из дашборда выключены</strong><span>Максим включает их в таблице: меню «Оцифровка → Код для правок в дашборде». Пока план и затраты видны, но менять их можно только в таблице (листы «План» и «Затраты»).</span><a href="${esc(db.sheetUrl || C.SHEET_URL)}" target="_blank" rel="noreferrer">Открыть таблицу ↗</a></div>`;
    if (!S.editKey) return `<div class="panel edit-box"><div><b>Чтобы вносить план и затраты, введите код правок</b><span class="muted small">Код один на команду, его даёт Максим. Он запомнится в этом браузере.</span></div>
      <form data-form="login"><input type="password" name="key" autocomplete="off" placeholder="Код правок"><button type="submit" class="btn primary" ${S.busy ? 'disabled' : ''}>Войти</button></form>${msgLine()}</div>`;
    return `<div class="panel edit-box ok"><div><b>Режим правки включён</b><span class="muted small">Изменения сохраняются в таблицу аналитики, цифры на дашборде обновятся через несколько секунд.</span></div>
      <button type="button" class="btn" data-action="logout">Выйти из режима правки</button>${msgLine()}</div>`;
  }
  const msgLine = () => S.msg ? `<p class="edit-msg ${S.msg.indexOf('✓') === 0 ? 'ok' : ''}">${esc(S.msg)}</p>` : '';
  // Планы по каналам (если внесены в таблице) — только просмотр.
  function chanPlanTable(month, plan, dc) {
    const keys = Object.keys(plan.chans); if (!keys.length) return '';
    return `<h3 class="small muted" style="margin:16px 0 6px">ПЛАН ПО КАНАЛАМ (вносится в таблице, лист «План»)</h3><div class="table-wrap short"><table><thead><tr><th>Канал</th>${D.PLAN_METRICS.map(k => `<th>${esc(D.METRIC[k].label)}</th>`).join('')}</tr></thead><tbody>
      ${keys.map(k => { const d = k.split('|')[0], c = k.split('|')[1], f = ((dc[d] || {}).channels || {})[c] || D.zero(), p = plan.chans[k];
        return `<tr><td>${pill(d, c)}</td>${D.PLAN_METRICS.map(m => { const st = D.planStatus(f[m] || 0, p[m], month, S.db.maxDate, m); return `<td><b>${M(m, f[m] || 0)}</b> <span class="muted">${p[m] != null ? 'из ' + M(m, p[m]) : ''}</span><small class="st ${st.cls}">${esc(st.text)}</small></td>`; }).join('')}</tr>`; }).join('')}</tbody></table></div>`;
  }
  // Затраты месяца: список строк листа «Затраты» и форма, чтобы добавить новую.
  function costsPanel(month) {
    const db = S.db, edit = canEdit(), rate = (db.rates || {})[month] || null;
    const list = (db.costs || []).filter(c => c.month === month);
    const inKzt = c => c.currency === '$' ? (rate ? c.amount * rate : null) : c.amount;
    const sumKzt = list.reduce((s, c) => s + (inKzt(c) || 0), 0);
    const dirs = ['Органика', 'Платный', 'Работа с базой'];
    const chOpts = d => (db.channelsByDir[d] || []).filter(c => c !== 'Общие расходы');
    const formDir = ui('cost:dir', 'Органика');
    return `<div class="panel" id="costs"><div class="panel-head"><div><h2>Затраты за ${esc(D.monthLabel(month + '-01').toLowerCase())}</h2><p>Зарплаты, подрядчики, сервисы — одной суммой за месяц. Сумма раскладывается по дням месяца поровну и попадает в ROMI, окупаемость и цену анкеты. Расход на рекламу вносить не нужно: он берётся из таблицы таргетолога.</p></div>
      <div class="panel-tools"><span class="muted">Итого: <b>${D.fmt(sumKzt, 'money')}</b>${list.some(c => c.currency === '$') ? ` (доллары по курсу ${rate ? D.fmt(rate, 'int') + ' ₸' : 'месяца'})` : ''}</span></div></div>
      <div class="table-wrap short"><table><thead><tr><th>Направление</th><th>Канал</th><th>Статья</th><th class="num">Сумма</th><th class="num">В тенге</th>${edit ? '<th></th>' : ''}</tr></thead><tbody>
      ${list.length ? list.map(c => `<tr><td>${pill(c.direction, c.direction)}</td><td>${esc(c.channel || 'всё направление')}</td><td>${esc(c.article)}</td><td class="num">${c.currency === '$' ? D.fmt(c.amount, 'usd') : D.fmt(c.amount, 'money')}</td><td class="num">${D.fmt(inKzt(c), 'money')}</td>
        ${edit ? `<td class="num"><button type="button" class="link-btn" data-action="delCost" data-row="${c.row}" data-article="${esc(c.article)}" data-amount="${c.amount}" ${S.busy ? 'disabled' : ''}>удалить</button></td>` : ''}</tr>`).join('')
        : `<tr><td colspan="${edit ? 6 : 5}" class="empty">За этот месяц затрат нет</td></tr>`}</tbody></table></div>
      ${edit ? `<form class="cost-form" data-form="cost"><select name="direction" data-ui="cost:dir">${dirs.map(d => `<option ${d === formDir ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
        <select name="channel"><option value="">всё направление</option>${chOpts(formDir).map(c => `<option>${esc(c)}</option>`).join('')}</select>
        <input name="article" placeholder="Статья: например, зарплата сторисмейкера" maxlength="120">
        <input name="amount" inputmode="decimal" placeholder="Сумма">
        <select name="currency"><option>₸</option><option>$</option></select>
        <button type="submit" class="btn primary" ${S.busy ? 'disabled' : ''}>Добавить</button></form>` : '<p class="note">Чтобы добавить или удалить затраты, введите код правок вверху страницы.</p>'}</div>`;
  }
  async function sendEdit(payload, okText) {
    S.busy = true; S.msg = 'Сохраняю…'; render();
    try {
      const r = await D.post(Object.assign({key: S.editKey}, payload));
      if (!r.ok) { S.msg = r.error || 'Не получилось сохранить'; if (/Неверный код/.test(S.msg)) { S.editKey = ''; store.set('dash-edit-key', ''); } return false; }
      S.msg = '✓ ' + okText;
      await reload(true);
      return true;
    } catch (e) { S.msg = 'Не получилось сохранить: ' + e.message; return false; }
    finally { S.busy = false; render(); }
  }

  // ================= Вкладка «Качество данных» =================
  function statusOf(name) { const s = (S.db.statuses || []).find(x => x.source === name); return s ? s.status || '' : ''; }
  // источник, который сейчас не обновляется (статус пишет скрипт таблицы: «нет доступа…», «ошибка…»)
  function brokenSources() { return ((S.db && S.db.statuses) || []).filter(x => /^(нет доступа|ошибка)/i.test(String(x.status || ''))); }
  function renderQuality() {
    const db = S.db, rows = rowsNow(), t = D.sum(rows), dc = D.byDirChannel(db, rows);
    const unk = (dc['Не определено'] || {}).total || D.zero();
    const units = Object.keys(db.units).map(k => Object.assign({key: k}, db.units[k]));
    const inPeriod = u => u.date && u.date >= S.from && u.date <= S.to;
    // ссылка нужна только публикациям Instagram: по ней подтягивается статистика (у Telegram и почты охват из рабочей таблицы)
    const noLink = units.filter(u => u.code && inPeriod(u) && !u.link && u.type !== 'Кодовое слово' && u.channel !== 'Сторис' && !/^ТГ|Почта/.test(u.channel || ''));
    const autoIg = units.filter(u => inPeriod(u) && /авто \(нет в рабочей таблице\)/.test(u.source || ''));
    const noScenario = units.filter(u => u.code && inPeriod(u) && u.direction === 'Органика' && /Рилс|Пробник/.test(u.channel || '') && !(u.details && u.details.scenario));
    const lastAds = db.ads.length ? db.ads[db.ads.length - 1].date : '';
    const adsLag = lastAds ? D.daysBetween(lastAds, db.maxDate) - 1 : null;
    const costsEmpty = /пусто/i.test(statusOf('Затраты'));
    const names = list => list.slice(0, 8).map(u => `<li><button type="button" class="unit-link" data-unit="${esc(u.key)}">${esc(u.title || u.key)}</button> <span class="muted">${esc(u.code || '')} ${u.date ? D.dShort(u.date) : ''}</span></li>`).join('') + (list.length > 8 ? `<li>и ещё ${list.length - 8}</li>` : '');
    const issue = (lvl, tag, title, text, extra) => `<div class="issue ${lvl}"><span>${tag}</span><h2>${title}</h2><p>${text}</p>${extra || ''}</div>`;

    let h = pageTitle('Качество данных', 'Что сейчас неточно и откуда цифры', `${esc(D.rangeLabel(S.from, S.to))}. Проверки пересчитываются при каждом открытии.`);
    h += `<div class="quality-grid">`;
    brokenSources().forEach(x => { h += issue('critical', 'ИСТОЧНИК', `${esc(x.source)} не обновляется`, `${esc(String(x.status).charAt(0).toUpperCase() + String(x.status).slice(1))}. Последняя попытка ${esc(x.updated)}. Остальные цифры обновляются как обычно; что делать, написано в ИНСТРУКЦИИ, раздел «Если сломалось».`); });
    h += unk.forms ? issue(unk.forms / (t.forms || 1) > 0.2 ? 'critical' : 'warning', 'АНКЕТЫ', `${M('forms', unk.forms)} ${plural(unk.forms, 'анкета', 'анкеты', 'анкет')} без источника (${share(unk.forms, t.forms)})`,
      'У сделки в amoCRM нет метки трафика и кода. Они входят в общий итог, но не попадают ни в одно направление.')
      : issue('ok', 'АНКЕТЫ', 'У всех анкет есть источник', 'За период нет анкет с неопределённым направлением.');
    const kp = kanalPubs();
    h += kp.length ? issue('info', 'КОДОВОЕ СЛОВО «КАНАЛ»', `${kp.length} ${plural(kp.length, 'публикация', 'публикации', 'публикаций')} на «Канал» до 29.11`,
      'До 29.11 слово «Канал» вело в бота воркшопа @Yeswebbot, и входы с него в таблицу не записывались, поэтому результат этих публикаций за те дни не виден. С 29.11 «Канал» ведёт в основного бота и подключён: под каждым постом своя автоматизация, новые входы считаются.', `<ul>${names(kp)}</ul>`) : '';
    h += costsEmpty ? issue('warning', 'ЗАТРАТЫ', 'Затраты команды не внесены', 'ROMI и окупаемость считаются только по рекламе. Зарплаты и подрядчиков вносят на вкладке «План и затраты».', '<button type="button" class="link-btn" data-tab="plan">Внести затраты →</button>')
      : issue('ok', 'ЗАТРАТЫ', 'Затраты внесены', esc(statusOf('Затраты')));
    h += adsLag !== null && adsLag > 1 ? issue('warning', 'РЕКЛАМА', `Таблица таргетолога по ${D.dFull(lastAds)}`, `Нет данных о расходе за ${adsLag} ${plural(adsLag, 'день', 'дня', 'дней')}: расход, показы и клики за эти дни пустые.`)
      : issue('ok', 'РЕКЛАМА', 'Реклама свежая', lastAds ? `Последний день в таблице таргетолога: ${D.dFull(lastAds)}.` : 'Данных о рекламе пока нет.');
    h += noLink.length ? issue('warning', 'ССЫЛКИ', `${noLink.length} ${plural(noLink.length, 'публикация', 'публикации', 'публикаций')} без ссылки`, 'Без ссылки на Instagram не подтягиваются охват и статистика. Добавьте ссылку в рабочую таблицу.', `<ul>${names(noLink)}</ul>`)
      : issue('ok', 'ССЫЛКИ', 'У публикаций есть ссылки', 'Все публикации Instagram за период связаны со ссылкой.');
    h += autoIg.length ? issue('info', 'INSTAGRAM', `${autoIg.length} ${plural(autoIg.length, 'публикация', 'публикации', 'публикаций')} нет в рабочей таблице`, 'Они пришли из Instagram автоматически и уже считаются. Чтобы добавить формат и сценарий, заведите их строку в рабочей таблице.', `<ul>${names(autoIg)}</ul>`)
      : issue('ok', 'INSTAGRAM', 'Все публикации Instagram есть в рабочей таблице', 'Авто-строк за период нет.');
    h += noScenario.length ? issue('info', 'СЦЕНАРИЙ', `${noScenario.length} ${plural(noScenario.length, 'рилс', 'рилса', 'рилсов')} без сценария`, 'Сценарий и описание берутся из рабочей таблицы (колонки «Сценарий видео» и «Описание поста») и видны в карточке и при сравнении.', `<ul>${names(noScenario)}</ul>`)
      : issue('ok', 'СЦЕНАРИЙ', 'Сценарии заполнены', 'У рилсов периода есть сценарий.');
    h += `</div>`;

    h += `<div class="panel"><div class="panel-head"><div><h2>Источники данных</h2><p>Таблица обновляется сама каждый час, бот и ChatPlace дополнительно каждые 5 минут.</p></div></div>
      <div class="table-wrap short"><table><thead><tr><th>Источник</th><th>Обновлено</th><th>Состояние</th></tr></thead><tbody>
      ${(db.statuses || []).map(s => `<tr><td><b>${esc(s.source)}</b></td><td class="nowrap">${esc(s.updated)}</td><td>${esc(s.status)}</td></tr>`).join('')}</tbody></table></div></div>`;

    h += `<div class="panel"><div class="panel-head"><div><h2>Как считаются цифры</h2></div></div><ul class="check-list">
      <li><b>Публикации и охват</b> ставятся на день публикации. Охват берётся из Instagram за всё время жизни публикации. У рилсов и пробников в «Охват» идут просмотры, как в рабочей таблице; настоящий охват виден в карточке. Подписок у рилсов Instagram не отдаёт.</li>
      <li><b>Регистрации</b>: вход в бота по ссылке с кодом. Повторный вход того же человека по той же ссылке не считается. Тестовые входы исключены.</li>
      <li><b>Анкеты</b> ставятся на день создания сделки в amoCRM, <b>продажи и сумма</b> на день оплаты. Направление и креатив по метке трафика или коду.</li>
      <li><b>Пробники</b>: рилсы, которых нет в ленте профиля (пробные). Отдельный канал в органике.</li>
      <li><b>Оценка в карточке</b> («работает хорошо», «средне», «без результата») сравнивает материал с другими материалами того же канала за тот же период: место по сумме продаж, продажам, валидным анкетам, анкетам и регистрациям.</li>
      <li><b>Охват аккаунта Instagram</b> за день считает Meta по своему (тихоокеанскому) времени, данные приходят с задержкой до 48 часов.</li>
      <li><b>Конверсия больше 100%</b> не показывается: часть анкет приходит не через бота (например, из рекламы сразу на сайт).</li>
      <li><b>Платный трафик</b>: расход из таблицы таргетолога по дням, без деления на креативы.</li></ul></div>`;
    return h;
  }

  // ================= Карточка материала и сравнение =================
  // Все строки фактов материала складываются, даже если часть результата пришла в другом направлении (например, повторный вход = база).
  function mergedUnits(from, to) {
    const db = S.db, m = {};
    D.filter(db, {from, to, directions: null, channels: null}).forEach(r => {
      if (!r.unit) return;
      const x = m[r.unit] || (m[r.unit] = Object.assign({key: r.unit, days: {}}, D.zero()));
      D.add(x, r);
      const d = x.days[r.date] || (x.days[r.date] = D.zero()); D.add(d, r);
    });
    return Object.values(m).map(x => {
      const u = db.units[x.key] || {};
      return D.derive(Object.assign(x, {title: u.title || D.unitTitle(x.key), direction: u.direction || '', channel: u.channel || '', code: u.code || '', pubDate: u.date || '',
        link: u.link || (u.instagram && u.instagram.link) || '', keyword: u.keyword || '', format: (u.details && u.details.format) || '', info: u,
        views: u.instagram ? u.instagram.views || 0 : 0, isAds: x.key.indexOf('ads:') === 0, isUnknown: x.key.indexOf('none:') === 0}));
    });
  }
  const RANK_KEYS = ['revenue', 'sales', 'valid', 'forms', 'registrations', 'reach'];
  const rankCmp = (a, b) => RANK_KEYS.reduce((r, k) => r || (b[k] || 0) - (a[k] || 0), 0);
  const per1000 = (a, b) => b ? a / b * 1000 : null;
  const times = r => r >= 10 ? D.fmt(r, 'int') : r.toFixed(1).replace('.', ',');
  const isPaid = u => u.direction === 'Платный';

  function cardScope() {
    const all = ui('card:scope', 'period') === 'all';
    return {all, from: all ? S.db.minDate : S.from, to: all ? S.db.maxDate : S.to, label: all ? 'за всё время' : 'за ' + D.rangeLabel(S.from, S.to)};
  }
  // Оценка: место среди материалов того же канала за тот же период + что сильнее и слабее среднего.
  function assess(me, peers) {
    const db = S.db, n = peers.length, sorted = peers.slice().sort(rankCmp), place = sorted.findIndex(p => p.key === me.key) + 1;
    const res = me.registrations + me.forms + me.sales > 0;
    const others = peers.filter(p => p.key !== me.key);
    const avg = k => others.length ? others.reduce((s, p) => s + (p[k] || 0), 0) / others.length : null; // в среднем у остальных материалов канала
    const age = me.pubDate ? D.daysBetween(me.pubDate, db.maxDate) - 1 : null;
    const reaches = peers.map(p => p.reach || 0).sort((a, b) => a - b), med = reaches.length ? reaches[Math.floor(reaches.length / 2)] : 0;
    let cls, title;
    if (!res && age !== null && age <= 3) { cls = 'gray'; title = 'Мало данных: вышло ' + (age <= 0 ? 'сегодня' : age + ' ' + plural(age, 'день', 'дня', 'дней') + ' назад'); }
    else if (!res) { cls = me.reach > med && me.reach > 0 ? 'bad' : 'gray'; title = me.reach > med && me.reach > 0 ? 'Охват есть, результата нет' : 'Без результата'; }
    else if (n < 2) { cls = 'mid'; title = 'Есть результат'; }
    else if (n >= 3 && place <= Math.max(1, Math.ceil(n * 0.2))) { cls = 'good'; title = place === 1 ? 'Лучший результат в канале' : 'В числе лучших'; }
    else if (n >= 3 && place > Math.ceil(n * 0.6)) { cls = 'warn'; title = 'Ниже среднего'; }
    else { cls = 'mid'; title = 'Средний результат'; }
    const why = [];
    const cmpLine = (k, label) => { const a = avg(k); if (a === null || (!a && !me[k])) return; const r = a ? me[k] / a : null;
      if (r === null) why.push(`${label}: ${M(k, me[k])}, у остальных в среднем 0`);
      else if (r >= 1.5) why.push(`${label} в ${times(r)} раза больше, чем в среднем у остальных (${M(k, me[k])} против ${M(k, a)})`);
      else if (r <= 0.5) why.push(r ? `${label} в ${times(1 / r)} раза меньше, чем в среднем у остальных (${M(k, me[k])} против ${M(k, a)})` : `${label}: 0, а в среднем у остальных ${M(k, a)}`); };
    (isPaid(me) ? [['forms', 'Анкет'], ['valid', 'Валидных'], ['sales', 'Продаж'], ['revenue', 'Сумма продаж']] : [['reach', 'Охват'], ['registrations', 'Регистраций'], ['forms', 'Анкет'], ['sales', 'Продаж']]).forEach(x => cmpLine(x[0], x[1]));
    if (!isPaid(me) && me.reach && others.length) {
      const sumR = others.reduce((s, p) => s + (p.reach || 0), 0), sumF = others.reduce((s, p) => s + (p.forms || 0), 0), sumG = others.reduce((s, p) => s + (p.registrations || 0), 0);
      const mine = per1000(me.registrations, me.reach), theirs = per1000(sumG, sumR);
      if (mine !== null && theirs) why.push(`Из 1000 охвата в бота приходят ${mine.toFixed(1).replace('.', ',')} человека (у остальных ${theirs.toFixed(1).replace('.', ',')})`);
      if (me.forms && sumF && sumR) why.push(`Анкет на 1000 охвата: ${per1000(me.forms, me.reach).toFixed(2).replace('.', ',')} (у остальных ${per1000(sumF, sumR).toFixed(2).replace('.', ',')})`);
    }
    const oF = others.reduce((s, p) => s + p.forms, 0);
    if (me.forms) why.push(`Валидных ${D.fmt(me.valid / me.forms, 'pct0')} от анкет` + (oF ? `, у остальных ${D.fmt(others.reduce((s, p) => s + p.valid, 0) / oF, 'pct0')}` : ''));
    return {cls, title, place, n, avg, why};
  }

  function renderCard() {
    const key = S.card, db = S.db; if (!key || !db) return;
    if (key === '__compare') { renderCompare(); return; }
    const u = db.units[key] || {}, sc = cardScope();
    const units = mergedUnits(sc.from, sc.to);
    const me = units.find(x => x.key === key) || D.derive(Object.assign({key, days: {}, title: u.title || D.unitTitle(key), direction: u.direction, channel: u.channel, code: u.code || '', pubDate: u.date || '', link: u.link || '', info: u, views: 0}, D.zero()));
    const peers = units.filter(x => x.channel === me.channel && x.direction === me.direction && !x.isAds && !x.isUnknown && (x.reach || x.registrations || x.forms || x.sales || x.publications) || x.key === key);
    const a = assess(me, peers);
    const link = safeUrl(me.link), ig = u.instagram, det = u.details || {};
    const paid = isPaid(me);
    const tiles = (paid ? ['forms', 'valid', 'sales', 'revenue', 'registrations'] : ['reach', 'actions', 'registrations', 'forms', 'valid', 'sales', 'revenue']).map(k => {
      const v = me[k] || 0, av = a.avg(k), r = av ? v / av : null; // av === null: сравнить не с чем
      const tag = r === null ? '' : r >= 1.2 ? `<em class="up">▲ в ${times(r)} раза выше среднего</em>` : r <= 0.8 ? `<em class="down">▼ ${r ? 'в ' + times(1 / r) + ' раза ниже среднего' : 'ноль, у других есть'}</em>` : '<em>около среднего</em>';
      return `<div class="tile"><span>${esc(k === 'reach' && /Рилс|Пробник/.test(me.channel) ? 'Просмотры' : D.METRIC[k].label.replace(' в бота', ''))}</span><b>${M(k, v)}</b>${tag}<small>${av === null ? 'сравнить не с чем' : 'в среднем у остальных ' + M(k, av)}</small></div>`;
    }).join('');
    const conv = [['Регистрации на 1000 охвата', per1000(me.registrations, me.reach), 'dec'], ['Регистрация → анкета', me.regToForm, 'pct'], ['Анкета → валидная', me.forms ? me.valid / me.forms : null, 'pct'], ['Анкета → продажа', me.formToSale, 'pct']]
      .filter(c => !(paid && c[0].indexOf('охвата') >= 0)).map(c => `<div><span>${esc(c[0])}</span><b>${c[1] === null || c[1] === undefined ? '—' : c[2] === 'dec' ? c[1].toFixed(1).replace('.', ',') : D.fmt(c[1], c[2])}</b></div>`).join('');
    const days = Object.keys(me.days || {}).sort();
    const dmax = Math.max.apply(null, days.map(d => Math.max(me.days[d].forms, me.days[d].registrations)).concat([0]));
    const chart = days.length ? `<div class="mini-chart">${days.slice(-45).map(d => { const x = me.days[d];
      return `<div class="mc-day" data-tip-v="${esc(D.dShort(d) + ' ' + D.weekday(d))}" data-tip-l="${esc([x.reach ? 'охват ' + D.fmt(x.reach, 'int') : '', 'рег. ' + x.registrations, 'анкет ' + x.forms, 'валидных ' + x.valid, x.sales ? 'продаж ' + x.sales + ' на ' + M('revenue', x.revenue) : ''].filter(Boolean).join(' · '))}">
        <i class="r" style="height:${dmax ? x.registrations / dmax * 100 : 0}%"></i><i class="f" style="height:${dmax ? x.forms / dmax * 100 : 0}%"></i>${x.sales ? '<b>₸</b>' : ''}</div>`; }).join('')}</div>
      <div class="mc-legend"><span><i class="r"></i>регистрации</span><span><i class="f"></i>анкеты</span><span><b>₸</b> день продажи</span><span class="muted">${esc(D.dShort(days[Math.max(0, days.length - 45)]))} — ${esc(D.dShort(days[days.length - 1]))}</span></div>` : '<p class="muted small">Результатов по дням нет.</p>';
    const text = (label, v) => v ? `<details class="text-box" ${v.length < 600 ? 'open' : ''}><summary>${esc(label)}</summary><div class="text-block">${esc(v)}</div></details>` : '';
    const scenario = det.scenario || '', descr = det.description || (ig && ig.caption) || '';
    let h = `<div class="card-top"><div>${pill(me.direction || 'Не определено', me.direction)} <span class="pill gray">${esc(me.channel || '')}</span>${ig && ig.kind === 'Пробник' ? ' <span class="pill gray">пробный рилс</span>' : ''}
        <h2>${esc(me.title)}</h2><span class="code">${esc([me.code, me.pubDate ? 'вышло ' + D.dFull(me.pubDate) + ' ' + D.weekday(me.pubDate) : '', u.keyword ? 'кодовое слово «' + u.keyword + '»' : '', det.format ? 'формат: ' + det.format : ''].filter(Boolean).join(' · '))}</span></div>
      <div class="card-actions">${link ? `<a class="btn primary" href="${esc(link)}" target="_blank" rel="noreferrer">${/instagram/.test(link) ? 'Открыть в Instagram ↗' : 'Открыть публикацию ↗'}</a>` : ''}
        <button type="button" class="btn" data-cmp-toggle="${esc(key)}">${S.cmp.has(key) ? '✓ В сравнении' : '+ Сравнить'}</button>
        <button type="button" class="btn" data-action="cardFull">${S.cardMode === 'full' ? 'Свернуть' : 'На весь экран'}</button></div></div>`;
    if (!link && (u.type === 'Кодовое слово' || /^none:/.test(key))) h += `<p class="note">У этой строки нет своей публикации: сюда попадают входы по кодовому слову из директа и с постов без своей автоматизации.</p>`;
    h += `<div class="seg scope-seg"><button type="button" data-seg="card:scope" data-val="period" class="${!sc.all ? 'active' : ''}">За период ${esc(D.rangeLabel(S.from, S.to))}</button><button type="button" data-seg="card:scope" data-val="all" class="${sc.all ? 'active' : ''}">За всё время</button></div>`;
    h += `<div class="verdict ${a.cls}"><div><b>${esc(a.title)}</b><span>${a.n > 1 ? `Место ${a.place} из ${a.n} среди «${esc(me.channel)}» ${esc(sc.label)}` : 'Сравнить пока не с чем: других материалов этого канала нет'}.
      Принесло: ${M('registrations', me.registrations)} ${plural(me.registrations, 'регистрацию', 'регистрации', 'регистраций')}, ${M('forms', me.forms)} ${plural(me.forms, 'анкету', 'анкеты', 'анкет')} (валидных ${M('valid', me.valid)}), ${M('sales', me.sales)} ${plural(me.sales, 'продажу', 'продажи', 'продаж')} на ${M('revenue', me.revenue)}.</span></div>
      ${a.why.length ? `<ul>${a.why.slice(0, 4).map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}</div>`;
    h += `<div class="tiles">${tiles}</div><div class="conv-row">${conv}</div>`;
    h += `<div class="card-cols"><div><h3>По дням</h3>${chart}</div><div><h3>Содержание</h3>${text('Сценарий', scenario) || '<p class="muted small">Сценария нет: он берётся из колонки «Сценарий видео» рабочей таблицы.</p>'}${text(det.description ? 'Описание поста' : 'Подпись в Instagram', descr)}</div></div>`;
    if (ig) {
      const st = (l, v) => `<div><span>${esc(l)}</span><b>${v === null || v === undefined ? '—' : D.fmt(v, 'int')}</b></div>`;
      h += `<h3>Instagram · за всё время публикации</h3><div class="stat-grid">${st('Просмотры', ig.views)}${st('Охват', ig.reach)}${st('Лайки', ig.likes)}${st('Комментарии', ig.comments)}${st('Сохранения', ig.saves)}${st('Репосты', ig.shares)}${st('Взаимодействия', ig.interactions)}
        ${ig.kind === 'Сторис' ? st('Ответы', ig.replies) + st('Кадров', ig.frames) : ''}${ig.kind === 'Рилс' || ig.kind === 'Пробник' ? '' : st('Подписки', ig.follows) + st('Переходы в профиль', ig.profileVisits)}
        ${ig.reach ? `<div><span>Вовлечённость (ER)</span><b>${D.fmt(ig.interactions / ig.reach, 'pct')}</b></div>` : ''}</div><p class="small muted">Обновлено ${esc(stamp(ig.updated))}.</p>`;
    }
    if (days.length) h += `<details class="more"><summary>Таблица по дням (${days.length})</summary><div class="table-wrap short"><table><thead><tr><th>День</th><th class="num">Охват</th><th class="num">Действия</th><th class="num">Рег.</th><th class="num">Анкеты</th><th class="num">Валидные</th><th class="num">Продажи</th><th class="num">Сумма</th></tr></thead><tbody>
      ${days.slice().reverse().map(d => { const f = me.days[d]; return `<tr><td>${D.dShort(d)} ${D.weekday(d)}</td><td class="num">${M('reach', f.reach)}</td><td class="num">${M('actions', f.actions)}</td><td class="num">${M('registrations', f.registrations)}</td><td class="num">${M('forms', f.forms)}</td><td class="num">${M('valid', f.valid)}</td><td class="num">${M('sales', f.sales)}</td><td class="num">${M('revenue', f.revenue)}</td></tr>`; }).join('')}</tbody></table></div></details>`;
    h += `<p class="small muted" style="margin-top:14px">Как считается оценка: материал сравнивается с другими материалами канала «${esc(me.channel)}» ${esc(sc.label)} — по сумме продаж, продажам, валидным анкетам, анкетам и регистрациям.</p>`;
    showDrawer(h);
  }

  // Сравнение 2–4 материалов: показатели рядом, лучший в строке выделен, сверху вывод — кто лучше и за счёт чего.
  function renderCompare() {
    const db = S.db, sc = cardScope(), keys = [...S.cmp].slice(0, 4);
    const units = mergedUnits(sc.from, sc.to);
    const list = keys.map(k => units.find(x => x.key === k) || D.derive(Object.assign({key: k, days: {}, title: (db.units[k] || {}).title || D.unitTitle(k), info: db.units[k] || {}, channel: (db.units[k] || {}).channel, direction: (db.units[k] || {}).direction, pubDate: (db.units[k] || {}).date || ''}, D.zero())));
    if (list.length < 2) { showDrawer(`<h2>Сравнение</h2><p class="muted">Отметьте галочкой хотя бы два материала в таблице «Топ-10» или «Все материалы».</p>`); return; }
    const rows = [
      ['Тип', u => esc(u.channel || '—'), null], ['Вышло', u => u.pubDate ? D.dFull(u.pubDate) : '—', null], ['Формат', u => esc(((u.info || {}).details || {}).format || '—'), null], ['Кодовое слово', u => esc((u.info || {}).keyword || '—'), null],
      ['Просмотры', u => D.fmt(u.views || null, 'int'), u => u.views || 0], ['Охват', u => M('reach', u.reach), u => u.reach], ['Целевые действия', u => M('actions', u.actions), u => u.actions],
      ['Регистрации', u => M('registrations', u.registrations), u => u.registrations], ['Анкеты', u => M('forms', u.forms), u => u.forms], ['Валидные', u => M('valid', u.valid), u => u.valid],
      ['% валидных', u => u.forms ? D.fmt(u.valid / u.forms, 'pct0') : '—', u => u.forms ? u.valid / u.forms : -1], ['Продажи', u => M('sales', u.sales), u => u.sales], ['Сумма продаж', u => M('revenue', u.revenue), u => u.revenue],
      ['Регистрации на 1000 охвата', u => u.reach ? per1000(u.registrations, u.reach).toFixed(1).replace('.', ',') : '—', u => u.reach ? per1000(u.registrations, u.reach) : -1],
      ['Регистрация → анкета', u => M('regToForm', u.regToForm), u => u.regToForm === null ? -1 : u.regToForm], ['Анкета → продажа', u => M('formToSale', u.formToSale), u => u.formToSale === null ? -1 : u.formToSale],
    ];
    const sorted = list.slice().sort(rankCmp), win = sorted[0], second = sorted[1];
    const reasons = [];
    const ratio = (k, a, b) => { const x = a[k] || 0, y = b[k] || 0; return y ? x / y : x ? Infinity : 1; };
    [['reach', 'охват'], ['registrations', 'регистраций'], ['forms', 'анкет'], ['valid', 'валидных'], ['sales', 'продаж'], ['revenue', 'сумма продаж']].forEach(x => {
      const r = ratio(x[0], win, second);
      if (r >= 1.3) reasons.push(`${x[1]} ${M(x[0], win[x[0]])} против ${M(x[0], second[x[0]])}${isFinite(r) ? ' (в ' + r.toFixed(1).replace('.', ',') + ' раза больше)' : ''}`);
    });
    const cw = per1000(win.registrations, win.reach), cs = per1000(second.registrations, second.reach);
    if (cw !== null && cs !== null && cw > cs * 1.3) reasons.push(`из 1000 охвата в бота приходят ${cw.toFixed(1).replace('.', ',')} человека против ${cs.toFixed(1).replace('.', ',')}: людей лучше цепляет призыв`);
    else if (win.reach > second.reach * 1.3 && cw !== null && cs !== null && cw <= cs) reasons.push('выигрывает за счёт охвата: доля пришедших в бота не выше');
    if (win.regToForm !== null && second.regToForm !== null && win.regToForm > second.regToForm * 1.3) reasons.push(`из бота в анкету доходят ${D.fmt(win.regToForm, 'pct0')} против ${D.fmt(second.regToForm, 'pct0')}`);
    const equal = rankCmp(win, second) === 0;
    let h = `<div class="card-top"><div><span class="pill gray">Сравнение · ${esc(sc.label)}</span><h2>Что сработало лучше</h2></div>
      <div class="card-actions"><button type="button" class="btn" data-action="cmpClear">Очистить сравнение</button><button type="button" class="btn" data-action="cardFull">${S.cardMode === 'full' ? 'Свернуть' : 'На весь экран'}</button></div></div>
      <div class="seg scope-seg"><button type="button" data-seg="card:scope" data-val="period" class="${!sc.all ? 'active' : ''}">За период ${esc(D.rangeLabel(S.from, S.to))}</button><button type="button" data-seg="card:scope" data-val="all" class="${sc.all ? 'active' : ''}">За всё время</button></div>`;
    h += `<div class="verdict ${equal ? 'mid' : 'good'}"><div><b>${equal ? 'Результат одинаковый' : 'Лучше сработал: ' + esc(win.title)}</b><span>${equal ? 'По продажам, анкетам и регистрациям материалы равны.' : 'Сравнение по сумме продаж, продажам, валидным анкетам, анкетам, регистрациям и охвату (именно в таком порядке важности).'}</span></div>
      ${!equal && reasons.length ? `<ul>${reasons.slice(0, 5).map(r => `<li>${esc(r.charAt(0).toUpperCase() + r.slice(1))}</li>`).join('')}</ul>` : ''}</div>`;
    h += `<div class="table-wrap short"><table class="cmp-table"><thead><tr><th></th>${list.map(u => `<th>${u === win && !equal ? '🏆 ' : ''}<button type="button" class="unit-link" data-unit="${esc(u.key)}">${esc(u.title)}</button> <button type="button" class="link-btn" data-cmp-toggle="${esc(u.key)}" title="Убрать из сравнения">×</button></th>`).join('')}</tr></thead><tbody>
      ${rows.map(r => { const vals = r[2] ? list.map(r[2]) : null, best = vals ? Math.max.apply(null, vals) : null;
        return `<tr><td class="muted">${esc(r[0])}</td>${list.map((u, i) => `<td class="${vals && best > 0 && vals[i] === best && vals.filter(v => v === best).length < list.length ? 'best' : ''}">${r[1](u)}</td>`).join('')}</tr>`; }).join('')}
      <tr><td class="muted">Сценарий</td>${list.map(u => { const s = ((u.info || {}).details || {}).scenario || ''; return `<td class="scn">${s ? esc(s.slice(0, 400)) + (s.length > 400 ? '…' : '') : '<span class="muted">нет</span>'}</td>`; }).join('')}</tr>
      </tbody></table></div><p class="small muted" style="margin-top:10px">Зелёным выделено лучшее значение в строке. Нажмите на название, чтобы открыть карточку материала.</p>`;
    showDrawer(h);
  }
  function showDrawer(html) {
    $('drawerBody').innerHTML = html;
    $('drawer').hidden = false;
    $('drawer').classList.toggle('full', S.cardMode === 'full');
  }
  function closeDrawer() { $('drawer').hidden = true; S.card = null; }
  function renderCmpBar() {
    const n = S.cmp.size, bar = $('cmpBar');
    if (!n) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.innerHTML = `<span>Для сравнения выбрано: <b>${n}</b>${n > 4 ? ' (сравниваются первые 4)' : ''}</span>
      <button type="button" class="btn primary" data-action="cmpOpen" ${n < 2 ? 'disabled title="Отметьте ещё хотя бы один"' : ''}>Сравнить</button><button type="button" class="btn" data-action="cmpClear">Очистить</button>`;
  }

  function stamp(v) {
    if (!v) return '—';
    if (/^\d{2}\.\d{2}\.\d{4}/.test(v)) return v;
    const d = new Date(v); if (isNaN(d)) return String(v);
    try { return new Intl.DateTimeFormat('ru-RU', {timeZone: S.db.timezone || 'Asia/Almaty', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'}).format(d).replace(',', ''); }
    catch (e) { return d.toLocaleString('ru-RU'); }
  }
  function plural(n, one, few, many) { n = Math.abs(Math.round(n)) % 100; const n1 = n % 10; return n > 10 && n < 20 ? many : n1 > 1 && n1 < 5 ? few : n1 === 1 ? one : many; }

  // ================= Адрес страницы (можно делиться ссылкой на вкладку и период) =================
  function writeHash() {
    const p = new URLSearchParams();
    if (S.preset) p.set('p', S.preset); else { p.set('from', S.from); p.set('to', S.to); }
    if (S.dirs) p.set('dir', [...S.dirs].join(','));
    if (S.chans) p.set('ch', [...S.chans].join(','));
    const h = '#' + S.tab + '?' + p.toString();
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  function readHash() {
    const raw = decodeURIComponent(location.hash.slice(1)), i = raw.indexOf('?');
    let id = i >= 0 ? raw.slice(0, i) : raw;
    const p = new URLSearchParams(i >= 0 ? raw.slice(i + 1) : '');
    if (id === 'dynamics') id = 'summary'; // отдельной вкладки больше нет, динамика на «Сводке»
    if (TABS.some(t => t.id === id)) S.tab = id;
    if (p.get('p')) S.preset = p.get('p');
    else if (p.get('from') && p.get('to')) { S.from = p.get('from'); S.to = p.get('to'); S.preset = ''; }
    if (p.get('dir')) S.dirs = new Set(p.get('dir').split(',').filter(d => DIRS.indexOf(d) >= 0));
    if (p.get('ch')) S.chans = new Set(p.get('ch').split(',').filter(Boolean));
    if (S.dirs && !S.dirs.size) S.dirs = null;
    if (S.chans && !S.chans.size) S.chans = null;
  }

  // ================= События =================
  function bindEvents() {
    document.addEventListener('click', e => {
      const el = e.target.closest('[data-tab],[data-preset],[data-dir],[data-chan],[data-unit],[data-sort],[data-csv],[data-seg],[data-day],[data-action],[data-psize],[data-toptype],[data-fmt],[data-clear],[data-cmp-toggle],#resetBtn,#reloadBtn,#drawerClose,#drawer');
      if (!el) return;
      if (el.id === 'drawer' && e.target !== el) return;
      if (el.id === 'drawer' || el.id === 'drawerClose') { closeDrawer(); return; }
      if (!S.db && !el.dataset.action && el.id !== 'reloadBtn') return;
      const inDrawer = !!el.closest('#drawer');
      if (el.dataset.unit !== undefined) { e.preventDefault(); S.card = el.dataset.unit; renderCard(); return; }
      if (el.dataset.cmpToggle !== undefined) { const k = el.dataset.cmpToggle; S.cmp.has(k) ? S.cmp.delete(k) : S.cmp.add(k); render(); return; }
      if (el.dataset.tab) { closeDrawer(); S.tab = el.dataset.tab; render(); window.scrollTo({top: 0}); return; }
      if (el.dataset.preset) { applyPreset(el.dataset.preset); render(); return; }
      if (el.dataset.dir !== undefined) { toggleDir(el.dataset.dir); render(); return; }
      if (el.dataset.chan !== undefined) { toggleChan(el.dataset.chan); render(); return; }
      if (el.dataset.sort) {
        const [id, key] = el.dataset.sort.split('|'), st = S.ui['t:' + id] || (S.ui['t:' + id] = {q: ''});
        if (st.sort === key) st.asc = !st.asc; else { st.sort = key; st.asc = false; }
        render(); return;
      }
      if (el.dataset.psize) { const [id, n] = el.dataset.psize.split('|'); (S.ui['t:' + id] || (S.ui['t:' + id] = {q: ''})).size = +n; render(); return; }
      if (el.dataset.toptype !== undefined) {
        const [id, c] = el.dataset.toptype.split('|'), k = 'top:type:' + id;
        const cur = ui(k, '') ? ui(k, '').split('\u0001') : [];
        S.ui[k] = !c ? '' : (cur.indexOf(c) >= 0 ? cur.filter(x => x !== c) : cur.concat([c])).join('\u0001');
        render(); return;
      }
      if (el.dataset.fmt !== undefined) { const id = tab().id, k = 'u:fmt:' + id; S.ui[k] = ui(k, '') === el.dataset.fmt ? '' : el.dataset.fmt; render(); scrollToId('materials-' + id); return; }
      if (el.dataset.clear) { ['u:kw:', 'u:fmt:', 'u:res:'].forEach(p => { S.ui[p + el.dataset.clear] = ''; }); render(); return; }
      if (el.dataset.csv) { downloadCsv(el.dataset.csv); return; }
      if (el.dataset.seg) { S.ui[el.dataset.seg] = el.dataset.val; inDrawer ? renderCard() : render(); return; }
      if (el.dataset.day) { const [id, d] = el.dataset.day.split('|'), k = 'dyn:open:' + id; S.ui[k] = ui(k, '') === d ? '' : d; render(); return; }
      const act = el.dataset.action;
      if (act === 'retry' || el.id === 'reloadBtn') { reload(el.id === 'reloadBtn'); return; }
      if (el.id === 'resetBtn' || act === 'reset') { S.dirs = null; S.chans = null; applyPreset(C.DEFAULT_PERIOD); Object.keys(S.ui).forEach(k => { if (k.indexOf('t:') === 0) S.ui[k].q = ''; if (/^(u:|top:type:)/.test(k)) S.ui[k] = ''; }); render(); return; }
      if (act === 'toFilters') { window.scrollTo({top: 0, behavior: 'smooth'}); return; }
      if (act === 'cmpOpen') { S.card = '__compare'; renderCard(); return; }
      if (act === 'cmpClear') { S.cmp.clear(); if (S.card === '__compare') closeDrawer(); render(); return; }
      if (act === 'cardFull') { S.cardMode = S.cardMode === 'full' ? null : 'full'; renderCard(); return; }
      if (act === 'logout') { S.editKey = ''; store.set('dash-edit-key', ''); S.msg = ''; render(); return; }
      if (act === 'savePlan') {
        const month = ui('plan:month', S.db.maxDate.slice(0, 7)), by = {};
        document.querySelectorAll('[data-plan]').forEach(inp => { const [d, k] = inp.dataset.plan.split('|'); (by[d] = by[d] || {direction: d, channel: ''})[k] = inp.value.trim(); });
        sendEdit({action: 'plan', month, rows: Object.values(by)}, 'План сохранён'); return;
      }
      if (act === 'delCost') {
        const month = ui('plan:month', S.db.maxDate.slice(0, 7));
        sendEdit({action: 'cost', op: 'del', month, row: +el.dataset.row, article: el.dataset.article, amount: +el.dataset.amount}, 'Строка затрат удалена'); return;
      }
    });
    document.addEventListener('submit', async e => {
      const f = e.target; if (!f.dataset || !f.dataset.form) return;
      e.preventDefault();
      const v = n => (f.elements[n] ? f.elements[n].value : '').trim();
      if (f.dataset.form === 'login') {
        const key = v('key'); if (!key) return;
        S.busy = true; S.msg = 'Проверяю код…'; render();
        try { const r = await D.post({action: 'check', key}); if (r.ok) { S.editKey = key; store.set('dash-edit-key', key); S.msg = '✓ Код верный, можно вносить план и затраты'; } else S.msg = r.error || 'Код не подошёл'; }
        catch (err) { S.msg = 'Не получилось проверить код: ' + err.message; }
        finally { S.busy = false; render(); }
        return;
      }
      if (f.dataset.form === 'cost') {
        const month = ui('plan:month', S.db.maxDate.slice(0, 7));
        if (!v('article') || !v('amount')) { S.msg = 'Заполните статью и сумму'; render(); return; }
        sendEdit({action: 'cost', op: 'add', month, direction: v('direction'), channel: v('channel'), article: v('article'), amount: v('amount'), currency: v('currency')}, 'Затраты добавлены');
      }
    });
    document.addEventListener('change', e => {
      const el = e.target;
      if (el.id === 'dateFrom' || el.id === 'dateTo') {
        if (!el.value) return;
        if (el.id === 'dateFrom') S.from = el.value; else S.to = el.value;
        S.preset = ''; clampPeriod(); render(); return;
      }
      if (el.dataset.cmp !== undefined) { const k = el.dataset.cmp; el.checked ? S.cmp.add(k) : S.cmp.delete(k); render(); return; } // render: та же галочка в других таблицах тоже отметится
      if (el.dataset.toggle) { S.ui[el.dataset.toggle] = el.checked ? '1' : ''; render(); return; }
      if (el.dataset.ui) { S.ui[el.dataset.ui] = el.value; render(); }
    });
    document.addEventListener('toggle', e => { const el = e.target; if (el.dataset && el.dataset.details) S.ui[el.dataset.details] = el.open ? '1' : ''; }, true);
    document.addEventListener('input', e => {
      const el = e.target;
      if (el.dataset.search) { const st = S.ui['t:' + el.dataset.search] || (S.ui['t:' + el.dataset.search] = {}); st.q = el.value; render(); }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeDrawer();
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('direction-card')) { e.preventDefault(); e.target.click(); }
    });
    // короткая полоса фильтров при прокрутке
    if ('IntersectionObserver' in window) new IntersectionObserver(es => { es.forEach(x => { $('stickyBar').classList.toggle('show', !x.isIntersecting && x.boundingClientRect.top < 0 && !$('filters').hidden); }); }, {rootMargin: '-60px 0px 0px 0px'}).observe($('filters'));
    // подсказка над столбиками
    const tip = document.createElement('div'); tip.className = 'tooltip'; tip.hidden = true; document.body.appendChild(tip);
    document.addEventListener('mousemove', e => {
      const el = e.target.closest && e.target.closest('[data-tip-v]');
      if (!el) { tip.hidden = true; return; }
      tip.replaceChildren();
      const b = document.createElement('b'); b.textContent = el.dataset.tipV;
      const s = document.createElement('span'); s.textContent = el.dataset.tipL;
      tip.append(b, s); tip.hidden = false;
      const x = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
      tip.style.left = x + 'px'; tip.style.top = (e.clientY - tip.offsetHeight - 10) + 'px';
    });
    window.addEventListener('hashchange', () => { readHash(); if (S.db) { if (S.preset) applyPreset(S.preset); render(); } });
  }

  document.addEventListener('DOMContentLoaded', start);
})();
