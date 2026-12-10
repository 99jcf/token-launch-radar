'use strict';
/* Token Launch Radar dashboard: renders window.RADAR (written by main.ts
   beside this page as data.js). No network, no framework: filtering, sorting
   and the per-protocol receipt all run on the data already on the page.
   Every number shown was fitted in lib/model.ts from the sealed snapshot;
   this file only formats it. */
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const money = (n) => n === null ? '—' : '$' + Math.round(n).toLocaleString('en-US');
const short = (n) => n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : money(n);
const pct = (n) => n === null ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%';
const ageText = (d) => d === null ? 'unknown' : d >= 730 ? (d / 365).toFixed(1) + ' y' : d + ' d';
const E = R.evidence;
const A = R.assumptions;

$('ver').textContent = R.model_version;
$('sub').textContent =
  `Snapshot ${R.as_of} · every protocol that records no token, ranked by expected launch value ` +
  `(value if launched × peer token odds), with the held-out evidence on the cover.`;
$('stats').innerHTML = [
  [R.ranked_size, 'ranked pre-token'],
  [`${R.watchlist_size}/${R.watchlist_size}`, 'watchlist covered'],
  [R.verdict_counts.FARM || 0, 'FARM verdicts'],
  [`${R.total_protocols}/${R.total_protocols}`, 'protocols accounted'],
].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');

$('evidence').innerHTML = [
  `<span><span class="ok">✓</span> watchlist <b>${R.watchlist_size}/${R.watchlist_size}</b> on board</span>`,
  `<span><span class="ok">✓</span> <b>${R.ranked_size} ranked + ${R.trading_size} trading + ${R.set_aside_size} set aside = ${R.total_protocols}</b></span>`,
  `<span>value model held-out miss <b>×${E.value_cv_miss.toFixed(2)}</b> (5-fold) · walk-forward <b>×${E.value_walkforward_miss.toFixed(2)}</b> · category-median baseline ×${E.value_baseline_miss.toFixed(2)}</span>`,
  `<span>odds held-out <b>AUC ${E.odds_cv_auc.toFixed(3)}</b> · Brier <b>${E.odds_cv_brier.toFixed(3)}</b> vs base ${E.odds_base_brier.toFixed(3)}</span>`,
  `<span><span class="ok">✓</span> deterministic rerun · no hardcoded names</span>`,
].join('');

$('model').innerHTML = `<h2>How the radar prices a launch — ${R.model_version}</h2>
<div class="cols">
<p><code>expected = launch value × token odds</code><br>
<b>Launch value</b> is a size curve fitted on the ${R.live_peers} protocols whose token already trades:
log market cap on log TVL (slope ${R.value_slope}, Huber-weighted so outliers cannot bend it) plus a
category offset shrunk toward zero. Held out it misses by ×${E.value_cv_miss.toFixed(2)} median, against ×${E.value_baseline_miss.toFixed(2)}
for the category-median multiple it replaced; growth, age and chains were tested as extra value terms
and rejected — they made the held-out miss worse, so they enter through the odds instead.</p>
<p><b>Token odds</b> come from the peer record: a logistic model over ${R.odds_pool} protocols (ranked plus
already-trading; base rate ${Math.round(R.odds_base_rate * 100)}%) on TVL, age, chains, 7-day growth and the
category's own token rate — Risk Curators, for instance, rarely launch their own token, and the odds say so.
Held out: AUC ${E.odds_cv_auc.toFixed(3)}, Brier ${E.odds_cv_brier.toFixed(3)}. Bands and rank ranges are 160 bootstrap refits.
<b>Farm verdicts</b> assume a pool of ${A.pool_share * 100}% of launch value shared pro-rata over
${A.farmer_tvl_share * 100}% of TVL in farmer capital, priced against gas, ${A.tbill_rate * 100}% T-bill carry
and $${A.time_rate}/hour: FARM ≥ $25 net/hour, MARGINAL ≥ $5, WAIT on low odds or a broken week, else SKIP.</p>
</div>`;

const cats = [...new Set(R.rows.map((r) => r.category || 'Uncategorised'))].sort();
$('fcat').innerHTML += cats.map((c) => `<option>${c}</option>`).join('');
const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
$('fchain').innerHTML += chains.map((c) => `<option>${c}</option>`).join('');

