/* ---------- BRC Pulse 2.3.0: search, blocks, waiting payments, saved addresses, alerts, chain check ----------
   Everything here reads the same public helper servers and the hourly index the rest of the page uses.
   Saved names, alert choices and the theme stay in this browser (localStorage) and are never sent anywhere. */
const prefs = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const bookName = (a) => { const e = BOOK.list.find((x) => x.a === a); return e ? e.n : ''; };
const BOOK = { list: [], bal: new Map(), busy: false, at: -1 };
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
function loadBook() {
  const v = prefs.get('brc-pulse:book', []);
  BOOK.list = (Array.isArray(v) ? v : []).filter((x) => x && isAddr(x.a)).slice(0, 50).map((x) => ({ a: x.a, n: cleanName(x.n) }));
}
loadBook();
function saveFile(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// A cell that starts with = + - @ would run as a formula in a spreadsheet, so text cells get a leading quote.
const csv = (rows) => '\ufeff' + rows.map((r) => r.map((c) => (typeof c === 'number' ? String(c) : `"${String(c).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`)).join(',')).join('\r\n') + '\r\n';
const coins = (w) => Number((Number(w) / 1e8).toFixed(8));
const flash = (b, t) => { if (!b.dataset.l) b.dataset.l = b.textContent; b.textContent = t; clearTimeout(b._t); b._t = setTimeout(() => (b.textContent = b.dataset.l), 1600); };
async function copyText(b, t) { try { await navigator.clipboard.writeText(t); flash(b, 'Copied'); } catch { flash(b, "Couldn't copy"); } }

/* ---- theme ---- */
const THEMES = ['auto', 'light', 'dark'], THEME_SAY = { auto: 'Theme: same as your device', light: 'Theme: light', dark: 'Theme: dark' };
let theme = (() => { try { const t = localStorage.getItem('brcworks:theme'); return THEMES.includes(t) ? t : 'auto'; } catch { return 'auto'; } })();
function applyTheme() {
  if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
  const b = $('theme'); b.dataset.t = theme; b.title = THEME_SAY[theme]; b.setAttribute('aria-label', THEME_SAY[theme]);
}
applyTheme();
$('theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % 3]; try { theme === 'auto' ? localStorage.removeItem('brcworks:theme') : localStorage.setItem('brcworks:theme', theme); } catch {}
  applyTheme();
});

/* ---- the hourly index: holders, leaderboard, records, holders per day (tools/accounts.py top.json) ---- */
// A copy is built into the page, so it shows at once (and in a saved file); a fresher one is fetched every hour.
const TOPS = { d: null, busy: false, retryAt: 0 };
function useTops(d) {
  if (!d || !Array.isArray(d.top) || !d.miners || (TOPS.d && d.h <= TOPS.d.h)) return;
  d.top = d.top.filter((x) => isAddr(x[0]) && /^\d+$/.test(x[1])); TOPS.d = d;
  const by = new Map((d.days || []).map((x) => [x[0], x])); for (const x of DAYS) { const e = by.get(x.d); if (e) { x.holders = e[1]; x.active = e[2]; } }
  renderHolders(); renderRecords(); renderWeek(); if (S.valReady) { drawHistory(); if (typeof S.win === 'string') render(); }
}
async function loadTops() {
  if (TOPS.busy || Date.now() < TOPS.retryAt) return TOPS.d;
  TOPS.busy = true;
  try {
    const r = await fetch(`${ACCT_BASE}top.json`, { cache: 'no-cache' }); if (!r.ok) throw new Error();
    useTops(await r.json()); TOPS.retryAt = Date.now() + 3600e3;
  } catch {
    TOPS.retryAt = Date.now() + 30000; if (!TOPS.d) $('hold-note').textContent = "Couldn't load the list of holders. Pulse will try again by itself.";
  } finally { TOPS.busy = false; }
  return TOPS.d;
}
/* Who found the blocks in the chosen window: live for 6 and 24 hours, from the hourly index beyond that. */
function shareWindow() {
  if (typeof S.win === 'string') {
    const d = TOPS.d, b = d && d.miners[S.win];
    if (b) return { total: b.total, ranked: b.top.filter((x) => isAddr(x[0])), miners: b.miners, label: { 7: '7 days', 30: '30 days', all: 'since the first block' }[S.win], upTo: d.h };
    loadTops();
  }
  const w = windowOf(typeof S.win === 'number' ? S.win : DAY); return { ...w, miners: w.ranked.length, label: S.win === 6 * HOUR ? '6 hours' : '24 hours' };
}
let holdAll = false;
const rowName = (a) => (a === DEAD ? `<a class="who-link" href="#my=${a}">Burn address</a><span class="tag">Nobody can spend it</span>` : `${nameLink(a)}${LABELS[a] ? `<span class="tag pool">${LABELS[a].official ? 'BRC Works' : 'Pool'}</span>` : ''}`);
function renderHolders() {
  const d = TOPS.d; if (!d) return;
  const live = d.top.filter((x) => x[0] !== DEAD), dead = d.top.find((x) => x[0] === DEAD), circ = Number(BigInt(d.supply) - BigInt(dead ? dead[1] : 0));
  const sum = (n) => (100 * live.slice(0, n).reduce((s, x) => s + Number(x[1]), 0)) / circ;
  $('hold-n').textContent = fmt(d.hd - (dead ? 1 : 0)); $('hold-10').textContent = `${sum(10).toFixed(1)}%`; $('hold-50').textContent = `${sum(50).toFixed(1)}%`;
  const bands = d.bands, names = ['Under 1', '1 to 10', '10 to 50', '50 to 100', '100 to 1,000', '1,000 to 10,000', '10,000 to 100,000', 'Over 100,000'];
  const deadBand = dead ? bands.reduce((k, b, i) => (Number(dead[1]) / 1e8 >= b[0] ? i : k), 0) : -1, ns = bands.map((b, i) => b[1] - (i === deadBand ? 1 : 0)), mx = Math.max(...ns);
  $('hold-bands').innerHTML = bands.map((b, i) => `<li><span>${names[i]} BRC</span><i aria-hidden="true"><b style="width:${(100 * ns[i]) / mx}%"></b></i><span class="n">${fmt(ns[i])}</span></li>`).join('');
  $('hold-list').innerHTML = live.slice(0, holdAll ? 99 : 10).map(([a, w], i) => `<li><span class="rk">${i + 1}</span><span class="nm">${rowName(a)}</span><span class="cnt">${brc(w, false)} BRC</span><span class="pct">${((100 * Number(w)) / circ).toFixed(1)}%</span></li>`).join('');
  $('hold-more').hidden = false; $('hold-more').textContent = holdAll ? 'Show 10' : 'Show 99';
  $('hold-note').textContent = `Share of all coins in circulation, burned coins left out. One person can have many addresses, and a pool's address holds its miners' coins. Counted through block ${fmt(d.h)}, updated hourly.`;
}
$('hold-more').addEventListener('click', () => { holdAll = !holdAll; renderHolders(); });
function renderRecords() {
  const r = TOPS.d && TOPS.d.rec; if (!r) return;
  for (const k in r) r[k] = r[k].map((v) => (isAddr(v) ? v : Number(v) || 0));
  const day = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }), blk = (h) => `<a href="#block=${h}">#${fmt(h)}</a>`;
  const best = DAYS.filter((d) => d.d >= '2026-07-22').reduce((a, d) => (!a || d.hr > a.hr ? d : a), null), busy = DAYS.reduce((a, d) => (!a || d.tx > a.tx ? d : a), null);
  const rows = [];
  if (r.wait) rows.push(['Longest wait for a block', duration(r.wait[0]), `${blk(r.wait[1])} · ${day(r.wait[2])}`]);
  if (r.streak) rows.push(['Most blocks in a row by one miner', fmt(r.streak[0]), `from ${blk(r.streak[1])} · ${nameLink(r.streak[3])}`]);
  if (r.tx) rows.push(['Most payments in one block', fmt(r.tx[0]), `${blk(r.tx[1])} · ${day(r.tx[2])}`]);
  if (r.move) rows.push([r.move[4] === DEAD ? 'Largest payment (a burn)' : 'Largest payment', `${brc(r.move[0], false)} BRC`, `${blk(r.move[1])} · ${day(r.move[2])}`]);
  if (busy) rows.push(['Busiest day', `${fmt(busy.tx)} payments`, day(Date.parse(busy.d + 'T12:00:00Z') / 1000)]);
  if (best) rows.push(['Highest daily hashrate', rate(best.hr, true), day(Date.parse(best.d + 'T12:00:00Z') / 1000)]);
  $('rec-list').innerHTML = rows.map(([a, b, c]) => `<li><span><b>${a}</b><small>${c}</small></span><span>${b}</span></li>`).join('');
}

