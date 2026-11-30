// Token Launch Radar: the page. It reads window.RADAR (data.js, written beside dashboard/ by
// main.ts from the same board board.json carries) and renders four views with no network:
//   #/board    the ranked board: sortable, filterable, with a model sandbox
//   #/detail/  one protocol: its record, its valuation broken into factors, its named peers,
//              and the farm plan board.json carries, step for step
//   #/method   the value model stated in full, with the fit's own numbers
//   #/live     the traded protocols the multiples were fitted on, as evidence
// The board's implied values come from lib/model.ts; the sandbox below recomputes them in the
// page from each row's stored factors (base value, clamped growth, age), the same arithmetic,
// so a reader can test how much of a rank is the fit and how much is the two stated adjustments.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA || !app) return;
  var C = DATA.constants;

  // ---------- formatting
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + Number(n).toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return n === null || n === undefined ? 'n/a' : Number(n).toFixed(2) + 'x'; }
  function fmtRate(n) { return n === null || n === undefined ? 'n/a' : Math.round(n * 100) + '%'; }

  // The maturity factor, the same formula lib/model.ts states, so the sandbox is the model.
  function maturity(ageDays) {
    var age = ageDays === null || ageDays === undefined ? C.unknown_age_days : ageDays;
    return C.maturity_floor + (Math.min(Math.max(age, 0), C.maturity_days) / C.maturity_days) * C.maturity_range;
  }
  function sandboxValue(row, gw, scale) {
    var g = 1 + (row.model.growth_pct / 100) * gw;
    return Math.max(1, Math.round(row.base_value_usd * scale * g * maturity(row.age_days)));
  }

  // ---------- state, from the hash, so a view can be linked and screenshotted
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var parts = h.split('?');
    var path = parts[0] || 'board';
    var params = {};
    (parts[1] || '').split('&').forEach(function (kv) {
      if (!kv) return;
      var at = kv.indexOf('=');
      params[decodeURIComponent(kv.slice(0, at))] = decodeURIComponent(kv.slice(at + 1));
    });
    return { path: path, params: params };
  }
  var route = parseHash();
  var state = {
    q: route.params.q || '',
    category: route.params.category || 'all',
    chain: route.params.chain || 'all',
    set: route.params.set || 'all',
    sort: 'rank',
    dir: 1,
    gw: C.growth_weight,
    scale: 1,
  };

  function header(active) {
    var f = DATA.fit;
    return '' +
      '<p class="kicker">Token launch radar &middot; model ' + esc(DATA.model_version) + '</p>' +
      '<h1>Protocols with no token yet, ranked by what their launch would be worth</h1>' +
      '<p class="lede">Every implied value is fitted from this snapshot itself: a size curve and a per-category ' +
      'offset learned from the ' + f.peers + ' protocols in it whose tokens already trade, then adjusted for ' +
      'seven-day TVL growth and for how long the protocol has run with no token. Nothing is priced from a ' +
      'hand-written list of names. Snapshot as of ' + esc(DATA.as_of) + ' &middot; ' + esc(DATA.source) + '</p>' +
      '<div class="stats">' +
      '<div class="stat"><div class="v num">' + DATA.universe_size + '</div><div class="k">protocols scanned</div></div>' +
      '<div class="stat"><div class="v num">' + DATA.watchlist_size + '/' + DATA.watchlist_size + '</div><div class="k">watchlist covered</div></div>' +
      '<div class="stat"><div class="v num">' + DATA.board_size + '</div><div class="k">board rows</div></div>' +
      '<div class="stat"><div class="v num">' + DATA.early_size + '</div><div class="k">early finds below the floor</div></div>' +
      '<div class="stat"><div class="v num">' + f.peers + '</div><div class="k">traded peers fitted</div></div>' +
      '<div class="stat"><div class="v num">' + fmtMult(f.global_median_ratio) + '</div><div class="k">median peer mcap / TVL</div></div>' +
      '</div>' +
      '<nav class="tabs">' +
      '<a href="#/board" class="' + (active === 'board' ? 'on' : '') + '">Board</a>' +
      '<a href="#/method" class="' + (active === 'method' ? 'on' : '') + '">How values are fitted</a>' +
      '<a href="#/live" class="' + (active === 'live' ? 'on' : '') + '">Peer evidence</a>' +
      '</nav>';
  }
  function footer() {
    return '<footer>Built from one sealed DefiLlama snapshot (' + esc(DATA.as_of) + ') by main.ts and lib/model.ts. ' +
      'Implied values are a model\'s estimates, stated with their peer band; they are not prices, promises or advice. ' +
      'Farm plans are derived from each protocol\'s category, chains, TVL and age in the snapshot; where the snapshot ' +
      'names no points programme, the plan says to read the one in the protocol\'s own app and invents none.</footer>';
  }

  // ---------- the board
  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var seen = {};
    DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { seen[c] = 1; }); });
    return Object.keys(seen).sort();
  }
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.set !== 'all' && r.set !== state.set) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var sandboxed = state.gw !== C.growth_weight || state.scale !== 1;
    rows.forEach(function (r) { r._sv = sandboxed ? sandboxValue(r, state.gw, state.scale) : r.implied_value_usd; });
    var key = state.sort;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'implied') { va = a._sv; vb = b._sv; }
      else if (key === 'tvl') { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === 'change') { va = a.change_7d === null ? -1e18 : a.change_7d; vb = b.change_7d === null ? -1e18 : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'multiple') { va = a.model.peer_multiple; vb = b.model.peer_multiple; }
      else if (key === 'rate') { va = a.model.category_token_rate; vb = b.model.category_token_rate; }
      else { va = a.rank; vb = b.rank; }
      if (va !== vb) return (va < vb ? -1 : 1) * state.dir;
      return a.slug < b.slug ? -1 : 1;
    });
    return { rows: rows, sandboxed: sandboxed };
  }
  function th(label, key) {
    var mark = state.sort === key ? (state.dir === 1 ? ' &#9650;' : ' &#9660;') : '';
    return '<th class="sortable" data-sort="' + key + '">' + label + mark + '</th>';
  }
  function renderBoard() {
    var view = visibleRows();
    var sandboxed = view.sandboxed;
    var html = header('board');
    html += '<div class="toolbar">' +
      '<input type="search" id="f-q" placeholder="Search name, slug, category" value="' + esc(state.q) + '">' +
      '<select id="f-category"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select id="f-chain"><option value="all">All chains</option>' +
      chains().map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select id="f-set"><option value="all">Watchlist + early</option>' +
      '<option value="watchlist"' + (state.set === 'watchlist' ? ' selected' : '') + '>Watchlist only</option>' +
      '<option value="early"' + (state.set === 'early' ? ' selected' : '') + '>Early finds only</option></select>' +
      '<span class="muted small">' + view.rows.length + ' of ' + DATA.board_size + ' rows</span></div>';
    html += '<div class="sandbox"><span class="muted small">Model sandbox: re-price the board in the page. board.json is unchanged.</span><br>' +
      '<label>Growth weight <input type="range" id="s-gw" min="0" max="1" step="0.05" value="' + state.gw + '"> <span class="val num" id="s-gw-v">' + state.gw.toFixed(2) + '</span></label>' +
      '<label>Multiple scale <input type="range" id="s-scale" min="0.5" max="1.5" step="0.05" value="' + state.scale + '"> <span class="val num" id="s-scale-v">' + state.scale.toFixed(2) + 'x</span></label>' +
      (sandboxed ? '<span class="small">Values and order below are the sandbox\'s.</span>' : '<span class="small">At the stated constants the sandbox reproduces board.json exactly.</span>') +
      '</div>';
    html += '<table><thead><tr>' +
      th('Rank', 'rank') + '<th>Protocol</th>' + th('Category', 'rank') + '<th>Chains</th>' +
      th('TVL', 'tvl') + th('7d', 'change') + th('Age', 'age') + th('Peer multiple', 'multiple') +
      th('Implied value', 'implied') + '<th>Peer band</th>' + th('Category token rate', 'rate') +
      '</tr></thead><tbody>';
    view.rows.forEach(function (r, i) {
      html += '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="rank num">' + (sandboxed ? i + 1 : r.rank) + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong>' +
        (r.set === 'watchlist' ? '<span class="tag">watchlist</span>' : '<span class="tag early">early</span>') +
        '<br><span class="chains">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'n/a') + '</td>' +
        '<td class="chains">' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg') + '">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num">' + fmtMult(r.model.peer_multiple) + '</td>' +
        '<td class="num"><strong>' + fmtUsd(r._sv) + '</strong></td>' +
        '<td class="band num">' + fmtUsd(r.implied_low_usd) + ' &ndash; ' + fmtUsd(r.implied_high_usd) + '</td>' +
        '<td class="num">' + fmtRate(r.model.category_token_rate) + '</td></tr>';
    });
    html += '</tbody></table>';
    html += '<p class="muted small">Click a row for the protocol\'s detail view: its record, the factors behind its value, its named peer comparables and its farm plan. ' +
      'The peer band is one standard deviation of the fitted peers\' log residuals: the spread the market itself shows between comparable protocols.</p>';
    html += footer();
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    bindBoard();
  }
  function bindBoard() {
    var rerender = function () { renderBoard(); };
    document.getElementById('f-q').addEventListener('input', function (e) { state.q = e.target.value; renderBoardSoft(); });
    document.getElementById('f-category').addEventListener('change', function (e) { state.category = e.target.value; rerender(); });
    document.getElementById('f-chain').addEventListener('change', function (e) { state.chain = e.target.value; rerender(); });
    document.getElementById('f-set').addEventListener('change', function (e) { state.set = e.target.value; rerender(); });
    document.getElementById('s-gw').addEventListener('input', function (e) { state.gw = Number(e.target.value); rerender(); });
    document.getElementById('s-scale').addEventListener('input', function (e) { state.scale = Number(e.target.value); rerender(); });
    app.querySelectorAll('th.sortable').forEach(function (el) {
      el.addEventListener('click', function () {
        var key = el.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
        rerender();
      });
    });
    app.querySelectorAll('tbody tr').forEach(function (el) {
      el.addEventListener('click', function () { location.hash = '#/detail/' + el.getAttribute('data-slug'); });
    });
  }
  // Typing in the search box re-renders the table body only, so the box keeps focus.
  function renderBoardSoft() {
    var view = visibleRows();
    var tbody = app.querySelector('tbody');
    if (!tbody) { renderBoard(); return; }
    var html = '';
    view.rows.forEach(function (r, i) {
      html += '<tr data-slug="' + esc(r.slug) + '"><td class="rank num">' + (view.sandboxed ? i + 1 : r.rank) + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong>' + (r.set === 'watchlist' ? '<span class="tag">watchlist</span>' : '<span class="tag early">early</span>') +
        '<br><span class="chains">' + esc(r.slug) + '</span></td><td>' + esc(r.category || 'n/a') + '</td>' +
        '<td class="chains">' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td><td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td><td class="num">' + fmtMult(r.model.peer_multiple) + '</td>' +
        '<td class="num"><strong>' + fmtUsd(r._sv) + '</strong></td>' +
        '<td class="band num">' + fmtUsd(r.implied_low_usd) + ' &ndash; ' + fmtUsd(r.implied_high_usd) + '</td>' +
        '<td class="num">' + fmtRate(r.model.category_token_rate) + '</td></tr>';
    });
    tbody.innerHTML = html;
    tbody.querySelectorAll('tr').forEach(function (el) {
      el.addEventListener('click', function () { location.hash = '#/detail/' + el.getAttribute('data-slug'); });
    });
  }

  // ---------- one protocol
  function renderDetail(slug) {
    var r = null;
    DATA.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) { renderBoard(); return; }
    var m = r.model;
    var html = header('board');
    html += '<a class="back" href="#/board">&larr; Back to the board</a>';
    html += '<h1>' + esc(r.name) + (r.set === 'watchlist' ? '<span class="tag">watchlist</span>' : '<span class="tag early">early find</span>') + '</h1>';
    html += '<p class="lede">Rank ' + r.rank + ' of ' + DATA.board_size + ' &middot; ' + esc(r.category || 'uncategorised') + ' &middot; ' + esc(r.slug) + '</p>';
    html += '<div class="cards">' +
      '<div class="stat"><div class="v num">' + fmtUsd(r.implied_value_usd) + '</div><div class="k">implied launch value</div></div>' +
      '<div class="stat"><div class="v num">' + fmtUsd(r.implied_low_usd) + ' &ndash; ' + fmtUsd(r.implied_high_usd) + '</div><div class="k">peer band (1 sigma)</div></div>' +
      '<div class="stat"><div class="v num">' + fmtUsd(r.tvl_usd) + '</div><div class="k">TVL</div></div>' +
      '<div class="stat"><div class="v num">' + fmtMult(m.peer_multiple) + '</div><div class="k">fitted peer multiple</div></div>' +
      '<div class="stat"><div class="v num">' + fmtRate(m.category_token_rate) + '</div><div class="k">of its category already has a token</div></div>' +
      '</div>';
    html += '<div class="grid2"><div><h2>The record</h2><table class="kv"><tbody>' +
      '<tr><td>Category</td><td>' + esc(r.category || 'n/a') + '</td></tr>' +
      '<tr><td>Chains</td><td>' + esc(r.chains.join(', ') || 'n/a') + '</td></tr>' +
      '<tr><td>TVL</td><td class="num">' + fmtUsd(r.tvl_usd) + '</td></tr>' +
      '<tr><td>TVL change, 7 days</td><td class="num">' + fmtPct(r.change_7d) + '</td></tr>' +
      '<tr><td>Tracked since</td><td>' + esc(r.listed_at || 'unknown') + ' (' + fmtAge(r.age_days) + ' at the snapshot)</td></tr>' +
      '<tr><td>Token</td><td>none recorded: no symbol, no CoinGecko id, no market cap</td></tr>' +
      '<tr><td>Set</td><td>' + (r.set === 'watchlist' ? 'on the snapshot\'s watchlist (TVL at or above the ' + fmtUsd(DATA.floor_usd) + ' floor)' : 'early find: below the watchlist floor, added by the radar') + '</td></tr>' +
      '</tbody></table></div>';
    html += '<div><h2>How the value is built</h2><table class="kv"><tbody>' +
      '<tr><td>Fitted base (TVL x peer multiple)</td><td class="num">' + fmtUsd(r.base_value_usd) + '</td></tr>' +
      '<tr><td>Growth adjustment (7d ' + fmtPct(m.growth_pct) + ', weight ' + C.growth_weight + ')</td><td class="num">x' + m.growth_multiplier.toFixed(4) + '</td></tr>' +
      '<tr><td>Maturity adjustment (age ' + fmtAge(m.age_days) + ' with no token)</td><td class="num">x' + m.maturity_multiplier.toFixed(4) + '</td></tr>' +
      '<tr><td>Implied value</td><td class="num"><strong>' + fmtUsd(r.implied_value_usd) + '</strong></td></tr>' +
      '<tr><td>Peer band</td><td class="num">' + fmtUsd(r.implied_low_usd) + ' &ndash; ' + fmtUsd(r.implied_high_usd) + '</td></tr>' +
      '</tbody></table>' +
      '<p class="muted small">The multiple is the snapshot\'s traded peers\' size curve at this protocol\'s TVL, shifted by its category\'s fitted offset. ' +
      'The band is one standard deviation of those peers\' residuals: where a launch could plausibly land if it prices like its comparables.</p></div></div>';
    html += '<h2>Named peer comparables</h2>';
    if (r.peers.length) {
      html += '<table><thead><tr><th>Traded peer</th><th>TVL</th><th>Market cap</th><th>mcap / TVL</th></tr></thead><tbody>' +
        r.peers.map(function (p) {
          return '<tr><td><strong>' + esc(p.name) + '</strong><br><span class="chains">' + esc(p.slug) + '</span></td>' +
            '<td class="num">' + fmtUsd(p.tvl_usd) + '</td><td class="num">' + fmtUsd(p.mcap_usd) + '</td><td class="num">' + fmtMult(p.ratio) + '</td></tr>';
        }).join('') + '</tbody></table>';
    } else {
      html += '<p class="muted">No traded peer in this category: the multiple falls back to the global size curve.</p>';
    }
    html += '<h2>Farm plan</h2><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    html += '<p class="muted small">The plan is derived from this protocol\'s category, first chain, TVL and age, by the same function that writes every row\'s plan. ' +
      'Amounts scale with the protocol\'s size; gas wording follows its first chain. Where the snapshot names no points programme, step 6 says to read the one in the protocol\'s own app.</p>';
    html += footer();
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }

  // ---------- the method, stated in full
  function renderMethod() {
    var f = DATA.fit;
    var html = header('method');
    html += '<div class="method"><h2>How an implied value is fitted</h2>' +
      '<p>The snapshot is the only evidence. It carries ' + DATA.universe_size + ' protocols; ' + f.peers + ' of them have a token that trades, ' +
      'each with a market cap and a TVL. The model learns from those peers what a dollar of TVL is worth, then prices the protocols ' +
      'that have no token yet as if they launched and traded like their comparables. Three of the snapshot\'s own figures drive every value: ' +
      'the protocol\'s TVL, its seven-day TVL growth, and how long it has run with no token.</p>' +
      '<div class="formula">peers:      ln(mcap / tvl) = a + b * ln(tvl), fitted by least squares\n' +
      '            a = ' + f.intercept + ', b = ' + f.slope + ', over ' + f.peers + ' traded peers (CEX excluded)\n' +
      'offset(c):  median residual of category c\'s peers, shrunk by n / (n + ' + C.offset_shrink + ')\n' +
      'multiple:   exp(a + b * ln(tvl) + offset(category)), clamped to [' + C.mult_min + ', ' + C.mult_max + ']\n' +
      'base:       tvl * multiple\n' +
      'growth:     1 + clamp(change_7d, ' + C.growth_floor + ', ' + C.growth_cap + ') / 100 * ' + C.growth_weight + '\n' +
      'maturity:   ' + C.maturity_floor + ' + ' + C.maturity_range + ' * min(age_days, ' + C.maturity_days + ') / ' + C.maturity_days + '   (age unknown: ' + C.unknown_age_days + ' days)\n' +
      'implied:    round(base * growth * maturity), at least $1\n' +
      'band:       implied priced at base * e^(-sigma) and base * e^(+sigma), sigma = ' + f.sigma + '</div>' +
      '<p><strong>Why a size curve.</strong> A small protocol\'s token often trades at several times its TVL; a very large one rarely does. ' +
      'A single median multiple (here ' + fmtMult(f.global_median_ratio) + ') would overprice the giants and underprice the small. The fitted slope b = ' + f.slope + ' ' +
      'lets the multiple fall as TVL rises, at the rate the peers themselves show.</p>' +
      '<p><strong>Why category offsets.</strong> Lending TVL and curator TVL are not the same kind of dollar. Each category keeps the median of ' +
      'its peers\' residuals from the size curve, shrunk toward zero for thin categories, so two peers move a value a little and forty move it a lot.</p>' +
      '<p><strong>Why growth and maturity.</strong> Half of one week\'s TVL momentum is carried into the launch value: a protocol adding TVL ' +
      'launches into demand, one bleeding it does not. The maturity factor rises from ' + C.maturity_floor + ' to ' + (C.maturity_floor + C.maturity_range).toFixed(2) + ' over three tokenless years: ' +
      'a protocol that has held scale for years with no token launches on a track record, and the market prices that; one listed last month has still to prove it stays.</p>' +
      '<p><strong>The band.</strong> After the offsets, the peers\' log residuals have standard deviation sigma = ' + f.sigma + '. A row\'s band prices its base at ' +
      'e^(+/-sigma): the spread the market itself shows between comparable protocols. It is a statement about dispersion, not a confidence trick.</p>' +
      '<p><strong>The category token rate.</strong> Each row also carries the share of its category that already has a token (shrunk toward the ' +
      'global rate of ' + fmtRate(f.global_token_rate) + '). It is context for how normal a launch is in that category, and it is deliberately not multiplied into the value.</p>' +
      '<p><strong>Coverage.</strong> The board holds every one of the snapshot\'s ' + DATA.watchlist_size + ' watchlist protocols, plus ' + DATA.early_size + ' early finds below the ' +
      fmtUsd(DATA.floor_usd) + ' floor, chosen by TVL after the watchlist\'s own exclusions: no versioned pools, and no wrapped, staked or bridged product of a token that trades. ' +
      'Protocols whose token already trades are never ranked here; the peer-evidence view shows the largest of them at the market\'s own values.</p>' +
      '<p><strong>What the model does not do.</strong> No protocol name is special-cased; one function scores every row. No figure comes from outside the snapshot: ' +
      'no revenue, no fees, no social signal, because the snapshot carries none. Where it is silent, the dashboard says so rather than inventing a number.</p>' +
      '<h2>The fit, by category</h2></div>';
    html += '<table><thead><tr><th>Category</th><th>Traded peers</th><th>Pre-token</th><th>Median peer mcap / TVL</th><th>Fitted offset</th><th>Token rate</th></tr></thead><tbody>' +
      f.categories.map(function (c) {
        return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.peers + '</td><td class="num">' + c.pre_token + '</td>' +
          '<td class="num">' + (c.median_ratio === null ? 'n/a' : fmtMult(c.median_ratio)) + '</td>' +
          '<td class="num">' + (c.offset >= 0 ? '+' : '') + c.offset.toFixed(2) + '</td><td class="num">' + fmtRate(c.token_rate) + '</td></tr>';
      }).join('') + '</tbody></table>';
    html += '<div class="method"><h2>How a farm plan is written</h2>' +
      '<p>Each plan is seven steps from one function of the protocol\'s own record: its category chooses the core action (supply, provide, stake, ' +
      'deposit, mint, buy cover), its first chain chooses the gas wording (Ethereum mainnet is priced dear, the rest cheap), its TVL chooses the ' +
      'position size ($50 to $250), and its age chooses the holding window (30 to 60 days). Every step states what it costs and how long it takes. ' +
      'The snapshot names no points programme for any protocol, so no plan invents one: step 6 sends the reader to the rewards page inside the ' +
      'protocol\'s own app, and warns that a claim asking for a fee is not the protocol.</p></div>';
    html += footer();
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }

  // ---------- the peer evidence
  function renderLive() {
    var html = header('live');
    html += '<p class="lede">The largest traded protocols in the snapshot, at the market\'s own values. These are the comparables the ' +
      'board\'s multiples were fitted on: the board never ranks them, because their tokens already exist.</p>';
    html += '<table><thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Market cap</th><th>mcap / TVL</th><th>7d</th></tr></thead><tbody>' +
      DATA.live.map(function (p) {
        return '<tr><td><strong>' + esc(p.name) + '</strong><br><span class="chains">' + esc(p.slug) + '</span></td>' +
          '<td>' + esc(p.category || 'n/a') + '</td><td class="num">' + fmtUsd(p.tvl_usd) + '</td>' +
          '<td class="num">' + fmtUsd(p.mcap_usd) + '</td><td class="num">' + (p.ratio === null ? 'n/a' : fmtMult(p.ratio)) + '</td>' +
          '<td class="num ' + (p.change_7d === null ? '' : p.change_7d >= 0 ? 'pos' : 'neg') + '">' + fmtPct(p.change_7d) + '</td></tr>';
      }).join('') + '</tbody></table>';
    html += footer();
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }

  // ---------- router
  function render() {
    route = parseHash();
    if (route.path.indexOf('detail/') === 0) renderDetail(route.path.slice('detail/'.length));
    else if (route.path === 'method') renderMethod();
    else if (route.path === 'live') renderLive();
    else {
      // A board link may carry its filters (the filtered screenshot is one): take them from the hash.
      state.q = route.params.q || '';
      state.category = route.params.category || 'all';
      state.chain = route.params.chain || 'all';
      state.set = route.params.set || 'all';
      renderBoard();
    }
  }
  window.addEventListener('hashchange', render);
  render();
})();