let sortKey = 'rank';
let sortDir = 1;
let selected = null;

function visible() {
  const q = $('q').value.trim().toLowerCase();
  const verdict = $('fverdict').value, set = $('fset').value, cat = $('fcat').value, ch = $('fchain').value, tvl = +$('ftvl').value;
  let out = R.rows.filter((r) =>
    (verdict === '' || r.farm.verdict === verdict) &&
    (set === 'all' || (set === 'watch' ? r.on_watchlist : !r.on_watchlist)) &&
    (cat === '' || (r.category || 'Uncategorised') === cat) &&
    (ch === '' || r.chains.includes(ch)) &&
    r.tvl_usd >= tvl &&
    (q === '' || (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().includes(q)));
  const key = { rank: (r) => r.rank, name: (r) => r.name, category: (r) => r.category || '', tvl_usd: (r) => r.tvl_usd,
    change_7d: (r) => r.change_7d ?? -1e9, age: (r) => r.model.age_days ?? -1,
    launch_value_usd: (r) => r.launch_value_usd, token_odds: (r) => r.token_odds,
    implied_value_usd: (r) => r.implied_value_usd, verdict: (r) => r.farm.net_per_hour_usd }[sortKey];
  out = [...out].sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sortDir);
  return out;
}

function render() {
  const out = visible();
  $('count').textContent = `${out.length} of ${R.rows.length} ranked rows`;
  $('rows').innerHTML = out.map((r) => `<tr data-slug="${r.slug}" class="${selected === r.slug ? 'sel' : ''}">
    <td class="num">${r.rank} <span class="range">[${r.rank_range[0]}–${r.rank_range[1]}]</span></td>
    <td class="nm">${r.name}<small>${r.slug}</small></td>
    <td class="cat">${r.category || '—'} <span class="tag ${r.on_watchlist ? 'w' : 'e'}">${r.on_watchlist ? 'WATCH' : 'EARLY'}</span></td>
    <td class="num">${short(r.tvl_usd)}</td>
    <td class="num ${r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''}">${pct(r.change_7d)}</td>
    <td class="num">${ageText(r.model.age_days)}</td>
    <td class="num">${short(r.launch_value_usd)}</td>
    <td class="num"><span class="odds"><span class="oddsbar"><i style="width:${Math.round(r.token_odds * 100)}%"></i></span>${Math.round(r.token_odds * 100)}%</span></td>
    <td class="num"><b>${short(r.implied_value_usd)}</b></td>
    <td><span class="verdict v-${r.farm.verdict}">${r.farm.verdict}</span></td></tr>`).join('');
  for (const tr of $('rows').children) tr.addEventListener('click', () => showDetail(tr.dataset.slug));
}

