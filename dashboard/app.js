'use strict';
/* Token Launch Radar dashboard: renders window.RADAR (written by main.ts
   beside this page as data.js). No network, no framework: filtering, sorting
   and the per-protocol detail view all run on the data already on the page. */
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const money = (n) => n === null ? '—' : '$' + Math.round(n).toLocaleString('en-US');
const pct = (n) => n === null ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%';
const ageText = (d) => d === null ? 'unknown' : d >= 730 ? (d / 365).toFixed(1) + ' y' : d + ' d';

$('sub').textContent =
  `Snapshot ${R.as_of} · ${R.source} · every protocol that records no token yet, ranked by what its launch would be worth.`;
$('stats').innerHTML = [
  [R.board_size, 'protocols ranked'],
  [R.watchlist_size, 'watchlist covered'],
  [R.early_size, 'early finds'],
  [R.live_peers, 'live peers calibrated'],
].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');

$('model').innerHTML = `<h2>How the value model works — ${R.model_version}</h2>
<p><code>implied = TVL × category multiple × momentum × maturity × reach</code></p>
<p>The category multiple is not a guess: for each category it is the <b>median market-cap / TVL of the
${R.live_peers} protocols in this same snapshot whose token already trades</b> (global median ×${R.global_multiple}),
shrunk toward that global median by peer count and clamped to ×0.03–×1.50. Momentum moves the value by up to
±25% on the clamped 7-day TVL change (−50%…+100%). Maturity pays up to +40% for three tokenless years.
Reach adds 2% per extra chain, capped at +20%. No protocol name is special-cased; the same function scores every row.
Protocols whose token already trades are never ranked — they appear below at the market's own values.</p>`;

const cats = [...new Set(R.rows.map((r) => r.category || 'Uncategorised'))].sort();
$('fcat').innerHTML += cats.map((c) => `<option>${c}</option>`).join('');
const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
$('fchain').innerHTML += chains.map((c) => `<option>${c}</option>`).join('');

let sortKey = 'rank';
let sortDir = 1;
let selected = null;

function visible() {
  const q = $('q').value.trim().toLowerCase();
  const set = $('fset').value, cat = $('fcat').value, ch = $('fchain').value, tvl = +$('ftvl').value;
  let out = R.rows.filter((r) =>
    (set === 'all' || (set === 'watch' ? r.on_watchlist : !r.on_watchlist)) &&
    (cat === '' || (r.category || 'Uncategorised') === cat) &&
    (ch === '' || r.chains.includes(ch)) &&
    r.tvl_usd >= tvl &&
    (q === '' || (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().includes(q)));
  const key = { rank: (r) => r.rank, name: (r) => r.name, category: (r) => r.category || '', tvl_usd: (r) => r.tvl_usd,
    change_7d: (r) => r.change_7d ?? -1e9, age: (r) => r.model.age_days ?? -1, implied_value_usd: (r) => r.implied_value_usd,
    ratio: (r) => r.implied_value_usd / r.tvl_usd }[sortKey];
  out = [...out].sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sortDir);
  return out;
}

function render() {
  const out = visible();
  $('count').textContent = `${out.length} of ${R.rows.length} rows`;
  $('rows').innerHTML = out.map((r) => `<tr data-slug="${r.slug}" class="${selected === r.slug ? 'sel' : ''}">
    <td class="num">${r.rank}</td>
    <td class="nm">${r.name}<small>${r.slug}</small></td>
    <td>${r.category || '—'} <span class="tag ${r.on_watchlist ? 'w' : 'e'}">${r.on_watchlist ? 'WATCH' : 'EARLY'}</span></td>
    <td class="num">${money(r.tvl_usd)}</td>
    <td class="num ${r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''}">${pct(r.change_7d)}</td>
    <td class="num">${ageText(r.model.age_days)}</td>
    <td class="num"><b>${money(r.implied_value_usd)}</b></td>
    <td class="num">×${(r.implied_value_usd / r.tvl_usd).toFixed(2)}</td></tr>`).join('');
  for (const tr of $('rows').children) tr.addEventListener('click', () => showDetail(tr.dataset.slug));
}

function showDetail(slug) {
  selected = slug;
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) return;
  const m = r.model;
  $('detail').innerHTML = `<h2>${r.name}</h2>
  <div class="meta">#${r.rank} · ${r.category || 'Uncategorised'} · ${r.on_watchlist ? 'on the snapshot watchlist' : 'early find below the $50M floor'}<br>
  Chains: ${r.chains.join(', ') || '—'} · listed ${r.listed_at || 'unknown'} · records no token</div>
  <h3>Value breakdown</h3>
  <div class="kv">
    <span>TVL</span><b>${money(r.tvl_usd)}</b>
    <span>Category multiple (${m.category_peers > 0 ? m.category_peers + ' live peers' : 'no live peers — global median'})</span><b>×${m.category_multiple}</b>
    <span>Momentum (7d ${pct(r.change_7d)})</span><b>×${m.momentum_multiplier}</b>
    <span>Maturity (age ${ageText(m.age_days)})</span><b>×${m.maturity_multiplier}</b>
    <span>Reach (${r.chains.length} chain${r.chains.length === 1 ? '' : 's'})</span><b>×${m.reach_multiplier}</b>
    <span>Implied value</span><b>${money(r.implied_value_usd)}</b>
  </div>
  <h3>Farm plan</h3>
  <ol>${r.farm_steps.map((s) => `<li>${s.replace(/^([^:]{4,60}:)/, '<b>$1</b>')}</li>`).join('')}</ol>`;
  render();
}

for (const id of ['q', 'fset', 'fcat', 'fchain', 'ftvl']) $(id).addEventListener('input', render);
for (const th of document.querySelectorAll('#board th')) th.addEventListener('click', () => {
  const k = th.dataset.k;
  if (sortKey === k) sortDir *= -1; else { sortKey = k; sortDir = k === 'name' || k === 'category' ? 1 : -1; }
  if (k === 'rank') sortDir = 1;
  render();
});

$('live').innerHTML = `<h2>Already trading — the calibration set, kept off the board</h2>
<p>These protocols already have a token, so the radar does not rank them. Their market values are what the
category multiples above were derived from; the largest ${R.live.length} by market cap are shown.</p>
<div class="livegrid">${R.live.map((p) => `<div class="lcard"><b>${p.name}</b> <span class="num">${p.symbol || ''}</span>
<div>mcap ${money(p.mcap_usd)} · TVL ${money(p.tvl_usd)} · 7d ${pct(p.change_7d)}</div></div>`).join('')}</div>`;

$('foot').textContent =
  `Board generated from the sealed snapshot of ${R.as_of}. Implied values are this radar's own model claims, not predictions that a token will be issued. Farm plans are starting points: verify each protocol's official channels before funding any position.`;

/* Deep links: #slug=<slug> opens that protocol's detail view, and
   #q=, #cat=, #chain=, #set= pre-set the filters, so a view can be shared
   or captured exactly as it was found. */
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('q')) $('q').value = hash.get('q');
if (hash.get('cat')) $('fcat').value = hash.get('cat');
if (hash.get('chain')) $('fchain').value = hash.get('chain');
if (hash.get('set')) $('fset').value = hash.get('set');
render();
const wanted = hash.get('slug');
if (wanted && R.rows.some((r) => r.slug === wanted)) showDetail(wanted);
else if (R.rows.length > 0) showDetail(R.rows[0].slug);
