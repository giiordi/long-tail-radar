'use strict';

const API = 'https://api.coingecko.com/api/v3';
const TAIL_CAP = 100_000_000;
const PAGE_SIZE = 250;
const $ = id => document.getElementById(id);
const state = { coins: [], trending: null, categories: null, page: 0, hasMore: true, view: 'all', sort: 'market_cap', direction: -1, loading: false, marketLoaded: false, updated: null, modalVersion: 0 };
const cache = new Map();
let watchlist = new Set();
let storageWarning = '';
try {
  const stored = JSON.parse(localStorage.getItem('long-tail-radar-watchlist') || '[]');
  if (Array.isArray(stored)) watchlist = new Set(stored.filter(id => typeof id === 'string'));
} catch { storageWarning = 'Browser storage is unavailable. Watchlist changes will only last for this session.'; }
let queue = Promise.resolve();
let nextRequestAt = 0;
let cooldownUntil = 0;
let chartObserver;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Serialize network traffic; cached endpoints do not consume another request.
function api(path, force = false) {
  const existing = cache.get(path);
  if (existing?.pending) return existing.pending;
  if (!force && existing?.data && Date.now() - existing.time < 120_000) return Promise.resolve(existing.data);
  const pending = queue.then(async () => {
    if (Date.now() < cooldownUntil) throw new Error(`CoinGecko rate limit: please retry after ${new Date(cooldownUntil).toLocaleTimeString()}. Last good data is retained.`);
    await pause(Math.max(0, nextRequestAt - Date.now()));
    nextRequestAt = Date.now() + 2500;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(API + path, { signal: controller.signal, headers: { accept: 'application/json' } });
      if (!response.ok) {
        if (response.status === 429) {
          const retry = response.headers.get('Retry-After');
          const seconds = Number(retry);
          const delay = retry && Number.isFinite(seconds) ? seconds * 1000 : retry && Number.isFinite(Date.parse(retry)) ? Date.parse(retry) - Date.now() : 60000;
          cooldownUntil = Date.now() + Math.max(1000, delay);
          throw new Error(`CoinGecko rate limit (429). Retry after ${new Date(cooldownUntil).toLocaleTimeString()}. Last good data is retained.`);
        }
        throw new Error(`CoinGecko returned HTTP ${response.status}. Please retry.`);
      }
      const data = await response.json();
      if (data?.status?.error_message || data?.error) throw new Error(data?.status?.error_message || String(data.error));
      cache.set(path, { data, time: Date.now() });
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('CoinGecko request timed out. Please retry.');
      if (error instanceof TypeError) throw new Error('Cannot reach CoinGecko. Check your connection; the public API may also be blocking this browser request (CORS). Please retry.');
      throw error;
    } finally { clearTimeout(timeout); }
  });
  queue = pending.catch(() => {});
  cache.set(path, { ...existing, pending });
  pending.finally(() => {
    const entry = cache.get(path);
    if (entry?.pending === pending) { delete entry.pending; if (!entry.data) cache.delete(path); }
  }).catch(() => {});
  return pending;
}