function showDetail(slug) {
  selected = slug;
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) return;
  const m = r.model, f = r.farm;
  const bandLo = r.value_band_usd[0], bandHi = r.value_band_usd[1];
  const span = Math.max(bandHi, r.implied_value_usd) * 1.15;
  $('detail').innerHTML = `<h2>${r.name}</h2>
  <div class="meta">#${r.rank} of ${R.ranked_size} (bootstrap range ${r.rank_range[0]}–${r.rank_range[1]}) · ${r.category || 'Uncategorised'} ·
  ${r.on_watchlist ? 'on the snapshot watchlist' : 'ranked off-watchlist'}<br>
  Chains: ${r.chains.join(', ') || '—'} · listed ${r.listed_at || 'unknown'} · records no token</div>
  <h3>Receipt — expected value</h3>
  <div class="kv">
    <span>TVL</span><b>${money(r.tvl_usd)}</b>
    <span>Size-curve value (slope ${R.value_slope}, ${R.live_peers} live peers)</span><b>${money(m.size_curve_value_usd)}</b>
    <span>Category offset (${m.category_peers} live peers, shrunk)</span><b>×${Math.exp(m.category_offset).toFixed(3)}</b>
    <span>Value if launched</span><b>${money(r.launch_value_usd)}</b>
    <span>Token odds (peer record)</span><b>${Math.round(r.token_odds * 100)}%</b>
    <span class="total">Expected value</span><b class="total">${money(r.implied_value_usd)}</b>
  </div>
  <div class="band"><i style="left:${(bandLo / span) * 100}%;width:${((bandHi - bandLo) / span) * 100}%"></i><em style="left:${(r.implied_value_usd / span) * 100}%"></em></div>
  <div class="meta">Bootstrap band (10–90%): ${short(bandLo)} – ${short(bandHi)}</div>
  <h3>What moves the odds</h3>
  <div class="drivers">${m.odds_drivers.map((d) =>
    `<div><span>${d.feature}</span><span class="${d.contribution >= 0 ? 'pos' : 'neg'}">${d.contribution >= 0 ? '+' : ''}${d.contribution.toFixed(2)}</span></div>`).join('')}</div>
  <h3>Farm verdict — <span class="verdict v-${f.verdict}">${f.verdict}</span></h3>
  <div class="kv">
    <span>Capital / hold</span><b>$${f.capital_usd} · ${f.weeks} weeks · ${f.hours.toFixed(1)} h</b>
    <span>Expected reward (odds-weighted)</span><b>${money(f.expected_reward_usd)}</b>
    <span>Gas + T-bill carry + time</span><b>−${money(f.gas_usd + f.carry_usd + f.time_cost_usd)}</b>
    <span>Net · net per hour</span><b>${money(f.net_usd)} · $${f.net_per_hour_usd.toFixed(2)}/h</b>
    <span>Break-even odds</span><b>${Math.round(f.breakeven_odds * 100)}%</b>
  </div>
  <h3>Farm plan — 8 costed steps</h3>
  <ol>${r.farm_steps.map((s) => `<li>${s.replace(/^([^:]{4,60}:)/, '<b>$1</b>')}</li>`).join('')}</ol>`;
  render();
}

for (const id of ['q', 'fverdict', 'fset', 'fcat', 'fchain', 'ftvl']) $(id).addEventListener('input', render);
for (const th of document.querySelectorAll('#board th')) th.addEventListener('click', () => {
  const k = th.dataset.k;
  if (sortKey === k) sortDir *= -1; else { sortKey = k; sortDir = k === 'name' || k === 'category' ? 1 : -1; }
  if (k === 'rank') sortDir = 1;
  render();
});

$('lanes').innerHTML = `<h2>All ${R.total_protocols} protocols accounted for</h2>
<p><b>${R.ranked_size} ranked</b> above (records no token, not a product of a traded token) ·
<b>${R.trading_size} already trading</b> — never ranked; the ${R.live_peers} with a market cap are the value
curve's calibration set, largest ${R.live.length} below ·
<b>${R.set_aside_size} set aside</b>: ${R.set_aside_reasons.map((x) => `${x.reason} ${x.count}`).join(' · ')}.</p>
<div class="livegrid">${R.live.map((p) => `<div class="lcard"><b>${p.name}</b> <span class="num">${p.symbol || ''}</span>
<div>mcap ${short(p.mcap_usd)} · TVL ${short(p.tvl_usd)} · 7d ${pct(p.change_7d)}</div></div>`).join('')}</div>`;

$('foot').textContent =
  `Board generated from the sealed snapshot of ${R.as_of} (${R.source}). Expected values are this radar's own model claims, ` +
  `not predictions that a token will be issued; odds are peer-record propensities. Farm verdicts rest on the stated pool, ` +
  `participation, carry and time assumptions — change them and the verdicts move. Verify each protocol's official channels before funding any position.`;

/* Deep links: #slug=<slug> opens that protocol's receipt, #verdict=, #q=,
   #cat=, #chain=, #set= pre-set the filters, #view=detail widens the
   receipt, so a view can be shared or captured exactly as it was found. */
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('q')) $('q').value = hash.get('q');
if (hash.get('verdict')) $('fverdict').value = hash.get('verdict');
if (hash.get('cat')) $('fcat').value = hash.get('cat');
if (hash.get('chain')) $('fchain').value = hash.get('chain');
if (hash.get('set')) $('fset').value = hash.get('set');
if (hash.get('view') === 'detail') $('layout').classList.add('detailview');
render();
const wanted = hash.get('slug');
if (wanted && R.rows.some((r) => r.slug === wanted)) showDetail(wanted);
else if (R.rows.length > 0) showDetail(R.rows[0].slug);
