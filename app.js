/* Acquisition funnel dashboard. Plain JS + SVG, no libraries. Data: window.FUNNEL_DATA (synthetic). */
(function () {
  'use strict';
  const D = window.FUNNEL_DATA;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const nf = new Intl.NumberFormat('en-GB');
  const pct = (x, d = 1) => (x == null || isNaN(x) ? '–' : (x * 100).toFixed(d) + '%');
  const START = new Date(D.start + 'T00:00:00');
  const AS_OF_DAY = Math.round((new Date(D.asOf) - START) / 86400000);   // install-day index of the snapshot
  const STAGES = D.stages;
  const COHORT_DAYS = [1, 3, 7, 14, 30];
  const $ = (id) => document.getElementById(id);

  // ---------- helpers ----------
  function el(name, attrs, parent) {
    const n = document.createElementNS(SVGNS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function text(parent, x, y, str, attrs) {
    const t = el('text', Object.assign({ x, y }, attrs || {}), parent);
    t.textContent = str;
    return t;
  }
  function dayLabel(dayIndex) {
    const d = new Date(START.getTime() + dayIndex * 86400000);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  // bar with 4px rounded data-end and a square base (horizontal: grows right; vertical: grows up)
  function hbarPath(x, y, w, h) {
    const r = Math.min(4, w / 2, h / 2);
    if (w <= 0) return '';
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }
  function vbarPath(x, yBase, w, h) {
    const r = Math.min(4, w / 2, h / 2);
    if (h <= 0) return '';
    const y = yBase - h;
    return `M${x},${yBase}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${yBase}Z`;
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function median(a) {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // ---------- tooltip ----------
  const tip = $('tip');
  function showTip(evt, value, label, rows) {
    tip.replaceChildren();
    const v = document.createElement('div'); v.className = 'tv'; v.textContent = value; tip.appendChild(v);
    const l = document.createElement('div'); l.className = 'tl'; l.textContent = label; tip.appendChild(l);
    (rows || []).forEach(([k, val]) => {
      const r = document.createElement('div'); r.className = 'row';
      const a = document.createElement('span'); a.className = 'tl'; a.textContent = k;
      const b = document.createElement('span'); b.textContent = val;
      r.append(a, b); tip.appendChild(r);
    });
    tip.style.display = 'block';
    let x, y;
    if (evt.type === 'focus') {
      const bb = evt.target.getBoundingClientRect(); x = bb.right; y = bb.top;
    } else { x = evt.clientX; y = evt.clientY; }
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(window.innerWidth - tw - 8, x + 14) + 'px';
    tip.style.top = Math.max(8, Math.min(window.innerHeight - th - 8, y - th - 10)) + 'px';
  }
  function hideTip() { tip.style.display = 'none'; }
  function hit(parent, attrs, tipFn, mark) {
    const h = el('rect', Object.assign({ class: 'hit', tabindex: 0 }, attrs), parent);
    const show = (e) => { const t = tipFn(); showTip(e, t[0], t[1], t[2]); if (mark) mark.style.opacity = 0.72; };
    const hide = () => { hideTip(); if (mark) mark.style.opacity = ''; };
    h.addEventListener('pointermove', show);
    h.addEventListener('focus', show);
    h.addEventListener('pointerleave', hide);
    h.addEventListener('blur', hide);
    h.setAttribute('aria-label', tipFn().flat(2).join(' '));
    return h;
  }

  // ---------- tables ----------
  function table(container, head, rows) {
    const t = document.createElement('table');
    const tr = document.createElement('tr');
    head.forEach((h) => { const th = document.createElement('th'); th.textContent = h; tr.appendChild(th); });
    const thead = document.createElement('thead'); thead.appendChild(tr); t.appendChild(thead);
    const tb = document.createElement('tbody');
    rows.forEach((r) => {
      const row = document.createElement('tr');
      r.forEach((c) => { const td = document.createElement('td'); td.textContent = c; row.appendChild(td); });
      tb.appendChild(row);
    });
    t.appendChild(tb);
    container.replaceChildren(t);
  }
  document.querySelectorAll('.table-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.card');
      const tw = card.querySelector('.table-wrap'), ch = card.querySelector('.chart'), lg = card.querySelector('.legend');
      const showTable = tw.hidden;
      tw.hidden = !showTable; ch.hidden = showTable; if (lg) lg.hidden = showTable;
      btn.textContent = showTable ? 'Show chart' : 'Show table';
    });
  });

  // ---------- filters ----------
  const fChannel = $('f-channel'), fPlatform = $('f-platform');
  [['all', 'All channels']].concat(D.channels.map((c, i) => [String(i), c])).forEach(([v, t]) => fChannel.add(new Option(t, v)));
  [['all', 'All platforms']].concat(D.platforms.map((p, i) => [String(i), p])).forEach(([v, t]) => fPlatform.add(new Option(t, v)));
  ['f-period', 'f-window', 'f-channel', 'f-platform'].forEach((id) => $(id).addEventListener('change', render));

  function state() {
    const period = $('f-period').value;
    return {
      fromDay: period === 'all' ? 0 : AS_OF_DAY - Number(period),
      win: Number($('f-window').value),
      channel: fChannel.value === 'all' ? null : Number(fChannel.value),
      platform: fPlatform.value === 'all' ? null : Number(fPlatform.value),
    };
  }
  // user row: [installDay, channel, platform, hSignUp, hKycSubmitted, hKycVerified, hFirstTransfer]
  const reached = (u, stage, win) => stage === 0 || (u[2 + stage] >= 0 && u[2 + stage] <= win * 24);
  const mature = (u, win) => u[0] + 1 + win <= AS_OF_DAY;

  // ---------- render ----------
  function render() {
    hideTip();
    const s = state();
    const inPeriod = D.users.filter((u) => u[0] >= s.fromDay && (s.platform == null || u[2] === s.platform));
    const scoped = inPeriod.filter((u) => s.channel == null || u[1] === s.channel);
    const cohort = scoped.filter((u) => mature(u, s.win));
    const counts = STAGES.map((_, i) => cohort.filter((u) => reached(u, i, s.win)).length);
    const converters = cohort.filter((u) => reached(u, 4, s.win));
    const med = median(converters.map((u) => u[6] / 24));
    const scopeName = [s.channel == null ? 'all channels' : D.channels[s.channel], s.platform == null ? 'all platforms' : D.platforms[s.platform]].join(', ');

    // headline
    $('hero-value').textContent = cohort.length ? pct(counts[4] / counts[0]) : '–';
    $('hero-label').textContent = cohort.length
      ? `of installs made a first transfer within ${s.win} days (${scopeName})`
      : `No installs in this period are ${s.win}+ days old yet. Choose a longer period or a shorter window.`;
    const tiles = [
      ['Installs counted', nf.format(counts[0])],
      ['Signed up', nf.format(counts[1])],
      ['KYC verified', nf.format(counts[3])],
      ['First transfers', nf.format(counts[4])],
      ['Median days to first transfer', med == null ? '–' : med.toFixed(1)],
    ];
    const tl = $('tiles'); tl.replaceChildren();
    tiles.forEach(([l, v]) => {
      const t = document.createElement('div'); t.className = 'tile';
      const a = document.createElement('div'); a.className = 'tile-label'; a.textContent = l;
      const b = document.createElement('div'); b.className = 'tile-value'; b.textContent = v;
      t.append(a, b); tl.appendChild(t);
    });

    renderFunnel(counts, s, cohort.length);
    renderChannels(inPeriod, s);
    renderHist(converters, s, med);
    renderCohort(scoped, s);
  }

  function renderFunnel(counts, s, n) {
    const box = $('funnel'); box.replaceChildren();
    const tw = $('card-funnel').querySelector('.table-wrap');
    $('funnel-sub').textContent = `Users reaching each stage within ${s.win} days of install, mature installs only. The label under each stage is its conversion from the stage before.`;
    if (!n) { box.innerHTML = '<div class="empty">No mature installs for this selection.</div>'; tw.replaceChildren(); return; }
    const W = box.clientWidth || 900, labelW = 170, rightPad = 70, rowH = 46, barH = 22;
    const H = STAGES.length * rowH + 8;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Funnel from install to first transfer' }, box);
    const plotW = W - labelW - rightPad;
    const x = (v) => (v / counts[0]) * plotW;
    el('line', { x1: labelW, x2: labelW, y1: 0, y2: H - 4, stroke: 'var(--axis)', 'stroke-width': 1 }, svg);
    STAGES.forEach((name, i) => {
      const y = i * rowH + 6;
      text(svg, 0, y + 10, name, { class: 'ink' });
      text(svg, 0, y + 27, i === 0 ? 'start of funnel' : `${pct(counts[i] / counts[i - 1])} of previous step`);
      const w = Math.max(1, x(counts[i]));
      const bar = el('path', { d: hbarPath(labelW, y, w, barH), fill: 'var(--series-1)', class: 'mark' }, svg);
      text(svg, labelW + w + 8, y + barH / 2 + 4, nf.format(counts[i]), { class: 'strong' });
      hit(svg, { x: labelW, y: y - 4, width: plotW + rightPad, height: barH + 8 }, () => [
        nf.format(counts[i]), name, [
          ['Share of installs', pct(counts[i] / counts[0])],
          ['From previous step', i ? pct(counts[i] / counts[i - 1]) : '–'],
          ['Dropped at this step', i ? nf.format(counts[i - 1] - counts[i]) : '–'],
        ]], bar);
    });
    table(tw, ['Stage', 'Users', 'Share of installs', 'From previous step', 'Dropped'],
      STAGES.map((nm, i) => [nm, nf.format(counts[i]), pct(counts[i] / counts[0]), i ? pct(counts[i] / counts[i - 1]) : '–', i ? nf.format(counts[i - 1] - counts[i]) : '–']));
  }

  function renderChannels(inPeriod, s) {
    const box = $('channel'); box.replaceChildren();
    const tw = $('card-channel').querySelector('.table-wrap');
    const cohort = inPeriod.filter((u) => mature(u, s.win));
    $('channel-sub').textContent = `Within ${s.win} days of install, mature installs only. Ranked; the dashed line is all channels combined.` +
      (s.channel != null ? ' The selected channel is highlighted.' : '');
    if (!cohort.length) { box.innerHTML = '<div class="empty">No mature installs for this selection.</div>'; tw.replaceChildren(); return; }
    const rows = D.channels.map((c, i) => {
      const us = cohort.filter((u) => u[1] === i);
      const conv = us.filter((u) => reached(u, 4, s.win)).length;
      return { i, name: c, n: us.length, conv, rate: us.length ? conv / us.length : 0 };
    }).sort((a, b) => b.rate - a.rate);
    const overall = rows.reduce((a, r) => a + r.conv, 0) / rows.reduce((a, r) => a + r.n, 0);
    const W = box.clientWidth || 520, labelW = 104, rightPad = 56, rowH = 38, barH = 20, top = 18;
    const H = top + rows.length * rowH + 24;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Install to first transfer rate by channel' }, box);
    const plotW = W - labelW - rightPad;
    const maxV = niceMax(Math.max(...rows.map((r) => r.rate), overall) * 1.05);
    const x = (v) => labelW + (v / maxV) * plotW;
    [0, 0.25, 0.5, 0.75, 1].forEach((f) => {
      const gx = labelW + f * plotW;
      el('line', { x1: gx, x2: gx, y1: top - 6, y2: H - 22, stroke: f === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }, svg);
      text(svg, gx, H - 6, pct(f * maxV, 0), { 'text-anchor': 'middle' });
    });
    rows.forEach((r, k) => {
      const y = top + k * rowH;
      const on = s.channel == null || s.channel === r.i;
      text(svg, labelW - 10, y + barH / 2 + 4, r.name, { 'text-anchor': 'end', class: on ? 'ink' : '' });
      const bar = el('path', { d: hbarPath(labelW, y, x(r.rate) - labelW, barH), fill: on ? 'var(--series-1)' : 'var(--muted-mark)', class: 'mark' }, svg);
      text(svg, x(r.rate) + 7, y + barH / 2 + 4, pct(r.rate), { class: on ? 'strong' : '' });
      hit(svg, { x: 0, y: y - 6, width: W, height: barH + 12 }, () => [pct(r.rate), r.name, [
        ['Installs counted', nf.format(r.n)], ['First transfers', nf.format(r.conv)], ['vs all channels', ((r.rate - overall) * 100).toFixed(1) + ' pts']]], bar);
    });
    const ox = x(overall);
    el('line', { x1: ox, x2: ox, y1: top - 10, y2: H - 22, stroke: 'var(--text-secondary)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, svg);
    text(svg, ox + 4, top - 8, `All channels ${pct(overall)}`, { class: 'ink' });
    table(tw, ['Channel', 'Installs counted', 'First transfers', 'Rate'], rows.map((r) => [r.name, nf.format(r.n), nf.format(r.conv), pct(r.rate)]).concat([['All channels', nf.format(rows.reduce((a, r) => a + r.n, 0)), nf.format(rows.reduce((a, r) => a + r.conv, 0)), pct(overall)]]));
  }

  function renderHist(converters, s, med) {
    const box = $('hist'); box.replaceChildren();
    const tw = $('card-hist').querySelector('.table-wrap');
    $('hist-sub').textContent = `Users who made a first transfer within ${s.win} days, by whole days since install. Day 0 is the install day itself.`;
    if (!converters.length) { box.innerHTML = '<div class="empty">No first transfers for this selection.</div>'; tw.replaceChildren(); return; }
    const bins = new Array(s.win + 1).fill(0);
    converters.forEach((u) => { bins[Math.min(s.win, Math.floor(u[6] / 24))]++; });
    if (bins[s.win] === 0) bins.pop();
    const W = box.clientWidth || 520, left = 44, right = 10, top = 22, plotH = 190, bottom = 42;
    const H = top + plotH + bottom;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Histogram of days to first transfer' }, box);
    const maxV = niceMax(Math.max(...bins));
    const plotW = W - left - right, band = plotW / bins.length, bw = Math.min(24, band - 2);
    const y = (v) => top + plotH - (v / maxV) * plotH;
    [0, 0.25, 0.5, 0.75, 1].forEach((f) => {
      const gy = top + plotH - f * plotH;
      el('line', { x1: left, x2: W - right, y1: gy, y2: gy, stroke: f === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }, svg);
      text(svg, left - 6, gy + 4, nf.format(Math.round(f * maxV)), { 'text-anchor': 'end' });
    });
    const step = bins.length > 16 ? 5 : bins.length > 8 ? 2 : 1;
    bins.forEach((v, d) => {
      const cx = left + d * band + band / 2;
      const bar = el('path', { d: vbarPath(cx - bw / 2, top + plotH, bw, (v / maxV) * plotH), fill: 'var(--series-1)', class: 'mark' }, svg);
      if (d % step === 0) text(svg, cx, top + plotH + 16, String(d), { 'text-anchor': 'middle' });
      hit(svg, { x: left + d * band, y: top, width: band, height: plotH }, () => [nf.format(v), d === 0 ? 'Install day' : `Day ${d} after install`, [['Share of first transfers', pct(v / converters.length)]]], bar);
    });
    text(svg, left + plotW / 2, H - 4, 'Days since install', { 'text-anchor': 'middle' });
    if (med != null) {
      const mx = left + (Math.min(med, bins.length - 0.001)) * band;
      el('line', { x1: mx, x2: mx, y1: top - 6, y2: top + plotH, stroke: 'var(--text-secondary)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, svg);
      const anchorEnd = mx > W - 140;
      text(svg, mx + (anchorEnd ? -4 : 4), top - 8, `Median ${med.toFixed(1)} days`, { class: 'ink', 'text-anchor': anchorEnd ? 'end' : 'start' });
    }
    table(tw, ['Days since install', 'First transfers', 'Share'], bins.map((v, d) => [String(d), nf.format(v), pct(v / converters.length)]));
  }

  function renderCohort(scoped, s) {
    const box = $('cohort'); box.replaceChildren();
    const tw = $('card-cohort').querySelector('.table-wrap');
    const firstWeek = Math.floor(s.fromDay / 7);
    const weeks = [];
    for (let w = Math.max(0, firstWeek); w < D.weeks; w++) {
      const us = scoped.filter((u) => Math.floor(u[0] / 7) === w);
      const cells = COHORT_DAYS.map((n) => {
        const isMature = (w + 1) * 7 + n <= AS_OF_DAY;
        const conv = us.filter((u) => u[6] >= 0 && u[6] <= n * 24).length;
        return { n, mature: isMature, rate: isMature && us.length ? conv / us.length : null, conv };
      });
      weeks.push({ w, label: dayLabel(w * 7), n: us.length, cells });
    }
    const thresholds = [0.05, 0.10, 0.15, 0.20, 0.25];   // bins: <5%, 5-10, 10-15, 15-20, 20-25, 25%+
    const fills = ['var(--seq-1)', 'var(--seq-1)', 'var(--seq-2)', 'var(--seq-3)', 'var(--seq-4)', 'var(--seq-5)'];
    const binOf = (r) => { let b = 0; while (b < thresholds.length && r >= thresholds[b]) b++; return b; };
    const W = box.clientWidth || 1100, top = 22, labelW = 64;
    const cols = weeks.length, gap = 2;
    const cw = Math.max(12, (W - labelW) / cols - gap), ch = 26;
    const H = top + COHORT_DAYS.length * (ch + gap) + 46;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Cohort maturity grid' }, box);
    COHORT_DAYS.forEach((n, r) => text(svg, labelW - 10, top + r * (ch + gap) + ch / 2 + 4, `By day ${n}`, { 'text-anchor': 'end' }));
    const every = cols > 14 ? 3 : 1;
    weeks.forEach((wk, c) => {
      const x = labelW + c * (cw + gap);
      if (c % every === 0) text(svg, x + cw / 2, H - 28, wk.label, { 'text-anchor': 'middle' });
      wk.cells.forEach((cell, r) => {
        const y = top + r * (ch + gap);
        const fill = cell.rate == null ? 'var(--immature)' : fills[binOf(cell.rate)];
        const cellMark = el('rect', { x, y, width: cw, height: ch, rx: 3, fill, class: 'mark' }, svg);
        hit(svg, { x, y, width: cw + gap, height: ch + gap }, () => cell.rate == null
          ? ['Not mature yet', `Week of ${wk.label}, by day ${cell.n}`, [['Installs', nf.format(wk.n)]]]
          : [pct(cell.rate), `Week of ${wk.label}, by day ${cell.n}`, [['Installs', nf.format(wk.n)], ['First transfers', nf.format(cell.conv)]]], cellMark);
      });
    });
    text(svg, labelW + (W - labelW) / 2, H - 4, 'Install week (starting Monday)', { 'text-anchor': 'middle' });
    text(svg, labelW, top - 8, 'Share of the install week with a first transfer', {});
    // legend
    const lg = $('cohort-legend'); lg.replaceChildren();
    const labels = ['under 10%', '10–15%', '15–20%', '20–25%', '25% or more'];
    [fills[1], fills[2], fills[3], fills[4], fills[5]].forEach((f, i) => {
      const s1 = document.createElement('span');
      const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = f;
      s1.append(sw, document.createTextNode(labels[i])); lg.appendChild(s1);
    });
    const s2 = document.createElement('span');
    const sw2 = document.createElement('span'); sw2.className = 'sw'; sw2.style.background = 'var(--immature)'; sw2.style.border = '1px solid var(--border)';
    s2.append(sw2, document.createTextNode('not mature yet')); lg.appendChild(s2);
    table(tw, ['Install week', 'Installs'].concat(COHORT_DAYS.map((n) => `By day ${n}`)),
      weeks.map((wk) => [wk.label, nf.format(wk.n)].concat(wk.cells.map((c) => (c.rate == null ? 'not mature' : pct(c.rate))))));
  }

  // ---------- theme ----------
  const themeBtn = $('theme');
  function isDark() {
    const t = document.documentElement.getAttribute('data-theme');
    return t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function syncThemeLabel() { themeBtn.textContent = isDark() ? 'Light mode' : 'Dark mode'; }
  themeBtn.addEventListener('click', () => { document.documentElement.setAttribute('data-theme', isDark() ? 'light' : 'dark'); syncThemeLabel(); });
  syncThemeLabel();

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 120); });
  render();
})();