/* ---- the last 7 full days against the 7 before, and the same as text to share ---- */
function weekStats() {
  const a = DAYS.slice(-7), b = DAYS.slice(-14, -7); if (a.length < 7 || b.length < 7) return null;
  const sum = (d, k) => d.reduce((s, x) => s + (x[k] || 0), 0), end = (d, k) => d[d.length - 1][k], pct = (x, y) => (y ? (100 * (x - y)) / y : 0);
  const w = [['Blocks found', fmt(sum(a, 'blocks')), pct(sum(a, 'blocks'), sum(b, 'blocks'))], ['Average hashrate', rate(sum(a, 'hr') / 7, true), pct(sum(a, 'hr'), sum(b, 'hr'))], ['Payments', fmt(sum(a, 'tx')), pct(sum(a, 'tx'), sum(b, 'tx'))]];
  if (end(a, 'holders') != null && end(b, 'holders') != null) { const n = end(a, 'holders') - end(b, 'holders'); w.push(['Addresses with BRC', fmt(end(a, 'holders')), null, `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n))}`]); }
  return { w, from: a[0].d, to: a[6].d };
}
const chg = (p) => (Math.abs(p) < 0.5 ? 'About the same' : `${p > 0 ? '+' : '−'}${Math.abs(p) >= 1000 ? fmt(Math.abs(p)) : Math.abs(p).toFixed(0)}%`);
const wkDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
function renderWeek() {
  const x = weekStats(); $('week').hidden = !x; if (!x) return;
  $('wk-p').textContent = `${wkDay(x.from)} to ${wkDay(x.to)}, compared with the 7 days before.`;
  $('wk').innerHTML = x.w.map(([k, v, p, d]) => `<div><span class="label">${k}</span><b>${v}</b><span class="wk-c ${(p ?? parseFloat(d.replace('−', '-'))) > 0.5 ? 'amt-in' : (p ?? parseFloat(d.replace('−', '-'))) < -0.5 ? 'amt-out' : ''}">${d || chg(p)}</span></div>`).join('');
}
$('wk-copy').addEventListener('click', () => {
  const x = weekStats(); if (!x) return; const day = windowOf(DAY), top = (100 * day.ranked[0][1]) / day.total;
  copyText($('wk-copy'), [`BrowserCoin, ${wkDay(x.from)} to ${wkDay(x.to)}`, ...x.w.map(([k, v, p, d]) => `${k}: ${v} (${d || chg(p).toLowerCase()})`), `Largest miner right now: ${top.toFixed(0)}% of blocks`, `Block ${fmt(last().h)}, ${fmt(HALVING - last().h)} to the first halving`, 'https://pb-hash.github.io/brc-pulse/'].join('\n'));
});

/* ---- one transaction, wherever it comes from ---- */
function parseOne(x) {   // a raw transaction in hex, as the helpers' waiting list gives it
  if (typeof x !== 'string' || x.length < 304 || x.length > 40000 || x.length % 2 || !/^[0-9a-f]+$/.test(x)) return null;
  try { const t = parseTxs('0'.repeat(296) + '00000001' + x)[0]; if (t.k === 'r' ? x.length < 320 : x.length !== (t.k === 't' ? 304 : 312)) return null; return t; } catch { return null; }
}
const kindSay = { t: 'Payment', l: 'Script lock', r: 'Script payout' };
const paid = (t) => (t.k === 'r' ? (t.amt > t.fee ? t.amt - t.fee : 0n) : t.amt);

/* ---- payments waiting for a block ---- */
const WAIT = { txs: null, at: 0, busy: false, first: new Map(), all: false };
async function loadWaiting() {
  if (S.mode !== 'live' || WAIT.busy || !['net', 'my', undefined].includes(document.body.dataset.view)) return;
  WAIT.busy = true;
  try {
    const d = await get(S.source, '/mempool', 10000), t = Date.now() / 1000, seen = new Map(), out = [];
    for (const x of (Array.isArray(d.txs) ? d.txs : []).slice(0, 3000)) { const p = parseOne(x); if (!p || seen.has(x)) continue; seen.set(x, WAIT.first.get(x) || t); out.push(p); }
    WAIT.first = seen; WAIT.txs = out.sort((a, b) => (b.fee > a.fee ? 1 : b.fee < a.fee ? -1 : 0)); WAIT.at = Date.now(); renderWaiting();
  } catch { WAIT.at = Date.now(); } finally { WAIT.busy = false; }
}
function renderWaiting() {
  const T = WAIT.txs; if (!T) return;
  const tot = T.reduce((s, t) => s + paid(t), 0n), last100 = S.blocks.slice(-100), empty = last100.filter((b) => !b.ntx).length;
  $('wt-n').textContent = fmt(T.length); $('wt-sum').innerHTML = brc(tot); $('wt-empty').textContent = `${empty} of 100`;
  $('wt-list').innerHTML = T.length ? T.slice(0, WAIT.all ? 60 : 5).map((t) => `<tr><td>${t.k === 'r' ? '<span class="muted">Script</span>' : nameLink(t.from)}</td><td>${t.to ? nameLink(t.to) : '<span class="muted">Script</span>'}</td><td class="r"><b>${brc(paid(t), false)}</b><small>fee ${brc(t.fee, false)}</small></td></tr>`).join('')
    : '<tr><td colspan="3" class="muted">Nothing is waiting. Every payment is in a block.</td></tr>';
  $('wt-more').hidden = T.length <= 5; $('wt-more').textContent = WAIT.all ? 'Show 5' : `Show ${Math.min(60, T.length)}`;
  $('wt-note').textContent = !T.length ? '' : empty > 50 ? 'Most recent blocks were mined without any payments in them, so a payment can wait several blocks. It is not lost.' : 'A payment is safe once it is in a block and a few more blocks follow it.';
  renderPending();
}
$('wt-more').addEventListener('click', () => { WAIT.all = !WAIT.all; renderWaiting(); });
function renderPending() {
  const A = M.addr, box = $('a-pending'); if (!A || !WAIT.txs) { box.hidden = true; return; }
  const mine = WAIT.txs.filter((t) => t.from === A || t.to === A); box.hidden = !mine.length; if (!mine.length) return;
  box.innerHTML = `<b>Waiting for a block</b><ul>${mine.slice(0, 8).map((t) => { const out = t.from === A; return `<li><span>${out ? 'Sending to' : 'Coming from'} ${(out ? t.to : t.from) ? nameLink(out ? t.to : t.from) : 'a script'}</span><span class="${out ? 'amt-out' : 'amt-in'}">${out ? '−' : '+'}${brc(paid(t), false)} BRC</span></li>`; }).join('')}</ul>`
    + (mine.length > 8 ? `<p class="fine">and ${fmt(mine.length - 8)} more</p>` : '') + '<p class="fine">Not in the balance yet. It counts once a miner puts it in a block.</p>';
}