const validNumber = n => typeof n === 'number' && Number.isFinite(n);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function safeUrl(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; }
}
function money(n, compact = false) {
  if (!validNumber(n)) return '—';
  if (compact && Math.abs(n) >= 1000) return '$' + new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: n !== 0 && Math.abs(n) < 1 ? 2 : 2, maximumFractionDigits: n !== 0 && Math.abs(n) < 1 ? Math.min(12, Math.max(4, 2 - Math.floor(Math.log10(Math.abs(n))))) : 2 }).format(n);
}
function percent(n) { return validNumber(n) ? `${n > 0 ? '+' : ''}${n.toFixed(2)}%` : '—'; }
function changeMarkup(n) { return `<span class="${validNumber(n) ? n < 0 ? 'negative' : n > 0 ? 'positive' : '' : ''}">${percent(n)}</span>`; }
function coinImage(url, name) {
  const safe = safeUrl(url);
  return safe ? `<img src="${escapeHtml(safe)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="coin-fallback" aria-hidden="true">${escapeHtml(name?.[0] || '?')}</span>`;
}
function notice(message) { $('notice').hidden = !message; $('notice-text').textContent = message; }
function skeletons() {
  $('token-body').innerHTML = Array.from({ length: 7 }, () => `<tr class="skeleton-row" aria-hidden="true">${Array.from({ length: 9 }, () => '<td><div class="skeleton">&nbsp;</div></td>').join('')}</tr>`).join('');
}
function sparkline(prices) {
  if (!Array.isArray(prices)) return '<span class="chart-unavailable">Unavailable</span>';
  const values = prices.filter(validNumber);
  if (values.length < 2) return '<span class="chart-unavailable">Unavailable</span>';
  const min = Math.min(...values), range = Math.max(...values) - min || 1;
  const points = values.map((v, i) => `${(i / (values.length - 1) * 108 + 1).toFixed(1)},${(29 - (v - min) / range * 26).toFixed(1)}`).join(' ');
  const color = values.at(-1) >= values[0] ? '#b7ed81' : '#fa8c89';
  return `<svg class="sparkline" viewBox="0 0 110 32" role="img" aria-label="Seven day price trend"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
}
function numericFilter(id) { const value = $(id).value.trim(); return value === '' ? null : Number(value); }
function filteredCoins() {
  const search = $('search').value.trim().toLowerCase();
  const min = numericFilter('min-cap'), max = numericFilter('max-cap'), volume = numericFilter('min-volume');
  const movement = $('movement').value;
  return state.coins.filter(coin => {
    const cap = coin.market_cap, change = coin.price_change_percentage_24h;
    return (!search || `${coin.name} ${coin.symbol}`.toLowerCase().includes(search)) &&
      (state.view !== 'tail' || validNumber(cap) && cap > 0 && cap < TAIL_CAP) &&
      (state.view !== 'watchlist' || watchlist.has(coin.id)) &&
      (min === null || validNumber(cap) && cap >= min) && (max === null || validNumber(cap) && cap <= max) &&
      (volume === null || validNumber(coin.total_volume) && coin.total_volume >= volume) &&
      (movement === 'all' || validNumber(change) && (movement === 'gainers' ? change > 0 : change < 0));
  }).sort((a, b) => {
    let av = a[state.sort], bv = b[state.sort];
    if (state.sort === 'sparkline') { av = a.price_change_percentage_7d_in_currency; bv = b.price_change_percentage_7d_in_currency; }
    if (av == null || typeof av === 'number' && !validNumber(av)) return bv == null ? 0 : 1;
    if (bv == null || typeof bv === 'number' && !validNumber(bv)) return -1;
    return (typeof av === 'string' ? av.localeCompare(bv) : av - bv) * state.direction;
  });
}
function renderTable() {
  $('watch-count').textContent = watchlist.size;
  if (!state.marketLoaded) return;
  const coins = filteredCoins();
  $('results-count').textContent = `${coins.length.toLocaleString()} of ${state.coins.length.toLocaleString()} loaded tokens`;
  $('token-body').innerHTML = coins.map(coin => `<tr tabindex="0" data-id="${escapeHtml(coin.id)}" aria-label="View ${escapeHtml(coin.name)} details">
    <td class="star-column"><button class="star-button ${watchlist.has(coin.id) ? 'selected' : ''}" data-star="${escapeHtml(coin.id)}" aria-label="${watchlist.has(coin.id) ? 'Remove' : 'Add'} ${escapeHtml(coin.name)} ${watchlist.has(coin.id) ? 'from' : 'to'} watchlist" aria-pressed="${watchlist.has(coin.id)}">${watchlist.has(coin.id) ? '★' : '☆'}</button></td>
    <td class="rank">${validNumber(coin.market_cap_rank) ? coin.market_cap_rank : '—'}</td>
    <td><div class="token-cell">${coinImage(coin.image, coin.name)}<div><div class="token-name">${escapeHtml(coin.name)}</div><span class="token-symbol">${escapeHtml(coin.symbol)}</span></div></div></td>
    <td class="numeric">${money(coin.current_price)}</td><td class="numeric">${changeMarkup(coin.price_change_percentage_24h)}</td><td class="numeric">${changeMarkup(coin.price_change_percentage_7d_in_currency)}</td><td class="numeric">${money(coin.total_volume, true)}</td><td class="numeric">${money(coin.market_cap, true)}</td><td class="chart-column">${sparkline(coin.sparkline_in_7d?.price)}</td></tr>`).join('');
  $('empty-state').hidden = coins.length !== 0;
  document.querySelectorAll('[data-sort]').forEach(button => {
    const selected = button.dataset.sort === state.sort;
    button.textContent = button.textContent.replace(/ [↑↓]$/, '') + (selected ? state.direction === 1 ? ' ↑' : ' ↓' : '');
    if (selected) button.parentElement.setAttribute('aria-sort', state.direction === 1 ? 'ascending' : 'descending');
    else button.parentElement.removeAttribute('aria-sort');
  });
}
function renderStats() {
  const category = state.categories?.find(item => item.id === 'solana-ecosystem');
  // CoinGecko sometimes returns null category totals; fall back to summing
  // the loaded markets and label it honestly instead of showing a dash.
  const sum = field => state.coins.reduce((total, c) => total + (validNumber(c[field]) ? c[field] : 0), 0);
  const cap = validNumber(category?.market_cap) ? category.market_cap : (state.marketLoaded ? sum('market_cap') : null);
  const volume = validNumber(category?.volume_24h) ? category.volume_24h : (state.marketLoaded ? sum('total_volume') : null);
  for (const [id, value] of [['stat-cap', cap], ['stat-volume', volume]]) {
    $(id).classList.remove('skeleton'); $(id).textContent = money(value, true);
  }
  $('stat-cap-note').textContent = validNumber(category?.market_cap)
    ? 'Full ecosystem · CoinGecko category totals'
    : state.marketLoaded
      ? `Sum of ${state.coins.length.toLocaleString()} loaded tokens · CoinGecko`
      : 'Category totals unavailable · retry to refresh';
  if (state.marketLoaded) {
    $('stat-count').classList.remove('skeleton'); $('stat-tail').classList.remove('skeleton');
    $('stat-count').textContent = state.coins.length.toLocaleString();
    $('stat-tail').textContent = state.coins.filter(c => validNumber(c.market_cap) && c.market_cap > 0 && c.market_cap < TAIL_CAP).length.toLocaleString();
    $('stat-count-note').textContent = `Top ${state.coins.length.toLocaleString()} by market cap · load more below`;
    $('coverage').textContent = `USD · ${state.coins.length} tokens loaded · ${state.updated ? 'Updated ' + state.updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`;
  }
}
function renderTrending() {
  if (!state.trending) { $('trending').innerHTML = '<p class="small-note">Trending data unavailable. Use Retry to request it again.</p>'; return; }
  const byId = new Map(state.coins.map(c => [c.id, c]));
  const matched = (state.trending.coins || []).map(entry => entry.item).filter(item => byId.has(item.id)).slice(0, 5);
  $('trending').innerHTML = matched.length ? matched.map((item, index) => {
    const coin = byId.get(item.id);
    return `<button class="trend-card" data-id="${escapeHtml(coin.id)}"><span class="trend-rank">0${index + 1}</span>${coinImage(item.small || coin.image, coin.name)}<span class="trend-info"><strong>${escapeHtml(coin.name)}</strong><small>${escapeHtml(coin.symbol.toUpperCase())}</small></span><span class="trend-value">${money(coin.current_price)}<small>${changeMarkup(coin.price_change_percentage_24h)}</small></span></button>`;
  }).join('') : '<p class="small-note">No current CoinGecko trending tokens match the loaded Solana ecosystem. Load more tokens to expand coverage.</p>';
}
function marketsPath(page) { return `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=${PAGE_SIZE}&page=${page}&sparkline=true&price_change_percentage=24h,7d`; }
async function loadDashboard(force = false) {
  if (state.loading) return;
  state.loading = true; $('refresh').disabled = true; $('retry').disabled = true; $('load-more').disabled = true;
  $('live-status').textContent = 'Updating live data…';
  notice(storageWarning);
  const errors = [];
  // Keep existing pages in memory on refresh and update them consistently.
  const pageCount = Math.max(1, state.page);
  try {
    const refreshed = [];
    for (let page = 1; page <= pageCount; page++) {
      const coins = await api(marketsPath(page), force);
      if (!Array.isArray(coins)) throw new Error('Unexpected CoinGecko markets response. Please retry.');
      refreshed.push(...coins);
      if (page === pageCount) state.hasMore = coins.length === PAGE_SIZE;
    }
    state.coins = [...new Map(refreshed.map(c => [c.id, c])).values()]; state.page = pageCount; state.marketLoaded = true; state.updated = new Date();
    renderTable(); renderStats();
  } catch (error) { errors.push(error.message); }
  try {
    const data = await api('/search/trending', force);
    if (!Array.isArray(data.coins)) throw new Error('Unexpected CoinGecko trending response.');
    state.trending = data;
  } catch (error) { errors.push(error.message); }
  renderTrending();
  try {
    const data = await api('/coins/categories', force);
    if (!Array.isArray(data)) throw new Error('Unexpected CoinGecko category response.');
    state.categories = data;
  } catch (error) { errors.push(error.message); }
  renderStats();
  state.loading = false; $('refresh').disabled = false; $('retry').disabled = false; $('load-more').disabled = false;
  $('load-more').hidden = !state.marketLoaded || !state.hasMore;
  $('live-status').textContent = errors.length ? (state.marketLoaded ? 'Cached / partial data · retry available' : 'API unavailable · retry available') : 'Live data · ' + state.updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('status-dot').classList.toggle('connected', errors.length === 0);
  notice([...new Set([storageWarning, ...errors].filter(Boolean))].join(' '));
  if (!state.marketLoaded) {
    $('token-body').innerHTML = '<tr><td colspan="9" class="detail-error">Market data could not be loaded. See the API error above and select Retry.</td></tr>';
    $('results-count').textContent = 'Market data unavailable';
    for (const id of ['stat-count', 'stat-tail']) { $(id).classList.remove('skeleton'); $(id).textContent = '—'; }
    $('stat-count-note').textContent = 'Market data unavailable · retry to refresh';
  }
}
async function loadMore() {
  if (state.loading) return;
  state.loading = true; $('load-more').disabled = true; $('load-more').textContent = 'Loading…';
  try {
    const coins = await api(marketsPath(state.page + 1));
    if (!Array.isArray(coins)) throw new Error('Unexpected CoinGecko markets response.');
    state.coins = [...new Map([...state.coins, ...coins].map(c => [c.id, c])).values()];
    state.page++; state.hasMore = coins.length === PAGE_SIZE; state.updated = new Date();
    renderTable(); renderStats(); renderTrending(); notice(storageWarning);
  } catch (error) { notice(error.message); }
  finally { state.loading = false; $('load-more').disabled = false; $('load-more').textContent = 'Load more tokens ↓'; $('load-more').hidden = !state.hasMore; }
}
function setView(view) {
  state.view = view; state.sort = view === 'tail' ? 'total_volume' : 'market_cap'; state.direction = -1;
  document.querySelectorAll('[data-view]').forEach(button => { const active = button.dataset.view === view; button.classList.toggle('active', active); button.setAttribute('aria-pressed', active); });
  $('view-note').textContent = view === 'tail' ? 'Long Tail: known market cap greater than $0 and below $100M, initially sorted by 24h volume. These are discovery candidates, not verified new listings.' : view === 'watchlist' ? 'Your watchlist is saved in this browser. Only tokens in the loaded market pages appear; load more to expand coverage.' : 'Market cap ranks are global CoinGecko ranks. Select any token to explore its fundamentals.';
  renderTable();
}
function resetFilters() { for (const id of ['search', 'min-cap', 'max-cap', 'min-volume']) $(id).value = ''; $('movement').value = 'all'; setView('all'); }
function toggleStar(id) {
  watchlist.has(id) ? watchlist.delete(id) : watchlist.add(id);
  try { localStorage.setItem('long-tail-radar-watchlist', JSON.stringify([...watchlist])); }
  catch { storageWarning = 'Browser storage is unavailable. Watchlist changes will only last for this session.'; notice(storageWarning); }
  renderTable();
}
function descriptionText(html) {
  const document = new DOMParser().parseFromString(html || '', 'text/html');
  const first = document.querySelector('p')?.textContent || document.body.textContent || '';
  return first.trim().split(/\n\s*\n/)[0].slice(0, 1800) || 'No description provided by CoinGecko.';
}
function drawChart(points) {
  const canvas = $('price-chart'); if (!canvas) return;
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1; canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); ctx.scale(ratio, ratio);
  const left = 10, right = width - 76, top = 12, bottom = height - 14;
  const values = points.map(p => p[1]); const min = Math.min(...values), max = Math.max(...values), range = max - min || Math.abs(max) * .01 || 1;
  const start = points[0][0], duration = points.at(-1)[0] - start || 1;
  ctx.font = '10px sans-serif'; ctx.textAlign = 'left';
  for (let i = 0; i < 4; i++) { const y = top + i * (bottom - top) / 3; ctx.strokeStyle = '#27362b'; ctx.setLineDash([3, 5]); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke(); ctx.fillStyle = '#8b9992'; ctx.fillText(money(max - i * (max - min) / 3), right + 8, y + 3); }
  ctx.setLineDash([]);
  const coords = points.map(([time, value]) => [left + (time - start) / duration * (right - left), bottom - (value - min) / range * (bottom - top)]);
  const color = values.at(-1) >= values[0] ? '#c2f970' : '#fa8c89';
  const gradient = ctx.createLinearGradient(0, top, 0, bottom); gradient.addColorStop(0, color + '32'); gradient.addColorStop(1, color + '00');
  ctx.beginPath(); coords.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.lineTo(right, bottom); ctx.lineTo(left, bottom); ctx.closePath(); ctx.fillStyle = gradient; ctx.fill();
  ctx.beginPath(); coords.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
}
async function openDetail(id, force = false) {
  const version = ++state.modalVersion;
  chartObserver?.disconnect();
  if (!$('token-dialog').open) $('token-dialog').showModal();
  const coin = state.coins.find(c => c.id === id);
  $('detail-content').innerHTML = `<div class="detail-title"><div><h2 id="detail-name">${escapeHtml(coin?.name || id)}</h2><small>Loading live token fundamentals…</small></div></div><div class="skeleton" style="height:70px;margin-bottom:20px"></div><div class="skeleton" style="height:230px"></div>`;
  const [details, chart] = await Promise.allSettled([
    api(`/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`, force),
    api(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=7`, force)
  ]);
  if (version !== state.modalVersion || !$('token-dialog').open) return;
  let content = '';
  if (details.status === 'fulfilled') {
    const data = details.value, market = data.market_data || {};
    const stats = [['Market cap', market.market_cap?.usd], ['24h volume', market.total_volume?.usd], ['All-time high', market.ath?.usd], ['All-time low', market.atl?.usd]];
    content = `<div class="detail-title">${coinImage(data.image?.small, data.name)}<div><h2 id="detail-name">${escapeHtml(data.name || id)}</h2><small>${escapeHtml(data.symbol?.toUpperCase())} · Solana ecosystem</small></div></div><div class="detail-price">${money(market.current_price?.usd)}</div><div>${changeMarkup(market.price_change_percentage_24h)} <span class="small-note">past 24 hours</span></div><div class="detail-stats">${stats.map(([label, value]) => `<div class="detail-stat"><span>${label}</span><strong>${money(value, label === 'Market cap' || label === '24h volume')}</strong></div>`).join('')}</div>`;
    const links = [['Homepage', data.links?.homepage?.find(safeUrl)], ['Explorer', data.links?.blockchain_site?.find(safeUrl)]];
    content += `<div id="detail-chart-area"></div><h3 style="font-size:13px;margin:24px 0 10px">About ${escapeHtml(data.name || id)}</h3><p class="description">${escapeHtml(descriptionText(data.description?.en))}</p><div class="detail-links">${links.filter(([, url]) => safeUrl(url)).map(([label, url]) => `<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`).join('')}</div>`;
  } else {
    content = `<h2 id="detail-name">${escapeHtml(coin?.name || id)}</h2><div class="detail-error">${escapeHtml(details.reason.message)}</div><div id="detail-chart-area"></div>`;
  }
  content += `<p class="small-note">Data by CoinGecko API · USD · <a href="https://www.coingecko.com/en/coins/${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer">View on CoinGecko ↗</a></p>`;
  if (details.status === 'rejected' || chart.status === 'rejected') content += '<button id="detail-retry" class="button" style="margin-top:12px">Retry token data</button>';
  $('detail-content').innerHTML = content;
  const points = chart.status === 'fulfilled' && Array.isArray(chart.value.prices) ? chart.value.prices.filter(p => Array.isArray(p) && validNumber(p[0]) && validNumber(p[1])).sort((a, b) => a[0] - b[0]) : [];
  if (points.length >= 2) {
    const date = timestamp => new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    $('detail-chart-area').innerHTML = `<div class="chart-heading"><span>PRICE HISTORY</span><span>7 DAYS · USD</span></div><div class="chart-wrap"><canvas id="price-chart" role="img" aria-label="Seven day USD price chart for ${escapeHtml(coin?.name || id)}. Start ${escapeHtml(money(points[0][1]))}, end ${escapeHtml(money(points.at(-1)[1]))}."></canvas></div><div class="chart-dates"><span>${date(points[0][0])}</span><span>${date(points.at(-1)[0])}</span></div>`;
    drawChart(points);
    if ('ResizeObserver' in window) { chartObserver = new ResizeObserver(() => drawChart(points)); chartObserver.observe($('price-chart').parentElement); }
  } else {
    $('detail-chart-area').innerHTML = `<div class="detail-error">${chart.status === 'rejected' ? escapeHtml(chart.reason.message) : 'CoinGecko did not provide enough price points for a seven day chart.'}</div>`;
  }
  $('detail-retry')?.addEventListener('click', () => openDetail(id, true));
}

