// ============================================================
// The Fantasy Sanctuary - Dynasty Trade Calculator (merged)
// Replaces tfs-calculator.js + tfs-sleeper-suite.js on the
// Dynasty Trade Calculator and Sleeper Trade Calculator pages.
//
// The page only needs:
//   <link rel="stylesheet" href=".../tfs-trade-calculator.css">
//   <div id="tfs-trade-calc"></div>
//   <script src=".../html2canvas.min.js"></script>
//   <script src=".../tfs-trade-calculator.js"></script>
//
// Everything is built and wired up here, so WordPress never
// touches the JavaScript. Kept to plain ASCII on purpose.
// ============================================================
(function () {
  'use strict';

  var BUILD_VERSION = 'tc-2026-12-17.1';
  if (window.console) console.log('[TFS Trade Calculator] build ' + BUILD_VERSION);

  var CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQSHDN2QSRWf9QQpAB395HyNHstIXC9LYh_7d23i6zeS-uLqkDgjYSR1SVwdUgtqKIwHzuN26N1uH3s/pub?output=csv';
  var SLEEPER = 'https://api.sleeper.app/v1';
  var PLAYERS_KEY = 'tfs_sleeper_players_v1';   // shared with the other Sleeper tools
  var USERNAME_KEY = 'tfs_sleeper_username';
  var FAIR_PCT = 0.05;                          // within 5% of the bigger side = fair
  var FAIR_MIN = 5;                             // and never stricter than 5 points

  var root = document.getElementById('tfs-trade-calc');
  if (!root) return;

  // -- State ---------------------------------------------------
  var S = {
    players: [],
    fmt: 'sf',
    settings: { teamSize: null, tepLevel: null, start2TEs: false, sixPtPass: false,
                pointPerCarry: false, pointPerFirstDown: false, tieredPPR: false },
    give: [],
    get: [],
    results: [],
    suggestions: [],
    sleeper: null,     // { league, teams, mine:{label,assets}, theirs:{label,assets} }
    sl: { userId: null, leagues: [], lg: null, users: {}, rosters: [], rosterIds: [],
          traded: [], drafts: [], teams: [] }
  };

  // -- Small helpers ------------------------------------------
  function $(sel) { return root.querySelector(sel); }
  function el(name) { return root.querySelector('[data-el="' + name + '"]'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function parseNum(s) {
    if (!s) return 0;
    var n = parseFloat(String(s).replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? 0 : n;
  }
  function fmtNum(n) { return Math.round(n).toLocaleString('en-GB'); }
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function recall(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  function toast(msg) {
    var t = document.getElementById('tfs-toast');
    if (!t) { t = document.createElement('div'); t.id = 'tfs-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  // -- Values --------------------------------------------------
  function multipliers() {
    var st = S.settings, m = { QB: 1, RB: 1, WR: 1, TE: 1, PICK: 1 };
    if (st.teamSize === '8')  { m.QB *= 0.75; m.TE *= 0.90; m.PICK *= 1.25; }
    if (st.teamSize === '10') { m.QB *= 0.90; m.PICK *= 1.10; }
    if (st.teamSize === '14') { m.QB *= 1.10; m.PICK *= 0.95; }
    if (st.teamSize === '16') { m.QB *= 1.25; m.RB *= 1.05; m.TE *= 1.10; m.PICK *= 0.90; }
    if (st.tepLevel === '1pt')   { m.TE *= 1.10; }
    if (st.tepLevel === '1.5pt') { m.TE *= 1.25; }
    if (st.tepLevel === '2pt')   { m.TE *= 1.40; m.PICK *= 1.05; }
    if (st.start2TEs)         { m.TE *= 1.50; }
    if (st.sixPtPass)         { m.QB *= 1.05; }
    if (st.pointPerCarry)     { m.QB *= 1.20; m.RB *= 1.50; m.PICK *= 1.05; }
    if (st.pointPerFirstDown) { m.RB *= 1.10; m.WR *= 1.20; m.TE *= 1.15; m.PICK *= 1.05; }
    if (st.tieredPPR)         { m.RB *= 0.95; m.WR *= 1.20; m.TE *= 1.10; }
    return m;
  }

  function baseValue(p) {
    if (p.pos === 'QB' || p.pos === 'PICK') return S.fmt === 'sf' ? p.sf : p.qb1;
    // TE: the sheet's TE-premium column applies once any TEp level is chosen.
    // 0.5pt is the base sheet value; higher levels add a multiplier.
    if (p.pos === 'TE') return S.settings.tepLevel ? p.tep : p.ppr;
    return p.sf;
  }

  function value(p) { return Math.round(baseValue(p) * (multipliers()[p.pos] || 1)); }
  function sum(list) { return list.reduce(function (s, p) { return s + value(p); }, 0); }

  function parseCSV(text) {
    var lines = text.split('\n'), out = [], seen = {};
    function add(p) {
      var k = p.name.toLowerCase();
      if (seen[k]) return;
      seen[k] = 1; out.push(p);
    }
    for (var i = 1; i < lines.length; i++) {
      var c = lines[i].split(',').map(function (x) { return x.trim().replace(/^"|"$/g, ''); });
      if (c[0] && c[0].length > 1) add({ name: c[0], pos: 'QB', sf: parseNum(c[1]), qb1: parseNum(c[2]), tep: parseNum(c[1]), ppr: parseNum(c[1]) });
      if (c[4] && c[4].length > 1) { var rb = parseNum(c[5]); add({ name: c[4], pos: 'RB', sf: rb, qb1: rb, tep: rb, ppr: rb }); }
      if (c[7] && c[7].length > 1) { var wr = parseNum(c[8]); add({ name: c[7], pos: 'WR', sf: wr, qb1: wr, tep: wr, ppr: wr }); }
      if (c[10] && c[10].length > 1) add({ name: c[10], pos: 'TE', sf: parseNum(c[11]), qb1: parseNum(c[11]), tep: parseNum(c[11]), ppr: parseNum(c[12]) });
      if (c[14] && c[14].length > 1) add({ name: c[14], pos: 'PICK', sf: parseNum(c[15]), qb1: parseNum(c[16]), tep: parseNum(c[15]), ppr: parseNum(c[16]) });
    }
    return out;
  }

  function loadValues() {
    var dot = el('dot'), txt = el('status');
    dot.className = 'tc-dot'; txt.textContent = 'Loading values\u2026';
    return fetch(CSV_URL + '&t=' + Date.now())
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(function (t) {
        S.players = parseCSV(t);
        // Re-point anything already in the trade at the fresh values
        ['give', 'get'].forEach(function (side) {
          S[side] = S[side].map(function (p) { return findByName(p.name) || p; });
        });
        dot.className = 'tc-dot live';
        txt.textContent = fmtNum(S.players.length) + ' values loaded \u00b7 ' +
          new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        renderAll();
      })
      .catch(function (e) {
        dot.className = 'tc-dot err';
        txt.textContent = 'Values failed to load. Tap refresh to try again.';
        if (window.console) console.error(e);
      });
  }

  function findByName(name) {
    for (var i = 0; i < S.players.length; i++) if (S.players[i].name === name) return S.players[i];
    return null;
  }

  // -- Skeleton ------------------------------------------------
  function settingsHTML() {
    function seg(label, key, opts, note) {
      return '<div class="tc-set-row"><div class="tc-set-label">' + label + (note ? ' <span class="tc-note">' + note + '</span>' : '') + '</div>' +
        '<div class="seg seg-wrap">' + opts.map(function (o) {
          return '<button type="button" data-set="' + key + ':' + o[0] + '">' + o[1] + '</button>';
        }).join('') + '</div></div>';
    }
    return seg('Teams', 'teamSize', [['8', '8'], ['10', '10'], ['12', '12'], ['14', '14'], ['16', '16']]) +
      seg('TE premium', 'tepLevel', [['0.5pt', '0.5'], ['1pt', '1.0'], ['1.5pt', '1.5'], ['2pt', '2.0']], '(0.5 = base sheet values)') +
      '<div class="tc-set-row"><div class="tc-set-label">Scoring</div><div class="seg seg-wrap">' +
        [['sixPtPass', '6pt pass TD'], ['pointPerCarry', 'Point per carry'], ['pointPerFirstDown', 'Point per 1st down'],
         ['tieredPPR', 'Tiered PPR'], ['start2TEs', 'Start 2 TEs']].map(function (b) {
          return '<button type="button" data-bonus="' + b[0] + '">' + b[1] + '</button>';
        }).join('') +
      '</div></div>' +
      '<div class="tc-mults" data-el="mults" hidden></div>' +
      '<p class="tc-hint">Leave these off for a standard 12-team PPR league.</p>';
  }

  function sideHTML(side, title, hint) {
    return '<section class="panel tc-side side-' + side + '" aria-label="' + title + '">' +
      '<div class="tc-side-head"><h3>' + title + '</h3><span class="tc-total" data-el="total-' + side + '">0</span></div>' +
      '<div class="tc-team-name" data-el="team-' + side + '" hidden></div>' +
      '<div class="tc-list" data-el="list-' + side + '"><div class="tc-empty">' + hint + '</div></div>' +
      '<div class="tc-pool" data-el="pool-' + side + '" hidden></div>' +
      '</section>';
  }

  function buildSkeleton() {
    root.classList.add('tfs-tc');
    root.innerHTML =
      '<header class="tc-head">' +
        '<div>' +
          '<span class="tc-badge">&#127796; Dynasty Island values</span>' +
          '<h1 class="tc-title">Dynasty Trade Calculator</h1>' +
          '<p class="tc-sub">Add what you give and what you get. Load your Sleeper league to trade from real rosters.</p>' +
        '</div>' +
        '<div class="status-chip"><span class="tc-dot" data-el="dot"></span><span data-el="status">Loading values&hellip;</span>' +
          '<button type="button" class="tc-icon" data-act="refresh" aria-label="Refresh values" title="Refresh values">&#8635;</button></div>' +
      '</header>' +

      '<div class="tc-bar">' +
        '<div class="seg" role="group" aria-label="League format">' +
          '<button type="button" data-fmt="sf" class="on">Superflex</button>' +
          '<button type="button" data-fmt="qb">1QB</button>' +
        '</div>' +
        '<button type="button" class="tc-toggle" data-act="toggle-settings" aria-expanded="false" aria-controls="tc-settings">' +
          'League settings <span class="tc-toggle-sum" data-el="settings-sum">Standard</span> <span class="tc-caret">&#9662;</span></button>' +
        '<button type="button" class="tc-toggle" data-act="toggle-sleeper" aria-expanded="false" aria-controls="tc-sleeper">' +
          'Load Sleeper league <span class="tc-toggle-sum" data-el="sleeper-sum"></span> <span class="tc-caret">&#9662;</span></button>' +
      '</div>' +

      '<div class="panel tc-drawer" id="tc-settings" data-el="settings" hidden>' + settingsHTML() + '</div>' +

      '<div class="panel tc-drawer" id="tc-sleeper" data-el="sleeper" hidden>' +
        '<div class="tc-sl-row">' +
          '<input type="text" data-el="sl-input" placeholder="Sleeper username or league ID" autocomplete="off" aria-label="Sleeper username or league ID">' +
          '<button type="button" class="btn" data-act="sl-find">Find leagues</button>' +
        '</div>' +
        '<div class="tc-sl-row" data-el="sl-league-row" hidden>' +
          '<select data-el="sl-league" aria-label="League"></select>' +
          '<button type="button" class="btn" data-act="sl-load">Load league</button>' +
        '</div>' +
        '<div class="tc-sl-row tc-sl-teams" data-el="sl-team-row" hidden>' +
          '<label>Your team<select data-el="sl-mine"></select></label>' +
          '<label>Trading with<select data-el="sl-theirs"></select></label>' +
        '</div>' +
        '<div class="tc-sl-status" data-el="sl-status" role="status"></div>' +
        '<button type="button" class="tc-textbtn" data-act="sl-clear" data-el="sl-clear" hidden>Stop using this league</button>' +
      '</div>' +

      '<div class="tc-search">' +
        '<input type="search" data-el="search" placeholder="Search a player or pick" autocomplete="off" aria-label="Search a player or pick">' +
        '<div class="tc-results" data-el="results" role="listbox" hidden></div>' +
      '</div>' +

      '<div class="tc-sides">' +
        sideHTML('give', 'You give', 'Search above and tap <b>Give</b>') +
        sideHTML('get', 'You get', 'Search above and tap <b>Get</b>') +
      '</div>' +

      '<div class="panel tc-result" data-el="result" hidden aria-live="polite">' +
        '<div class="tc-verdict" data-el="verdict"></div>' +
        '<div class="tc-meter" aria-hidden="true"><span class="m-give" data-el="m-give"></span><span class="m-get" data-el="m-get"></span></div>' +
        '<div class="tc-result-foot">' +
          '<span class="tc-split" data-el="split"></span>' +
          '<div class="tc-actions">' +
            '<button type="button" class="btn btn-primary" data-act="share">Share this trade</button>' +
            '<button type="button" class="btn btn-ghost" data-act="clear">Clear</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="panel tc-balancer" data-el="balancer" hidden></div>';
  }

  // -- Rendering ----------------------------------------------
  function posClass(pos) { return 'pos pos-' + String(pos || '').toLowerCase(); }
  function posLabel(pos) { return pos === 'PICK' ? 'PICK' : pos; }

  function inTrade(p) {
    return S.give.concat(S.get).some(function (x) { return x.name === p.name; });
  }

  function renderSide(side) {
    var list = S[side], box = el('list-' + side);
    el('total-' + side).textContent = fmtNum(sum(list));
    if (!list.length) {
      box.innerHTML = '<div class="tc-empty">Search above and tap <b>' + (side === 'give' ? 'Give' : 'Get') + '</b>' +
        (S.sleeper ? ', or tap ' + (side === 'give' ? 'your' : 'their') + ' roster below' : '') + '</div>';
      return;
    }
    box.innerHTML = list.map(function (p, i) {
      return '<div class="tc-chip">' +
        '<span class="' + posClass(p.pos) + '">' + posLabel(p.pos) + '</span>' +
        '<span class="tc-name">' + esc(p.name) + '</span>' +
        '<span class="tc-val">' + fmtNum(value(p)) + '</span>' +
        '<button type="button" class="tc-x" data-rem="' + side + ':' + i + '" aria-label="Remove ' + esc(p.name) + '">&times;</button>' +
        '</div>';
    }).join('');
  }

  function verdict() {
    var g = sum(S.give), t = sum(S.get), diff = t - g, big = Math.max(g, t);
    var fair = Math.abs(diff) <= Math.max(big * FAIR_PCT, FAIR_MIN);
    return { give: g, get: t, diff: diff, fair: fair, total: g + t };
  }

  function renderResult() {
    var box = el('result');
    if (!S.give.length && !S.get.length) { box.hidden = true; return; }
    box.hidden = false;
    var v = verdict(), head, sub, cls;
    if (!S.give.length || !S.get.length) {
      head = S.give.length ? 'Now add what you get' : 'Now add what you give';
      sub = 'The verdict appears once both sides have something in them.';
      cls = 'neutral';
    } else if (v.fair) {
      head = 'Fair trade';
      sub = 'The two sides are within 5% of each other.';
      cls = 'fair';
    } else if (v.diff > 0) {
      head = 'You win this trade';
      sub = 'You get ' + fmtNum(v.diff) + ' more value than you give.';
      cls = 'win';
    } else {
      head = 'You overpay';
      sub = 'You give ' + fmtNum(-v.diff) + ' more value than you get.';
      cls = 'lose';
    }
    el('verdict').className = 'tc-verdict ' + cls;
    el('verdict').innerHTML = '<strong>' + head + '</strong><span>' + sub + '</span>';
    var pctGet = v.total ? Math.round((v.get / v.total) * 100) : 50;
    el('m-give').style.width = (100 - pctGet) + '%';
    el('m-get').style.width = pctGet + '%';
    el('split').textContent = v.total ? 'You get ' + pctGet + '% of the total value' : '';
  }

  // Suggestions to even the trade up.
  function renderBalancer() {
    var box = el('balancer');
    S.suggestions = [];
    if (!S.give.length || !S.get.length || !S.players.length) { box.hidden = true; return; }
    var v = verdict();
    if (v.fair) { box.hidden = true; return; }
    var gap = Math.abs(v.diff);
    // You get more -> you add to what you give. You give more -> ask for more.
    var side = v.diff > 0 ? 'give' : 'get';
    var pool = S.sleeper ? (side === 'give' ? S.sleeper.mine.assets : S.sleeper.theirs.assets) : S.players;
    var cands = pool.filter(function (p) {
      var val = value(p);
      return val > gap * 0.15 && val <= gap * 1.35 && (p.pos === 'PICK' ? true : !inTrade(p));
    });
    cands.sort(function (a, b) { return Math.abs(value(a) - gap) - Math.abs(value(b) - gap); });
    // One entry per pick name
    var seen = {};
    S.suggestions = cands.filter(function (p) { if (seen[p.name]) return false; seen[p.name] = 1; return true; }).slice(0, 8);

    var title = side === 'give'
      ? 'To make it fair, add one of these' + (S.sleeper ? ' from your roster' : '')
      : 'To make it fair, ask ' + (S.sleeper ? 'them' : '') + ' for one of these';
    var where = S.sleeper ? (side === 'give' ? ' on your roster' : ' on their roster') : '';
    box.hidden = false;
    box.innerHTML = '<div class="tc-bal-head"><h3>' + title.replace('ask  for', 'ask for') + '</h3><span>about ' + fmtNum(gap) + ' needed &middot; tap to add</span></div>' +
      (S.suggestions.length
        ? '<div class="tc-bal-grid">' + S.suggestions.map(function (p, i) {
            return '<button type="button" class="tc-chip tc-chip-btn" data-sugg="' + side + ':' + i + '">' +
              '<span class="' + posClass(p.pos) + '">' + posLabel(p.pos) + '</span>' +
              '<span class="tc-name">' + esc(p.name) + '</span>' +
              '<span class="tc-val">' + fmtNum(value(p)) + '</span></button>';
          }).join('') + '</div>'
        : '<div class="tc-empty">Nothing' + where + ' sits close to that gap. Try swapping a piece instead.</div>');
  }

  function renderResults() {
    var input = el('search'), box = el('results'), q = input.value.trim().toLowerCase();
    if (!q) { box.hidden = true; S.results = []; return; }
    S.results = S.players
      .filter(function (p) { return p.name.toLowerCase().indexOf(q) !== -1; })
      .sort(function (a, b) { return value(b) - value(a); })
      .slice(0, 12);
    box.hidden = false;
    if (!S.results.length) { box.innerHTML = '<div class="tc-none">No players or picks found</div>'; return; }
    box.innerHTML = S.results.map(function (p, i) {
      var used = p.pos !== 'PICK' && inTrade(p);
      return '<div class="tc-res" role="option">' +
        '<span class="' + posClass(p.pos) + '">' + posLabel(p.pos) + '</span>' +
        '<span class="tc-name">' + esc(p.name) + '</span>' +
        '<span class="tc-val">' + fmtNum(value(p)) + '</span>' +
        (used
          ? '<span class="tc-used">In trade</span>'
          : '<button type="button" class="tc-add add-give" data-add="give:' + i + '" aria-label="Add ' + esc(p.name) + ' to You give">Give</button>' +
            '<button type="button" class="tc-add add-get" data-add="get:' + i + '" aria-label="Add ' + esc(p.name) + ' to You get">Get</button>') +
        '</div>';
    }).join('');
  }

  function renderPools() {
    ['give', 'get'].forEach(function (side) {
      var box = el('pool-' + side), nameEl = el('team-' + side);
      if (!S.sleeper) { box.hidden = true; nameEl.hidden = true; return; }
      var team = side === 'give' ? S.sleeper.mine : S.sleeper.theirs;
      nameEl.hidden = false;
      nameEl.textContent = team.label;
      var assets = team.assets.slice().sort(function (a, b) { return value(b) - value(a); });
      team.sorted = assets;
      box.hidden = false;
      box.innerHTML = '<div class="tc-pool-head">' + (side === 'give' ? 'Your roster' : 'Their roster') + ' &middot; tap to add</div>' +
        '<div class="tc-pool-list">' + assets.map(function (p, i) {
          var used = p.pos !== 'PICK' && inTrade(p);
          return '<button type="button" class="tc-pchip' + (used ? ' used' : '') + '" data-pool="' + side + ':' + i + '"' + (used ? ' disabled' : '') + '>' +
            '<span class="' + posClass(p.pos) + '">' + posLabel(p.pos) + '</span>' +
            '<span class="tc-name">' + esc(p.name) + '</span>' +
            '<span class="tc-val">' + fmtNum(value(p)) + '</span></button>';
        }).join('') + '</div>' +
        (team.note ? '<div class="tc-pool-note">' + team.note + '</div>' : '');
    });
  }

  function renderSettingsState() {
    var st = S.settings;
    root.querySelectorAll('[data-set]').forEach(function (b) {
      var kv = b.getAttribute('data-set').split(':');
      var on = st[kv[0]] === kv[1];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    root.querySelectorAll('[data-bonus]').forEach(function (b) {
      var on = !!st[b.getAttribute('data-bonus')];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    root.querySelectorAll('[data-fmt]').forEach(function (b) {
      var on = b.getAttribute('data-fmt') === S.fmt;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    var active = [];
    if (st.teamSize) active.push(st.teamSize + '-team');
    if (st.tepLevel) active.push(st.tepLevel.replace('pt', '') + ' TEP');
    if (st.sixPtPass) active.push('6pt pass TD');
    if (st.pointPerCarry) active.push('PPC');
    if (st.pointPerFirstDown) active.push('PP1D');
    if (st.tieredPPR) active.push('Tiered PPR');
    if (st.start2TEs) active.push('2 TE');
    el('settings-sum').textContent = active.length ? active.join(' \u00b7 ') : 'Standard';

    var mb = el('mults'), m = multipliers();
    if (!active.length) { mb.hidden = true; return; }
    mb.hidden = false;
    var changes = ['QB', 'RB', 'WR', 'TE', 'PICK'].map(function (p) {
      var pct = Math.round((m[p] - 1) * 100);
      return pct ? '<span class="' + posClass(p) + '">' + p + ' ' + (pct > 0 ? '+' : '') + pct + '%</span>' : '';
    }).join('');
    mb.innerHTML = 'Value changes: ' + (changes || '<span>none, these match the base values</span>');
  }

  function renderAll() {
    renderSettingsState();
    renderSide('give');
    renderSide('get');
    renderResult();
    renderBalancer();
    renderPools();
    if (!el('results').hidden) renderResults();
  }

  // -- Trade actions ------------------------------------------
  function add(side, p) {
    if (!p) return;
    if (p.pos !== 'PICK' && inTrade(p)) { toast(p.name + ' is already in the trade'); return; }
    S[side].push(p);
    renderAll();
  }

  // -- Sleeper -------------------------------------------------
  function slStatus(msg, type) {
    var e = el('sl-status');
    e.textContent = msg || '';
    e.className = 'tc-sl-status' + (type ? ' ' + type : '');
  }
  function getJSON(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/[.'\u2019`\-]/g, '')
      .replace(/\s+(jr|sr|ii|iii|iv|v)$/, '')
      .replace(/\s+/g, ' ').trim();
  }

  var PLAYERS_MAP = null;
  function playersMap() {
    if (PLAYERS_MAP) return Promise.resolve(PLAYERS_MAP);
    try {
      var raw = recall(PLAYERS_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && o.t && o.d && Date.now() - o.t < 7 * 864e5) { PLAYERS_MAP = o.d; return Promise.resolve(PLAYERS_MAP); }
      }
    } catch (e) {}
    slStatus('Downloading the Sleeper player list (one-off, about 5MB)\u2026');
    return getJSON(SLEEPER + '/players/nfl').then(function (full) {
      var slim = {};
      Object.keys(full).forEach(function (pid) {
        var p = full[pid];
        if (!p || ['QB', 'RB', 'WR', 'TE'].indexOf(p.position) === -1) return;
        var nm = p.full_name || ((p.first_name || '') + ' ' + (p.last_name || '')).trim();
        if (nm) slim[pid] = { n: nm, p: p.position };
      });
      PLAYERS_MAP = slim;
      store(PLAYERS_KEY, JSON.stringify({ t: Date.now(), d: slim }));
      return slim;
    });
  }

  function valueIndex() {
    var idx = {};
    S.players.forEach(function (p) { var k = norm(p.name); (idx[k] = idx[k] || []).push(p); });
    return idx;
  }
  function matchPlayer(idx, name, pos) {
    var arr = idx[norm(name)];
    if (!arr || !arr.length) return null;
    var byPos = arr.filter(function (p) { return p.pos === pos; });
    var pick = (byPos.length ? byPos : arr).slice().sort(function (a, b) { return (b.sf || 0) - (a.sf || 0); });
    return pick[0];
  }

  // Draft picks
  function parsePick(name) {
    var ym = name.match(/\b(20\d{2})\b/) || name.match(/\b(\d{2})\b/);
    var y = ym ? (ym[1].length === 2 ? '20' + ym[1] : ym[1]) : null;
    var m = name.match(/(\d)\s*(?:st|nd|rd|th)\b/i) || name.match(/round\s*(\d)/i) || name.match(/\br(\d)\b/i) || name.match(/\b(\d)\.\d/);
    var tier = /early/i.test(name) ? 'early' : (/late/i.test(name) ? 'late' : (/mid/i.test(name) ? 'mid' : 'plain'));
    return { year: y, round: m ? m[1] : null, tier: tier };
  }
  function pickIndex() {
    var idx = {};
    S.players.forEach(function (p) {
      if (p.pos !== 'PICK') return;
      var pp = parsePick(p.name);
      if (!pp.year || !pp.round) return;
      idx[pp.year] = idx[pp.year] || {};
      idx[pp.year][pp.round] = idx[pp.year][pp.round] || {};
      idx[pp.year][pp.round][pp.tier] = p;
    });
    return idx;
  }
  function ownedPicks(rosterId) {
    var sl = S.sl, idx = pickIndex(), season = parseInt(sl.lg.season, 10) || new Date().getFullYear();
    var maxDrafted = 0;
    (sl.drafts || []).forEach(function (d) {
      if (d && d.status === 'complete') { var ds = parseInt(d.season, 10); if (ds > maxDrafted) maxDrafted = ds; }
    });
    var start = maxDrafted ? maxDrafted + 1
      : (['in_season', 'complete', 'post_season'].indexOf(sl.lg.status) !== -1 ? season + 1 : season);
    var owners = {};
    (sl.traded || []).forEach(function (t) { owners[t.season + '|' + t.round + '|' + t.roster_id] = t.owner_id; });
    var out = [];
    Object.keys(idx).filter(function (y) { return parseInt(y, 10) >= start; }).sort().forEach(function (y) {
      Object.keys(idx[y]).forEach(function (r) {
        var slot = idx[y][r], ref = slot.plain || slot.mid || slot.early || slot.late;
        if (!ref) return;
        sl.rosterIds.forEach(function (orig) {
          var key = y + '|' + r + '|' + orig;
          var owner = owners[key] != null ? owners[key] : orig;
          if (String(owner) === String(rosterId)) out.push(ref);
        });
      });
    });
    return out;
  }

  function applyLeagueSettings(lg) {
    var rp = lg.roster_positions || [], sc = lg.scoring_settings || {}, st = S.settings, applied = [];
    var sf = rp.indexOf('SUPER_FLEX') !== -1 || rp.filter(function (x) { return x === 'QB'; }).length >= 2;
    S.fmt = sf ? 'sf' : 'qb';
    applied.push(sf ? 'Superflex' : '1QB');
    var n = lg.total_rosters || 12, best = '12', bd = 99;
    [8, 10, 12, 14, 16].forEach(function (s) { if (Math.abs(s - n) < bd) { bd = Math.abs(s - n); best = String(s); } });
    st.teamSize = best; applied.push(best + '-team');
    var bte = +(sc.bonus_rec_te || 0);
    st.tepLevel = bte >= 1.75 ? '2pt' : bte >= 1.25 ? '1.5pt' : bte >= 0.75 ? '1pt' : bte >= 0.25 ? '0.5pt' : null;
    if (st.tepLevel) applied.push(st.tepLevel.replace('pt', '') + ' TEP');
    st.sixPtPass = (+sc.pass_td || 0) >= 6;
    st.pointPerCarry = (+sc.rush_att || 0) >= 0.5;
    st.pointPerFirstDown = (+sc.rush_fd || 0) >= 0.5 || (+sc.rec_fd || 0) >= 0.5;
    st.start2TEs = rp.filter(function (x) { return x === 'TE'; }).length >= 2;
    if (st.sixPtPass) applied.push('6pt pass TD');
    if (st.pointPerCarry) applied.push('PPC');
    if (st.pointPerFirstDown) applied.push('PP1D');
    if (st.start2TEs) applied.push('2 TE');
    // Tiered PPR has no reliable Sleeper flag, so it's left as the user set it.
    return applied;
  }

  function findLeagues() {
    var raw = el('sl-input').value.trim();
    if (!raw) { slStatus('Enter your Sleeper username or a league ID', 'err'); return; }
    var idMatch = raw.match(/(\d{15,})/);
    if (idMatch) { loadLeague(idMatch[1]); return; }
    store(USERNAME_KEY, raw);
    slStatus('Finding leagues\u2026');
    getJSON(SLEEPER + '/user/' + encodeURIComponent(raw)).then(function (user) {
      if (!user || !user.user_id) throw new Error('nouser');
      S.sl.userId = user.user_id;
      var yr = new Date().getFullYear();
      return getJSON(SLEEPER + '/user/' + user.user_id + '/leagues/nfl/' + yr)
        .catch(function () { return []; })
        .then(function (l) { return (l && l.length) ? l : getJSON(SLEEPER + '/user/' + user.user_id + '/leagues/nfl/' + (yr - 1)).catch(function () { return []; }); });
    }).then(function (leagues) {
      if (!leagues || !leagues.length) { slStatus('No NFL leagues found for that username', 'err'); return; }
      S.sl.leagues = leagues;
      el('sl-league').innerHTML = leagues.map(function (l) {
        return '<option value="' + esc(l.league_id) + '">' + esc((l.name || 'League') + ' (' + (l.total_rosters || '?') + '-team)') + '</option>';
      }).join('');
      el('sl-league-row').hidden = false;
      if (leagues.length === 1) loadLeague(leagues[0].league_id);
      else slStatus('Found ' + leagues.length + ' leagues. Pick one and load it.', 'ok');
    }).catch(function (e) {
      slStatus(e && e.message === 'nouser' ? 'Username not found. Check the spelling.' : 'Could not reach Sleeper. Try again.', 'err');
    });
  }

  function loadLeague(id) {
    slStatus('Loading league\u2026');
    var sl = S.sl;
    Promise.all([
      getJSON(SLEEPER + '/league/' + id),
      getJSON(SLEEPER + '/league/' + id + '/users'),
      getJSON(SLEEPER + '/league/' + id + '/rosters'),
      getJSON(SLEEPER + '/league/' + id + '/traded_picks').catch(function () { return []; }),
      getJSON(SLEEPER + '/league/' + id + '/drafts').catch(function () { return []; })
    ]).then(function (res) {
      var lg = res[0];
      if (!lg || !lg.league_id) throw new Error('noleague');
      sl.lg = lg; sl.users = {}; (res[1] || []).forEach(function (u) { sl.users[u.user_id] = u; });
      sl.rosters = res[2] || []; sl.traded = res[3] || []; sl.drafts = res[4] || [];
      sl.rosterIds = sl.rosters.map(function (r) { return r.roster_id; });
      sl.teams = sl.rosters.map(function (r) {
        var u = sl.users[r.owner_id];
        var manager = (u && (u.display_name || u.username)) || '';
        var teamName = (u && u.metadata && u.metadata.team_name) || '';
        var owners = [r.owner_id].concat(r.co_owners || []);
        return { rid: r.roster_id, label: teamName || manager || ('Roster ' + r.roster_id), manager: manager,
                 players: r.players || [], mine: !!(sl.userId && owners.indexOf(sl.userId) !== -1) };
      });
      var opts = sl.teams.map(function (t, i) {
        var sub = t.manager && t.manager !== t.label ? ' (' + t.manager + ')' : '';
        return '<option value="' + i + '">' + esc(t.label + sub) + '</option>';
      }).join('');
      el('sl-mine').innerHTML = opts; el('sl-theirs').innerHTML = opts;
      var mine = 0;
      sl.teams.forEach(function (t, i) { if (t.mine) mine = i; });
      el('sl-mine').value = String(mine);
      el('sl-theirs').value = String(mine === 0 ? 1 : 0);
      el('sl-team-row').hidden = false;
      var applied = applyLeagueSettings(lg);
      renderSettingsState();
      slStatus('Loaded ' + (lg.name || 'league') + '. Settings applied: ' + applied.join(', ') + '.', 'ok');
      return loadRosters();
    }).catch(function (e) {
      slStatus(e && e.message === 'noleague' ? 'League not found. Check the ID.' : 'Could not load that league. Try again.', 'err');
    });
  }

  function loadRosters() {
    var sl = S.sl, mi = +el('sl-mine').value, ti = +el('sl-theirs').value;
    if (mi === ti) { slStatus('Pick a different team to trade with', 'err'); return Promise.resolve(); }
    return playersMap().then(function (pmap) {
      var idx = valueIndex();
      function build(team) {
        var assets = [], missing = 0;
        team.players.forEach(function (pid) {
          var m = pmap[pid]; if (!m) return;
          var ref = matchPlayer(idx, m.n, m.p);
          if (ref) assets.push(ref); else missing++;
        });
        var picks = ownedPicks(team.rid);
        var notes = [];
        if (picks.length) notes.push(picks.length + ' draft pick' + (picks.length === 1 ? '' : 's') + ', valued as mid-round');
        if (missing) notes.push(missing + ' player' + (missing === 1 ? '' : 's') + ' without a value');
        return { label: team.label, assets: assets.concat(picks), note: notes.join(' \u00b7 ') };
      }
      S.sleeper = { mine: build(sl.teams[mi]), theirs: build(sl.teams[ti]) };
      el('sleeper-sum').textContent = sl.teams[mi].label + ' v ' + sl.teams[ti].label;
      el('sl-clear').hidden = false;
      slStatus('Rosters loaded. Tap players and picks under each side to build the trade.', 'ok');
      renderAll();
      // Fold the Sleeper panel away so both sides are back on screen
      var drawer = el('sleeper'), tog = root.querySelector('[data-act="toggle-sleeper"]');
      if (drawer && !drawer.hidden && tog) toggleDrawer(tog, 'sleeper');
    }).catch(function () { slStatus('Could not load rosters. Try again.', 'err'); });
  }

  function clearSleeper() {
    S.sleeper = null;
    el('sleeper-sum').textContent = '';
    el('sl-clear').hidden = true;
    el('sl-team-row').hidden = true;
    el('sl-league-row').hidden = true;
    slStatus('League cleared. Suggestions now come from every player.', '');
    renderAll();
  }

  // -- Share image --------------------------------------------
  function shareTrade() {
    if (!S.give.length || !S.get.length) { toast('Add something to both sides first'); return; }
    if (typeof window.html2canvas === 'undefined') { toast('Still loading, try again in a second'); return; }
    var v = verdict();
    var head = v.fair ? 'Fair trade' : (v.diff > 0 ? 'You win this trade' : 'You overpay');
    var vCol = v.fair ? '#34d399' : (v.diff > 0 ? '#a78bfa' : '#f87171');
    var POS = { QB: '#ef4444', RB: '#3b82f6', WR: '#10b981', TE: '#f59e0b', PICK: '#f472b6' };
    function col(title, list, total, label) {
      return '<div style="flex:1;background:#22223a;border:1px solid #3a3a5c;border-radius:14px;overflow:hidden;">' +
        '<div style="display:flex;justify-content:space-between;align-items:baseline;padding:12px 16px;border-bottom:1px solid #3a3a5c;">' +
          '<span style="font-size:15px;font-weight:800;color:#e8e8f0;">' + title + (label ? '<span style="display:block;font-size:11px;font-weight:600;color:#9898b0;">' + esc(label) + '</span>' : '') + '</span>' +
          '<span style="font-size:24px;font-weight:900;color:#fff;">' + fmtNum(total) + '</span></div>' +
        '<div style="padding:10px 12px;">' + list.map(function (p) {
          var c = POS[p.pos] || '#a78bfa';
          return '<div style="display:flex;align-items:center;gap:8px;padding:6px 4px;border-bottom:1px solid rgba(58,58,92,.5);">' +
            '<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:4px;min-width:34px;text-align:center;color:' + c + ';background:' + c + '26;">' + p.pos + '</span>' +
            '<span style="flex:1;font-size:14px;font-weight:700;color:#fff;">' + esc(p.name) + '</span>' +
            '<span style="font-size:13px;font-weight:800;color:#c4b5fd;">' + fmtNum(value(p)) + '</span></div>';
        }).join('') + '</div></div>';
    }
    var pctGet = v.total ? Math.round((v.get / v.total) * 100) : 50;
    var card = document.createElement('div');
    card.style.cssText = 'position:fixed;left:-99999px;top:0;width:640px;font-family:"Nunito Sans",Nunito,system-ui,sans-serif;';
    card.innerHTML =
      '<div style="background:#13131f;border:1px solid #3a3a5c;border-radius:20px;padding:26px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
          '<span style="font-size:12px;font-weight:900;letter-spacing:2px;color:#a78bfa;text-transform:uppercase;">The Fantasy Sanctuary</span>' +
          '<span style="font-size:11px;font-weight:800;color:#13131f;background:#a78bfa;padding:4px 11px;border-radius:20px;">' + (S.fmt === 'sf' ? 'Superflex' : '1QB') + '</span>' +
        '</div>' +
        '<div style="font-size:28px;font-weight:900;color:#fff;margin-bottom:18px;">Dynasty trade breakdown</div>' +
        '<div style="display:flex;gap:14px;align-items:stretch;margin-bottom:16px;">' +
          col('You give', S.give, v.give, S.sleeper && S.sleeper.mine.label) +
          col('You get', S.get, v.get, S.sleeper && S.sleeper.theirs.label) +
        '</div>' +
        '<div style="text-align:center;background:#22223a;border:1px solid ' + vCol + '66;border-radius:12px;padding:12px;margin-bottom:14px;">' +
          '<div style="font-size:20px;font-weight:900;color:' + vCol + ';">' + head + '</div>' +
          '<div style="font-size:13px;font-weight:700;color:#9898b0;margin-top:2px;">You get ' + pctGet + '% of the total value</div>' +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;color:#9898b0;">' +
          '<span>thefantasysanctuary.com</span><span>Dynasty Island values</span></div>' +
      '</div>';
    document.body.appendChild(card);
    toast('Building image\u2026');
    window.html2canvas(card.firstChild, { backgroundColor: null, scale: 2, useCORS: true, logging: false })
      .then(function (canvas) {
        card.remove();
        canvas.toBlob(function (blob) {
          if (!blob) { toast('Could not create the image'); return; }
          var file = new File([blob], 'dynasty-trade.png', { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            navigator.share({ files: [file], title: 'Dynasty trade', text: 'Trade breakdown from The Fantasy Sanctuary' }).catch(function () {});
          } else {
            var url = URL.createObjectURL(blob), a = document.createElement('a');
            a.href = url; a.download = 'dynasty-trade.png';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            toast('Image downloaded');
          }
        }, 'image/png');
      })
      .catch(function () { card.remove(); toast('Something went wrong'); });
  }

  // -- Events -------------------------------------------------
  function toggleDrawer(btn, name) {
    var box = el(name), open = box.hidden;
    box.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('open', open);
    if (open && name === 'sleeper') {
      var inp = el('sl-input');
      if (!inp.value) inp.value = recall(USERNAME_KEY) || '';
      inp.focus();
    }
  }

  function wire() {
    var search = el('search');
    search.addEventListener('input', renderResults);
    search.addEventListener('focus', renderResults);
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { el('results').hidden = true; search.blur(); }
    });
    el('sl-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); findLeagues(); }
    });
    el('sl-mine').addEventListener('change', loadRosters);
    el('sl-theirs').addEventListener('change', loadRosters);

    document.addEventListener('click', function (e) {
      if (!root.contains(e.target) || !e.target.closest('.tc-search')) el('results').hidden = true;
    });

    root.addEventListener('click', function (e) {
      var t = e.target.closest('button');
      if (!t || !root.contains(t)) return;
      var a;

      if ((a = t.getAttribute('data-add'))) {
        var pa = a.split(':');
        add(pa[0], S.results[+pa[1]]);
        search.value = '';
        el('results').hidden = true;
        search.focus();
        return;
      }
      if ((a = t.getAttribute('data-pool'))) {
        var pp = a.split(':'), team = pp[0] === 'give' ? S.sleeper.mine : S.sleeper.theirs;
        add(pp[0], (team.sorted || team.assets)[+pp[1]]);
        return;
      }
      if ((a = t.getAttribute('data-sugg'))) {
        var ps = a.split(':');
        add(ps[0], S.suggestions[+ps[1]]);
        return;
      }
      if ((a = t.getAttribute('data-rem'))) {
        var pr = a.split(':');
        S[pr[0]].splice(+pr[1], 1);
        renderAll();
        return;
      }
      if ((a = t.getAttribute('data-fmt'))) { S.fmt = a; renderAll(); return; }
      if ((a = t.getAttribute('data-set'))) {
        var kv = a.split(':');
        S.settings[kv[0]] = S.settings[kv[0]] === kv[1] ? null : kv[1];
        renderAll();
        return;
      }
      if ((a = t.getAttribute('data-bonus'))) { S.settings[a] = !S.settings[a]; renderAll(); return; }

      switch (t.getAttribute('data-act')) {
        case 'toggle-settings': toggleDrawer(t, 'settings'); break;
        case 'toggle-sleeper':  toggleDrawer(t, 'sleeper'); break;
        case 'refresh':         loadValues(); break;
        case 'share':           shareTrade(); break;
        case 'clear':           S.give = []; S.get = []; renderAll(); break;
        case 'sl-find':         findLeagues(); break;
        case 'sl-load':         loadLeague(el('sl-league').value); break;
        case 'sl-clear':        clearSleeper(); break;
      }
    });
  }

  // -- Start --------------------------------------------------
  buildSkeleton();
  wire();
  renderAll();
  loadValues();

  // Handy for checking in DevTools
  window.TFSTradeCalc = { build: BUILD_VERSION, state: S };
})();