/* ---- a block's own page: #block=123456 ---- */
const BV = { h: 0, tok: 0, all: false, d: null, p: 0, from: null };
async function showBlock(h, p = 0, want = null, find = null) {
  const tok = ++BV.tok; BV.h = h; BV.p = p; BV.want = want; BV.split = false; BV.all = false; BV.d = null; const tip = last().h;
  $('b-title').innerHTML = `<span class="h">#</span>${fmt(h)}`; $('b-prev').disabled = h <= 1; $('b-next').disabled = h >= tip;
  $('b-body').hidden = true; $('b-msg').hidden = false; $('b-msg').className = 'msg'; $('b-msg').textContent = 'Reading the block…'; document.title = `Block #${fmt(h)} · BRC Pulse`;
  try {
    const host = S.source, near = await blocksNear(host, h), at = (n) => near.find((x) => parseInt(x.slice(0, 8), 16) === n);
    let raw = at(h); if (tok !== BV.tok) return;
    if (!raw) throw new Error(h > tip ? `Block ${fmt(h)} hasn't been found yet. The chain is at ${fmt(tip)}.` : `The helper server didn't return block ${fmt(h)}. Try again in a moment.`);
    const blk = await readChainBlock(raw), txs = parseTxs(raw);
    if (find) { const hit = txs.flatMap((t, i) => ((t.to === find.a || t.from === find.a) && paid(t) === find.w ? [i + 1] : [])); if (hit.length === 1) BV.p = hit[0]; try { history.replaceState(null, '', `#block=${h}${BV.p ? `&p=${BV.p}` : ''}`); } catch { /* inside a viewer */ } }
    let before = at(h - 1); if (!before && h > 1) before = (await blocksNear(host, h - 1)).find((x) => parseInt(x.slice(0, 8), 16) === h - 1);
    if (tok !== BV.tok) return;
    BV.d = { h, raw, blk, txs, d: decode(raw), prev: raw.slice(8, 72), gap: before ? Math.max(0, blk.ts - decode(before).ts) : null };
    $('b-msg').hidden = true; $('b-body').hidden = false; $('b-agree').textContent = 'Asking the other helper servers…'; renderBlock();
    const up = (S.mode === 'live' ? S.helpers : await probe()).filter((x) => x.ok && x.height >= h), c = await confirmBlock({ host, all: up }, h, blk.id); if (tok !== BV.tok) return;
    $('b-agree').textContent = c.disagree ? 'Careful: another helper server has a different block here. The chain may be split at this point.' : c.ops > 1 ? `Yes, servers run by ${c.ops} different people have the same block` : 'Only one server could be asked';
    $('b-agree').className = c.disagree ? 'amt-out' : ''; if (c.disagree) { BV.split = true; renderBlock(); }
  } catch (e) { if (tok === BV.tok) { $('b-msg').hidden = false; $('b-msg').className = 'msg danger'; $('b-msg').textContent = /fetch|abort|HTTP|network|load failed/i.test(e.message) ? "Couldn't reach a helper server. Check your connection and try again." : e.message; } }
}
/* A payment link from BRC Mail can also say what was asked for (&to=address&amt=12.5), so the two can be compared here. */
const toUnits = (s) => { const [i, f = ''] = s.split('.'); return BigInt(i) * 100000000n + BigInt(f.padEnd(8, '0')); };
function wantLine(t) {
  const w = BV.want; if (!w || !t) return '';
  const got = paid(t), ask = toUnits(w.amt), who = t.to === w.to, fake = who ? null : lookalikeOf(w.to);
  const deep = Math.max(0, last().h - BV.h), sure = deep >= 10 && !BV.split, when = utc(BV.d.blk.ts);
  const say = !who ? 'This payment went to a different address than the one that asked.' : got < ask ? `This is less than what was asked for: ${brc(ask, false)} BRC.` : got > ask ? `It went to the address that asked, and it is more than the ${brc(ask, false)} BRC asked for.` : 'It matches: the right address and the right amount.';
  const more = BV.split ? 'Helper servers disagree about this block. Don\'t count on this payment yet.' : who && got >= ask && !sure ? `Not settled yet: ${fmt(deep)} of 10 blocks on top of it. Wait a little.` : '';
  return `<p class="want ${who && got >= ask && !BV.split ? (sure ? 'ok' : 'wait') : 'no'}">${say}</p>${more ? `<p class="want ${BV.split ? 'no' : 'wait'}">${more}</p>` : ''}<p class="fine"><b>Paid ${when}.</b> Is that after you asked? An older payment of the same amount looks the same.</p>${fake ? '<p class="want no">Careful: the address that asked imitates an official BRC Works address.</p>' : ''}<p class="fine">Compared with the address and amount in your link. Check they are the ones you agreed on.</p>`;
}
/* Has the payment that was asked for arrived? The newest one decides what is said at the top, and nothing is called
   settled until its block was read again and compared with the other helper servers. Anyone can make such a link, so
   the address is shown in full, its note is marked as a note, and without a time it only lists payments. */