for (const id of ['search', 'min-cap', 'max-cap', 'min-volume']) $(id).addEventListener('input', renderTable);
$('movement').addEventListener('change', renderTable);
$('reset').addEventListener('click', resetFilters); $('empty-reset').addEventListener('click', resetFilters);
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
document.querySelectorAll('[data-sort]').forEach(button => button.addEventListener('click', () => { state.direction = state.sort === button.dataset.sort ? -state.direction : ['name', 'market_cap_rank'].includes(button.dataset.sort) ? 1 : -1; state.sort = button.dataset.sort; renderTable(); }));
$('token-body').addEventListener('click', event => {
  const star = event.target.closest('[data-star]');
  if (star) { const id = star.dataset.star; toggleStar(id); const restored = [...document.querySelectorAll('[data-star]')].find(button => button.dataset.star === id); restored?.focus({ preventScroll: true }); return; }
  const row = event.target.closest('[data-id]'); if (row) openDetail(row.dataset.id);
});
$('token-body').addEventListener('keydown', event => { if (event.target.matches('tr[data-id]') && ['Enter', ' '].includes(event.key)) { event.preventDefault(); openDetail(event.target.dataset.id); } });
$('trending').addEventListener('click', event => { const button = event.target.closest('[data-id]'); if (button) openDetail(button.dataset.id); });
$('refresh').addEventListener('click', () => loadDashboard(true)); $('retry').addEventListener('click', () => loadDashboard(true)); $('load-more').addEventListener('click', loadMore);
$('explore-tail').addEventListener('click', () => { setView('tail'); $('market-title').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' }); });
$('close-dialog').addEventListener('click', () => $('token-dialog').close());
$('token-dialog').addEventListener('click', event => { if (event.target === $('token-dialog')) { const bounds = $('token-dialog').getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) $('token-dialog').close(); } });
$('token-dialog').addEventListener('close', () => { ++state.modalVersion; chartObserver?.disconnect(); });
skeletons(); $('watch-count').textContent = watchlist.size; loadDashboard();