const allOf = (w) => { w = BigInt(w); const f = (w % WEI).toString().padStart(8, '0').replace(/0+$/, ''); return (w / WEI).toLocaleString('en-US') + (f ? '.' + f : ''); };
async function checkHit(w, id, h, v) {
  w.chk[id] = 'busy'; let say = 'no';
  try {
    const raw = (await blocksNear(S.source, h)).find((x) => parseInt(x.slice(0, 8), 16) === h); if (!raw) throw new Error('missing');
    if (parseTxs(raw).some((t) => t.k === 't' && t.to === w.a && t.amt === v)) {
      const blk = await readChainBlock(raw), up = (S.mode === 'live' ? S.helpers : await probe()).filter((x) => x.ok && x.height >= h);
      const c = await confirmBlock({ host: S.source, all: up }, h, blk.id); say = c.disagree ? 'split' : c.ops > 1 ? 'ok' : 'one';
      if (say === 'one') setTimeout(() => { if (M.want === w) { delete w.chk[id]; renderWant(); } }, 30000); // ask again later
    }
  } catch { say = 'later'; setTimeout(() => { if (M.want === w) { delete w.chk[id]; renderWant(); } }, 15000); }
  w.chk[id] = say; if (M.want === w) renderWant();
}
function renderWant() {
  const w = M.want, n = $('a-want'); n.hidden = !(w && w.a === M.addr); if (n.hidden) return; w.chk ??= {};
  const all = M.acc.r.filter(([h, t, k, , v]) => k === 'in' && BigInt(v) >= w.amt && t >= w.since - 600 && w.chk[`${h}.${v}`] !== 'no'), same = all.filter((x) => BigInt(x[4]) === w.amt), hits = (same.length ? same : all).slice(0, 3), fake = lookalikeOf(w.a), top = hits[0];
  const deepOf = (h) => Math.max(0, last().h - h), state = ([h, , , , v]) => { const id = `${h}.${v}`; if (deepOf(h) < 10) return 'new'; if (!w.chk[id]) checkHit(w, id, h, BigInt(v)); return ['ok', 'split', 'one'].includes(w.chk[id]) ? w.chk[id] : 'busy'; }, early = ([, t]) => w.since && t < w.since;
  const row = (x) => { const [h, t, , from, v] = x, s = state(x); return `<li><span><b>${allOf(v)} BRC</b> ${esc(utc(t))}${early(x) ? '<br><span class="wait">Dated before you asked</span>' : ''}<br><span class="fine">${from ? nameLink(from) : ''}</span></span><span class="${s === 'ok' ? 'ok' : s === 'split' ? 'no' : 'wait'}">${s === 'ok' ? 'Settled' : s === 'split' ? 'Servers disagree' : s === 'one' ? 'Only one server could be asked' : s === 'busy' ? 'Checking…' : `${fmt(deepOf(h))} of 10 blocks`}</span><a class="btn-ghost" href="#block=${h}&find=${w.a}.${BigInt(v)}">See this payment</a></li>`; };
  const kept = M.acc.r, cut = kept.length >= 60 && w.since && kept[kept.length - 1][1] > w.since, s = top && state(top);
  const head = !hits.length ? 'Waiting for the payment.' : !w.since ? 'Payments of this size to this address.' : early(top) ? 'A payment from just before it was asked for.' : s === 'split' ? "Don't count on this payment yet." : !same.length ? 'A larger payment came in.' : s === 'ok' ? 'This amount arrived.' : 'This amount is on its way in.';
  const mine = store.get() === w.a, html = `<h2>${head}</h2><p>${`Asked for: <b>${allOf(w.amt)} BRC</b>`}${w.since ? ` <span class="muted">${esc(utc(w.since))}</span>` : ''}</p>${w.f ? `<p class="fine"><span>Note in the link:</span> <q translate="no">${esc(w.f)}</q></p>` : ''}`
    + `<p class="fine"><span>${mine ? 'To your address:' : 'To this address. Is it yours?'}</span> <span class="mono wrapid" translate="no">${w.a}</span></p>`
    + (fake ? '<p class="want no">Careful: the address that asked imitates an official BRC Works address.</p>' : '')
    + (hits.length && !w.since ? '<p class="want wait">This link doesn\'t say when it was asked for, so an old payment looks the same as a new one. Check the dates.</p>' : '')
    + (w.since && now() - w.since > 30 * DAY ? '<p class="want wait">This link says it was asked for more than a month ago. Is that right? The person who made the link chose the date.</p>' : '')
    + (hits.length ? `<ul class="mini-list">${hits.map(row).join('')}</ul><p class="fine">The chain shows amounts and addresses, not what a payment was for. Settled means 10 more blocks came after it.</p>` : cut ? '<p class="fine">This address gets many payments and only the newest are listed here, so an earlier one could be missing.</p>' : '<p class="fine">Nothing of that size has come in since then. This page looks at every new block, so leave it open, or come back later. A payment still waiting to get into a block is shown further down.</p>');
  if (w.html !== html) { w.html = html; n.innerHTML = html; } // unchanged news isn't read out again
  if (!w.seen) { w.seen = true; requestAnimationFrame(() => n.scrollIntoView({ block: 'start' })); } // what the link is about comes first
}
/* Mailboxes whose link was found on the chain here: coin address -> mailbox. A coin address alone is never treated as a mailbox. */
const boxes = () => { const v = prefs.get('brc-pulse:boxes', {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
function keepBox(coin, mb) { const v = boxes(); v[coin] = mb; const k = Object.keys(v); if (k.length > 200) delete v[k[0]]; prefs.set('brc-pulse:boxes', v); }
function renderBox(a) { const mb = boxes()[a], n = $('a-box'); n.hidden = !(isAddr(mb) && !lookalikeOf(a)); if (!n.hidden) $('a-box-mail').href = `${MAIL_URL}#to=${mb}`; }
$('a-box-forget').addEventListener('click', () => { const v = boxes(); delete v[M.addr]; prefs.set('brc-pulse:boxes', Object.keys(v).length ? v : null); renderBox(M.addr); });
function renderBlock() {
  const D = BV.d; if (!D) return; const { h, blk, txs, d } = D, fees = txs.reduce((s, t) => s + t.fee, 0n), moved = txs.reduce((s, t) => s + paid(t), 0n), deep = Math.max(0, last().h - h);
  const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`, id = (x) => `<span class="mono wrapid">${x}</span>`;
  $('b-next').disabled = h >= last().h;
  $('b-meta').innerHTML = `<span class="chip"><i style="background:${CM ? colorOf(d.miner) : 'var(--rest)'}"></i>${nameLink(d.miner)}</span><span>${utc(blk.ts)}</span><span class="muted" data-ago="${blk.ts}">${ago(now() - blk.ts)}</span>`;
  const flag = $('b-flag'); flag.className = `flag ${deep >= 10 ? 'good' : 'caution'}`; flag.lastElementChild.textContent = deep >= 10 ? 'Settled' : deep ? 'Settling' : 'Just found';
  $('b-kv').innerHTML = row('Found by', `${nameLink(d.miner)}`) + row('Earned by the miner', `${brc(rewardWei(h) + fees, false)} BRC`) + row('Payments', `${fmt(txs.length)}${txs.length ? `, moving ${brc(moved, false)} BRC` : ''}`) + row('Fees', `${brc(fees, false)} BRC`)
    + row('Wait since the block before', D.gap == null ? '–' : mmss(D.gap)) + row('Blocks on top of it', fmt(deep)) + row('Hashes it took, on average', fmt(work(d.bits))) + row('Size', `${fmt(D.raw.length / 2)} bytes`);
  $('b-ids').innerHTML = `<div><dt>Block ID</dt><dd>${id(blk.id)}</dd></div><div><dt>Block before</dt><dd>${h > 1 ? `<a href="#block=${h - 1}">${id(D.prev)}</a>` : id(D.prev)}</dd></div>`;
  $('b-txh').textContent = txs.length ? `Payments in this block (${fmt(txs.length)})` : 'No payments in this block';
  $('b-txp').textContent = txs.length ? 'In the order the miner put them.' : 'The miner still earns the block reward. Payments that were waiting stay in line for the next block.';
  // One payment, linked to: #block=123456&p=7 is the seventh payment in that block.
  const one = BV.p ? txs[BV.p - 1] : null, box = $('b-pay'); box.hidden = !BV.p;
  if (BV.p) box.innerHTML = one ? `<span class="label">Payment ${BV.p} of ${txs.length}</span><b>${brc(paid(one), false)} BRC</b><dl><dt>From</dt><dd>${one.from ? `<a class="mono wrapid" href="#my=${one.from}">${one.from}</a>` : 'a script'}</dd><dt>To</dt><dd>${one.to ? `<a class="mono wrapid" href="#my=${one.to}">${one.to}</a>` : 'a script'}</dd><dt>Fee</dt><dd>${brc(one.fee, false)} BRC</dd></dl>${wantLine(one)}<p class="fine">${deep >= 10 ? 'Settled: it is in the chain, with enough blocks after it.' : 'In the chain. Give it a few more blocks to settle.'}</p><button type="button" class="btn-ghost" data-pay="${BV.p}">Copy a link to this payment</button>` : `<p class="fine">There is no payment ${BV.p} in this block.</p>`;
  const show = BV.all || BV.p > 50 ? txs : txs.slice(0, 50), mine = new Set([BV.from, store.get(), ...BOOK.list.map((x) => x.a)]);
  $('b-tbl').hidden = !txs.length;
  $('b-rows').innerHTML = show.map((t, i) => `<tr class="${i + 1 === BV.p ? 'mine picked' : mine.has(t.from) || mine.has(t.to) ? 'mine' : ''}"><td>${kindSay[t.k]}</td><td>${t.from ? nameLink(t.from) : '–'}</td><td>${t.to ? nameLink(t.to) : '–'}</td><td class="r"><b>${brc(paid(t), false)}</b><small>fee ${brc(t.fee, false)}</small></td><td class="lk"><a href="#block=${h}&p=${i + 1}" aria-label="Open payment ${i + 1}" title="Open this payment"><svg aria-hidden="true"><use href="#i-go"/></svg></a></td></tr>`).join('');
  $('b-all').hidden = txs.length <= 50 || BV.all || BV.p > 50; $('b-all').textContent = `Show all ${fmt(txs.length)}`;
}
$('b-all').addEventListener('click', () => { BV.all = true; renderBlock(); });
$('b-pay').addEventListener('click', (e) => { const b = e.target.closest('button[data-pay]'); if (b) copyText(b, `https://pb-hash.github.io/brc-pulse/#block=${BV.h}&p=${b.dataset.pay}`); });
$('b-prev').addEventListener('click', () => { location.hash = `block=${BV.h - 1}`; });
$('b-next').addEventListener('click', () => { location.hash = `block=${BV.h + 1}`; });
$('b-link').addEventListener('click', () => copyText($('b-link'), `https://pb-hash.github.io/brc-pulse/#block=${BV.h}`));

/* ---- search: a block, an address, a block ID, or a saved name ---- */
const norm64 = (raw) => { const m = String(raw).match(/[#&?/=](?:my=|to=)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/); return (m ? m[1] : String(raw).replace(/[\s\u200b-\u200d\ufeff]+/g, '').replace(/^0x/i, '')).toLowerCase(); };
const looksLikeWords = (raw) => !/\d/.test(raw) && /^([a-z]+\s+){11,23}[a-z]+$/i.test(String(raw).trim());
const holdsKey = (raw) => looksLikeWords(raw) || /privatekey|"type"\s*:\s*"(browsercoin-wallet|brc-vault)|BRCKEY1|BRCVAULT1/i.test(raw);
function knownAddrs() {
  const m = new Map(); for (const x of BOOK.list) if (x.n) m.set(x.a, x.n); for (const [a, l] of Object.entries(LABELS)) if (!m.has(a)) m.set(a, l.name);
  for (const b of S.blocks) if (!m.has(b.miner)) m.set(b.miner, ''); if (TOPS.d) { for (const [a] of TOPS.d.top) if (!m.has(a)) m.set(a, a === DEAD ? 'Burn address' : ''); for (const k in TOPS.d.miners) for (const [a] of TOPS.d.miners[k].top) if (isAddr(a) && !m.has(a)) m.set(a, ''); }
  return m;
}
function findMatches(raw) {
  const q = String(raw).trim(); if (!q || holdsKey(q)) return [];
  const out = [], tip = last().h, num = q.replace(/^#|[,\s]/g, '');
  if (/^\d{1,9}$/.test(num) && Number(num) >= 1 && Number(num) <= tip) out.push({ go: `block=${Number(num)}`, t: `Block #${fmt(Number(num))}`, s: '' });
  const v = norm64(q); if (isAddr(v)) return [{ go: `my=${v}`, t: 'Address', s: short(v) }];
  const lq = q.toLowerCase().replace(/\s+/g, ' '), hexq = v.replace(/…|\.\.\./g, '*'), parts = /^[0-9a-f]*\*[0-9a-f]+$/.test(hexq) ? hexq.split('*') : null;
  for (const [a, n] of knownAddrs()) {
    if (out.length >= 7) break;
    const hit = (n && lq.length > 1 && n.toLowerCase().includes(lq)) || (parts ? a.startsWith(parts[0]) && a.endsWith(parts[1]) : /^[0-9a-f]{3,}$/.test(v) && (a.startsWith(v) || (v.length > 3 && a.endsWith(v))));
    if (hit) out.push({ go: `my=${a}`, t: n || short(a), s: n ? short(a) : 'Address', own: !!n && !LABELS[a] });
  }
  return out;
}
async function find(raw) {
  const q = String(raw).trim(), say = (t, c = '') => { const m = $('find-msg'); m.hidden = !t; m.className = `msg ${c}`; m.textContent = t; };
  say(''); if (!q) return;
  if (holdsKey(q)) { $('find').value = ''; say("That looks like a wallet's recovery words, a wallet file or a backup, which opens a wallet. Don't paste it anywhere. Pulse only needs an address or a block number.", 'danger'); return; }
  const v = norm64(q);
  if (isAddr(v)) {
    // 64 characters can be an address or a block's ID: the newest blocks are checked here first.
    if (S.mode === 'live') { try { const hd = await rawRange(S.source, Math.max(1, last().h - 199), last().h); for (const x of hd) if (hx(await sha(unhx(x.slice(0, 296)))) === v) { goTo(`block=${parseInt(x.slice(0, 8), 16)}`); return; } } catch {} }
    goTo(`my=${v}`); return;
  }
  const m = findMatches(q);
  if (m.length === 1 || (m[0] && /^block/.test(m[0].go))) { goTo(m[0].go); return; }
  const num = q.replace(/^#|[,\s]/g, '');
  if (/^\d{1,9}$/.test(num)) say(`The chain is at block ${fmt(last().h)}, so block ${fmt(Number(num))} doesn't exist yet.`);
  else if (m.length) say('Several addresses match. Pick one from the list.');
  else say('Nothing matches. Try a block number, a whole address (64 characters), or the start of a busy miner\'s address.');
}
function goTo(h) { $('find-list').hidden = true; $('find').blur(); if (location.hash === `#${h}`) route(); else location.hash = h; }
let findSel = -1;
function drawFind() {
  const m = findMatches($('find').value), box = $('find-list'); findSel = -1; box.hidden = !m.length; $('find').setAttribute('aria-expanded', String(!!m.length)); $('find').removeAttribute('aria-activedescendant');
  box.innerHTML = m.map((x, i) => `<li role="option" id="fo-${i}" data-go="${x.go}"><b${x.own ? ' translate="no"' : ''}>${esc(x.t)}</b><span class="mono">${esc(x.s)}</span></li>`).join('');
}
$('find').addEventListener('input', () => { $('find-msg').hidden = true; drawFind(); });
$('find').addEventListener('focus', () => { loadTops(); if ($('find').value) drawFind(); });
$('find').addEventListener('blur', () => setTimeout(() => { $('find-list').hidden = true; $('find').setAttribute('aria-expanded', 'false'); }, 150));
$('find').addEventListener('keydown', (e) => {
  const li = [...$('find-list').children];
  if (e.key === 'Escape') { $('find-list').hidden = true; return; }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && li.length) {
    e.preventDefault(); findSel = (findSel + (e.key === 'ArrowDown' ? 1 : -1) + li.length) % li.length;
    li.forEach((x, i) => x.setAttribute('aria-selected', String(i === findSel))); $('find').setAttribute('aria-activedescendant', `fo-${findSel}`);
  } else if (e.key === 'Enter' && findSel >= 0 && li[findSel] && !$('find-list').hidden) { e.preventDefault(); goTo(li[findSel].dataset.go); }
});
$('find-list').addEventListener('pointerdown', (e) => { const li = e.target.closest('li[data-go]'); if (li) { e.preventDefault(); goTo(li.dataset.go); } });
$('find-form').addEventListener('submit', (e) => { e.preventDefault(); find($('find').value); });
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '') || document.querySelector('dialog[open]')) return;
  const v = document.body.dataset.view;
  if (e.key === '/') { e.preventDefault(); if (v !== 'net') location.hash = 'top'; setTimeout(() => $('find').focus(), 60); }
  else if (v === 'block' && e.key === 'ArrowLeft' && !$('b-prev').disabled) $('b-prev').click();
  else if (v === 'block' && e.key === 'ArrowRight' && !$('b-next').disabled) $('b-next').click();
});

/* ---- saved addresses ---- */
function saveBook() { const ok = prefs.set('brc-pulse:book', BOOK.list.length ? BOOK.list : null); renderSave(); renderBook(); return ok; }
function renderSave() {
  const A = M.addr, e = BOOK.list.find((x) => x.a === A);
  $('a-save').textContent = e ? 'Rename' : 'Save'; $('a-save').title = e ? 'Change the name you gave it' : 'Keep this address in your list, on this device only';
  $('a-unsave').hidden = !e; if (e && e.n && !LABELS[A]) { $('a-name').textContent = `“${e.n}”`; $('a-name').translate = false; } else $('a-name').translate = true;
}
$('a-save').addEventListener('click', () => { const f = $('a-savebox'); f.hidden = !f.hidden; if (!f.hidden) { $('a-saven').value = bookName(M.addr); $('a-saven').focus(); } });
$('a-savebox').addEventListener('submit', (e) => {
  e.preventDefault();
  const A = M.addr, n = cleanName($('a-saven').value);
  if (lookalikeOf(A)) { msg("This address imitates a known one, so Pulse won't save it. Look at the warning on this page."); $('a-savebox').hidden = true; return; }
  if (!LABELS[A] && (/brc\s*(works|post|vault|pulse)/i.test(n) || n.toLowerCase() === 'burn address' || Object.values(LABELS).some((l) => l.name.toLowerCase() === n.toLowerCase()))) { msg('That name belongs to a known address. Pick another.'); return; }
  const have = BOOK.list.find((x) => x.a === A);
  if (have) have.n = n; else { if (BOOK.list.length >= 50) { msg('Your list is full: 50 addresses. Remove one first.'); return; } BOOK.list.push({ a: A, n }); }
  $('a-savebox').hidden = true; if (!saveBook()) msg("This browser doesn't let the page remember things, so the name lasts only until you close it."); renderAcct();
});
$('a-unsave').addEventListener('click', () => { BOOK.list = BOOK.list.filter((x) => x.a !== M.addr); BOOK.bal.delete(M.addr); saveBook(); renderAcct(); });
function renderBook() {
  const box = $('book'), L = BOOK.list; box.hidden = !L.length; if (!L.length) return;
  $('book-list').innerHTML = L.map((x) => { const b = BOOK.bal.get(x.a); return `<li${x.a === M.addr ? ' class="cur"' : ''}><a href="#my=${x.a}"><span class="gv-idc" data-idc="${x.a}" aria-hidden="true"></span><span class="bk"><b${x.n ? ' translate="no"' : ''}>${x.n ? esc(x.n) : LABELS[x.a] ? esc(LABELS[x.a].name) : 'Saved address'}</b><span class="mono">${short(x.a)}</span></span><span class="bv">${b == null ? '…' : b === false ? '–' : brc(b)}</span></a></li>`; }).join('');
  for (const e of box.querySelectorAll('[data-idc]')) identicon(e, e.dataset.idc);
  const got = L.map((x) => BOOK.bal.get(x.a)).filter((b) => typeof b === 'bigint'), sum = got.reduce((s, b) => s + b, 0n);
  $('book-sum').hidden = L.length < 2; $('book-sum').innerHTML = got.length === L.length ? `<span>All together</span> <b>${brc(sum)}</b>` : '<span>Adding up…</span>';
}
/* Balances of every saved address. Each starts from the hourly index, then only blocks newer than the last ones
   applied are fetched, once for all of them. Started over from the index every half hour, in case the chain's last blocks were replaced. */
const BASE = { m: new Map(), at: 0 };
async function loadBookBalances() {
  if (BOOK.busy || !BOOK.list.length || document.body.dataset.view !== 'my' || SAMPLE || Date.now() < (BOOK.retryAt || 0)) return;
  const tip = last().h, live = S.mode === 'live', key = `${tip}|${live}|${BOOK.list.map((x) => x.a).join()}`; if (BOOK.at === key) return;
  BOOK.busy = true;
  try {
    if (Date.now() - BASE.at > 1800e3) { BASE.m = new Map(); BASE.at = Date.now(); }
    await Promise.all(BOOK.list.filter((x) => !BASE.m.has(x.a)).map(async ({ a }) => {
      const r = await fetch(`${ACCT_BASE}${a.slice(0, 3)}.json`, { cache: 'default' }); if (!r.ok && r.status !== 404) throw new Error('index');
      const s = r.status === 404 ? { h: 0, a: {} } : await r.json(); BASE.m.set(a, { a, h: s.h || (TOPS.d ? TOPS.d.h : tip), bal: s.a[a] ? BigInt(s.a[a].b) : 0n });
    }));
    const recs = BOOK.list.map((x) => BASE.m.get(x.a)).filter(Boolean), base = Math.min(...recs.map((r) => r.h));
    if (live && tip > base && tip - base <= 4000) {
      for (const x of await rawRange(S.source, base + 1, tip)) {
        const h = parseInt(x.slice(0, 8), 16), T = recs.some((r) => h > r.h && x.includes(r.a)) ? parseTxs(x) : null, fees = T ? T.reduce((s, t) => s + t.fee, 0n) : 0n;
        for (const r of recs) {
          if (h !== r.h + 1) continue; r.h = h; if (!T) continue;
          for (const t of T) { if (t.from === r.a) r.bal -= t.amt + t.fee; if (t.k !== 'l' && t.to === r.a) r.bal += paid(t); }
          if (x.slice(232, 296) === r.a) r.bal += rewardWei(h) + fees;
        }
      }
    }
    for (const r of recs) BOOK.bal.set(r.a, r.bal); BOOK.at = key;
  } catch { BOOK.retryAt = Date.now() + 10000; for (const x of BOOK.list) if (!BOOK.bal.has(x.a)) BOOK.bal.set(x.a, false); } finally { BOOK.busy = false; renderBook(); }
}

/* ---- receive: the address as a QR code, and a link with an amount-free request ---- */
function qrSvg(text) {
  const q = BRCQR(0, 'M'); q.addData(text, 'Byte'); q.make(); const n = q.getModuleCount(), z = n + 8; let p = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) p += `M${c + 4} ${r + 4}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${z} ${z}" shape-rendering="crispEdges" role="img" aria-label="QR code of the address"><rect width="${z}" height="${z}" fill="#fff"/><path d="${p}" fill="#000"/></svg>`;
}
$('a-ask').addEventListener('click', () => { const f = $('a-askbox'); f.hidden = !f.hidden; $('a-ask').setAttribute('aria-expanded', String(!f.hidden)); if (!f.hidden) $('a-askv').focus(); });
$('a-askbox').addEventListener('submit', (e) => {
  e.preventDefault(); const v = $('a-askv').value.trim().replace(',', '.'), f = cleanName($('a-askf').value), m = $('a-askm');
  if (!/^\d{1,8}(\.\d{1,8})?$/.test(v) || toUnits(v) <= 0n) { m.textContent = "That amount doesn't look right."; m.classList.add('danger'); $('a-askv').focus(); return; }
  m.textContent = 'Send it to whoever pays. The page it opens shows both of you when the payment arrives.'; m.classList.remove('danger');
  copyText($('a-askgo'), `https://pb-hash.github.io/brc-pulse/#my=${M.addr}&want=${v}&since=${Math.floor(Date.now() / 1000)}${f ? `&for=${encodeURIComponent(f)}` : ''}`);
});
$('a-recv').addEventListener('click', () => {
  $('qr-pic').innerHTML = qrSvg(M.addr); $('qr-addr').textContent = M.addr.match(/.{8}/g).join(' '); identicon($('qr-idc'), M.addr); $('qr').showModal();
});
$('qr-copy').addEventListener('click', () => copyText($('qr-copy'), M.addr));
$('qr-save').addEventListener('click', () => saveFile(`browsercoin-address-${M.addr.slice(0, 8)}.svg`, qrSvg(M.addr), 'image/svg+xml'));
for (const d of document.querySelectorAll('dialog.sheet')) d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });

/* ---- an address's own high points, from its hourly flows since its first coin ---- */
function renderHighlights() {
  const by = new Map(); for (const [h, [m, i, o]] of M.flows) { const d = Math.floor(h / 24), e = by.get(d) || [0, 0, 0]; e[0] += m; e[1] += i; e[2] += o; by.set(d, e); }
  const top = (f) => [...by].reduce((a, [d, e]) => (f(e) > (a ? a[1] : 0) ? [d, f(e)] : a), null), say = (d) => new Date(d * DAY * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const mined = top((e) => e[0]), got = top((e) => e[1]), rows = [], amt = (v) => `${brc(BigInt(Math.round(v)), false)} BRC`;
  const paidIn = M.acc.r.filter(([, , k]) => k === 'in').reduce((a, x) => (!a || x[4] > a[4] ? x : a), null), big = paidIn && M.acc.ni <= M.acc.r.length;
  if (mined) rows.push(['Best mining day', say(mined[0]), amt(mined[1])]);
  if (got) rows.push(['Most received in a day', say(got[0]), amt(got[1])]);
  if (big) rows.push(['Largest payment received', `<a href="#block=${paidIn[0]}">Block #${fmt(paidIn[0])}</a>`, amt(Number(paidIn[4]))]);
  if (by.size) rows.push(['Days with activity', `since ${say(Math.min(...by.keys()))}`, fmt(by.size)]);
  $('hl-h').hidden = $('hl-list').hidden = !rows.length;
  $('hl-list').innerHTML = rows.map(([a, b, c]) => `<li><span><b>${a}</b><small>${b}</small></span><span>${c}</span></li>`).join('');
}

/* ---- activity: filters and downloads ---- */
$('aa-filter').addEventListener('click', (e) => { const b = e.target.closest('button[data-f]'); if (!b) return; M.filter = b.dataset.f; M.more = false; for (const o of $('aa-filter').children) o.setAttribute('aria-pressed', String(o === b)); renderAcct(); });
$('aa-more').addEventListener('click', () => { M.more = true; renderAcct(); });
const isoMin = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
$('aa-csv').addEventListener('click', () => {
  const say = { in: 'Received', out: 'Sent', lock: 'Locked in a script', redeem: 'Script payout', mined: 'Found a block' };
  saveFile(`brc-activity-${M.addr.slice(0, 8)}.csv`, csv([['Time (UTC)', 'Block', 'What', 'With', 'Amount (BRC)', 'Fee (BRC)'], ...M.acc.r.map(([h, t, k, c, w, f]) => [isoMin(t), h, say[k], c || '', coins(w) * (k === 'out' || k === 'lock' ? -1 : 1), coins(f)])]), 'text/csv');
});
$('at-csv').addEventListener('click', () => {
  const by = new Map(); for (const [h, [m, i, o]] of M.flows) { const d = new Date(h * 3600e3).toISOString().slice(0, 10), e = by.get(d) || [0, 0, 0]; e[0] += m; e[1] += i; e[2] += o; by.set(d, e); }
  const days = [...by.keys()].sort(); let bal = Number(M.acc.bal) - days.reduce((s, d) => s + by.get(d)[0] + by.get(d)[1] - by.get(d)[2], 0);
  saveFile(`brc-daily-${M.addr.slice(0, 8)}.csv`, csv([['Day (UTC)', 'Mined (BRC)', 'Received (BRC)', 'Sent with fees (BRC)', 'Balance at the end of the day (BRC)'], ...days.map((d) => { const e = by.get(d); bal += e[0] + e[1] - e[2]; return [d, coins(e[0]), coins(e[1]), coins(e[2]), coins(bal)]; })]), 'text/csv');
});
$('hist-csv').addEventListener('click', () => saveFile('browsercoin-daily.csv', csv([['Day (UTC)', 'Blocks', 'Hashrate (H/s)', 'Miners', 'Largest miner (%)', 'Payments', 'Addresses holding BRC', 'Active addresses'], ...DAYS.map((d) => [d.d, d.blocks, d.hr, d.miners, d.top, d.tx, d.holders ?? '', d.active ?? ''])]), 'text/csv'));

/* ---- alerts, while Pulse is open in a tab ---- */
const AL = Object.assign({ mine: false, half: false, slow: false, every: false, sound: false }, prefs.get('brc-pulse:alerts', {}));
let actx = null, halfSaid = false, slowSaid = 0;
function chime() {
  if (!AL.sound) return;
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const t = actx.currentTime; for (const [f, d] of [[660, 0], [990, .12]]) { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = f; g.gain.setValueAtTime(.0001, t + d); g.gain.exponentialRampToValueAtTime(.16, t + d + .02); g.gain.exponentialRampToValueAtTime(.0001, t + d + .5); o.connect(g).connect(actx.destination); o.start(t + d); o.stop(t + d + .55); } } catch {}
}
const tr = (t) => { try { return (BRCI18n.t && BRCI18n.t(t)) || t; } catch { return t; } };
function alertUser(title, body, go) {
  chime(); $('toast-t').textContent = title; $('toast-s').textContent = body; const t = $('toast'); t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 7000);
  try { if ('Notification' in window && Notification.permission === 'granted' && document.hidden) { const n = new Notification(tr(title), { body: tr(body), tag: `brc-pulse-${title}` }); n.onclick = () => { window.focus(); if (go) location.hash = go; n.close(); }; } } catch {}
}
function renderAlerts() {
  for (const i of $('alerts').querySelectorAll('input[data-al]')) i.checked = !!AL[i.dataset.al];
  const on = ['mine', 'half', 'slow', 'every'].some((k) => AL[k]); $('bell').dataset.on = on ? '1' : ''; $('bell').title = on ? 'Alerts are on' : 'Alerts';
  const p = 'Notification' in window ? Notification.permission : 'none';
  $('al-note').textContent = p === 'granted' ? 'Alerts reach you while Pulse is open in a tab, even in the background.' : p === 'denied' ? "Your browser blocks notifications from this page, so alerts show only on the page itself. You can allow them in the browser's site settings." : p === 'none' ? "This browser can't show notifications from a page, so alerts show on the page itself." : 'Your browser will ask whether Pulse may show notifications.';
  $('al-who').textContent = BOOK.list.length || store.get() ? 'Watches your saved addresses, right here in your browser.' : 'Look up an address in My BRC and save it first, so Pulse knows what to watch.';
}
$('bell').addEventListener('click', () => { renderAlerts(); $('alerts').showModal(); });
$('alerts').addEventListener('change', async (e) => {
  const k = e.target.dataset.al; if (!k) return; AL[k] = e.target.checked; prefs.set('brc-pulse:alerts', AL);
  if (k === 'sound' && AL.sound) chime();
  if (AL[k] && k !== 'sound' && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch {} }
  renderAlerts();
});
/* New blocks, raw, as they arrive live: what they mean for saved addresses. */
function onNewBlocks(raws) {
  const L = last(), watch = new Set([...BOOK.list.map((x) => x.a), store.get()].filter(isAddr));
  if (AL.mine) for (const x of raws) {
    if (![...watch].some((a) => x.includes(a))) continue; const h = parseInt(x.slice(0, 8), 16); let T; try { T = parseTxs(x); } catch { continue; }
    for (const a of watch) {
      const who = bookName(a) || short(a);
      if (x.slice(232, 296) === a) alertUser(`You found block #${fmt(h)}`, `${who}: +${brc(rewardWei(h) + T.reduce((s, t) => s + t.fee, 0n), false)} BRC`, `block=${h}`);
      const inn = T.filter((t) => t.to === a && t.from !== a).reduce((s, t) => s + paid(t), 0n), out = T.filter((t) => t.from === a && t.to !== a).reduce((s, t) => s + t.amt, 0n);
      if (inn > 0n) alertUser('Coins arrived', `${who}: +${brc(inn, false)} BRC`, `my=${a}`); if (out > 0n) alertUser('Coins sent', `${who}: −${brc(out, false)} BRC`, `my=${a}`);
    }
  }
  if (AL.every && raws.length) alertUser(`Block #${fmt(L.h)} found`, name(L.miner), `block=${L.h}`);
  const d = windowOf(DAY), pct = (100 * d.ranked[0][1]) / d.total; if (pct < 48) halfSaid = false;
  if (AL.half && pct >= 50 && !halfSaid) { halfSaid = true; alertUser('One miner has passed half', `${name(d.ranked[0][0])} found ${pct.toFixed(0)}% of blocks in the last 24 hours.`, 'share'); }
}

/* ---- do the helper servers agree, and is your app on the same chain? ---- */
const FORK = { state: null, at: 0, busy: false };
const headId = async (host, h) => { const x = ((await get(host, `/blocks?fromHeight=${h}&max=1`, 8000)).blocks || [])[0]; if (!x || parseInt(x.slice(0, 8), 16) !== h) throw new Error('missing'); return hx(await sha(unhx(x.slice(0, 296)))); };
async function checkAgree() {
  if (FORK.busy || S.mode !== 'live') return; const up = S.helpers.filter((x) => x.ok && last().h - x.height <= BEHIND); if (up.length < 2) { FORK.state = null; renderFork(); return; }
  FORK.busy = true;
  try {
    const h = Math.min(...up.map((x) => x.height)) - 2, ids = (await Promise.all(up.map(async (x) => { try { return [x.host, await headId(x.host, h)]; } catch { return null; } }))).filter(Boolean);
    const groups = new Map(); for (const [host, id] of ids) groups.set(id, [...(groups.get(id) || []), host]);
    FORK.state = ids.length < 2 ? null : { h, n: ids.length, groups: [...groups.values()].sort((a, b) => b.length - a.length) }; FORK.at = Date.now();
  } finally { FORK.busy = false; renderFork(); }
}
function renderFork() {
  const f = FORK.state, el = $('fork'); el.hidden = !f; if (!f) return; const ok = f.groups.length === 1; el.className = ok ? 'note ok' : 'note';
  $('fork-t').textContent = ok ? `Same chain everywhere: ${f.n} helper servers agree on block #${fmt(f.h)}.` : `The helper servers disagree about block #${fmt(f.h)}: ${f.groups.map((g) => g.join(' and ')).join(' against ')}. The chain may be split. Wait before relying on a new payment.`;
}
let syncRun = 0;
async function checkSync(e) {
  e.preventDefault(); const run = ++syncRun, out = $('sync-out'), say = (c, t) => { out.hidden = false; out.className = `msg ${c}`; out.textContent = t; }, h = Number($('sync-h').value.replace(/[^\d]/g, '')), id = norm64($('sync-id').value), tip = last().h;
  if (!h) { say('', 'Type the block number your BrowserCoin app shows.'); return; }
  if ($('sync-id').value.trim() && !isAddr(id)) { say('', 'A block ID is 64 characters, 0–9 and a–f. You can also leave it empty.'); return; }
  if (S.mode !== 'live') { say('', "Pulse isn't connected right now, so it can't compare. Try again when it says Live."); return; }
  if (h > tip + 3) { say('danger', `Your app is ${fmt(h - tip)} blocks ahead of every helper server. It is most likely on its own copy of the chain, and coins mined there won't count. Reload the app and let it catch up.`); return; }
  // Every helper server that can be reached is asked, not only the one this page reads from.
  if (h <= tip) {
    say('', 'Asking the helper servers…');
    const up = S.helpers.filter((x) => x.ok && x.height >= h), got = (await Promise.all(up.map(async (x) => { try { return { op: operator(x.host), id: await headId(x.host, h) }; } catch { return null; } }))).filter(Boolean);
    if (run !== syncRun) return;   // a newer comparison is running
    if (!got.length) { say('', "Couldn't read that block just now. Try again in a moment."); return; }
    if (new Set(got.map((g) => g.id)).size > 1 || (FORK.state && FORK.state.groups.length > 1)) { say('', `The helper servers disagree with each other right now, so the chain may be split and there is no sure answer. Wait before relying on a new payment, and compare again in a few minutes.`); return; }
    const ops = new Set(got.map((g) => g.op)).size;
    if (isAddr(id)) {
      const same = got[0].id === id, late = tip - h > 3;
      if (ops < 2) { say('', same ? `The one helper server that answered has the same block #${fmt(h)}. That is a good sign, but one server is not proof. Try again in a moment.` : `The one helper server that answered has a different block #${fmt(h)}. One server is not proof. Try again in a moment.`); return; }
      if (!same && tip - h < 3) say('', `Your app has a different block #${fmt(h)}. The newest blocks can race for a moment, so compare again in a few minutes. If it still differs then, your app is on a split-off copy of the chain.`);
      else if (!same) say('danger', `No. Servers run by ${ops} different people have another block #${fmt(h)}, so your app is on a split-off copy of the chain. Coins mined there won't count. Reload the app and let it catch up.`);
      else if (late) say('', `Yes, the same chain: servers run by ${ops} different people have your block #${fmt(h)}. But your app is ${fmt(tip - h)} blocks behind. Keep it open to catch up.`);
      else say('ok', `Yes. Servers run by ${ops} different people have the same block #${fmt(h)}.`);
      return;
    }
  }
  if (isAddr(id)) { say('', `Block #${fmt(h)} hasn't reached the helper servers yet. Try again in a minute.`); return; }
  if (tip - h > 3) say('', `Your app is ${fmt(tip - h)} blocks behind, about ${duration((tip - h) * TARGET)}. Keep it open and let it catch up: blocks it finds before then won't count.`);
  else say('', `Your app is at the same height as the network (block #${fmt(tip)}). That alone doesn't prove it's the same chain: add the block's ID to be sure.`);
}
$('sync').addEventListener('submit', checkSync);

/* ---- calculator: a longer view and the power bill ---- */
const CALC_DAYS = { day: 1, week: 7, month: 30.4375, year: 365.25 }; S.per = 'day';
function renderCalcMore() {
  const hs = parseHs(), net = S.netHr || 1, perDay = (DAY / TARGET) * (hs / (net + hs)) * REWARD, d = CALC_DAYS[S.per], num = (id) => { const v = parseFloat($(id).value.replace(',', '.')); return Number.isFinite(v) && v >= 0 ? v : 0; };
  const fee = Math.min(100, num('c-fee')), got = perDay * d * (1 - fee / 100), goal = num('c-goal'), kwh = (num('c-w') * 24 * d) / 1000, cost = kwh * num('c-kwh'), V = valueNow();
  $('cm-earn').textContent = hs ? `${got >= 10 ? fmt(got) : got.toFixed(2)} BRC` : '–';
  $('cm-goal').textContent = hs && goal ? duration((goal / (perDay * (1 - fee / 100))) * DAY) : '–';
  $('cm-power').textContent = kwh ? `${kwh >= 10 ? fmt(kwh) : kwh.toFixed(1)} kWh` : '–'; $('cm-cost').textContent = cost ? fmtUsd(cost) : '–';
  $('cm-val').textContent = hs && V ? fmtUsd(got * V.btc * V.usd) : '–';
  for (const b of $('cm-per').children) b.setAttribute('aria-pressed', String(b.dataset.per === S.per));
}
$('cm-per').addEventListener('click', (e) => { const b = e.target.closest('button[data-per]'); if (b) { S.per = b.dataset.per; renderCalcMore(); } });
for (const id of ['c-fee', 'c-goal', 'c-w', 'c-kwh']) $(id).addEventListener('input', () => { renderCalcMore(); prefs.set('brc-pulse:calc', { fee: $('c-fee').value, goal: $('c-goal').value, w: $('c-w').value, kwh: $('c-kwh').value }); });
{ const c = prefs.get('brc-pulse:calc', null); if (c) for (const [k, id] of [['fee', 'c-fee'], ['goal', 'c-goal'], ['w', 'c-w'], ['kwh', 'c-kwh']]) if (typeof c[k] === 'string' && c[k].length < 12) $(id).value = c[k]; }

useTops(SNAP.tops); renderWeek();

/* ---- the clock behind all of it ---- */
let moreTip = 0;
function moreTick() {
  const v = document.body.dataset.view, L = last().h;
  if ((v === 'net' || v === 'my') && (L !== moreTip || Date.now() - WAIT.at > 30000)) { moreTip = L; loadWaiting(); }
  if (v === 'net') loadTops(); if (v === 'my') loadBookBalances();
  if (S.mode === 'live' && Date.now() - FORK.at > 60000) checkAgree();
  const wait = Date.now() / 1000 - seenAt(last()); if (S.mode === 'live' && AL.slow && wait > 1200 && slowSaid !== L) { slowSaid = L; alertUser('No new block for 20 minutes', `The last one was #${fmt(L)}. The usual wait is 2:30.`, 'top'); }
}
setInterval(moreTick, 1000);
addEventListener('storage', (e) => { if (e.key === 'brc-pulse:book') { loadBook(); BOOK.at = -1; renderBook(); if (M.addr) renderAcct(); } });
