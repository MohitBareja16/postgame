(function () {
'use strict';
// The app's pages. "phone" is supplied by MainActivity.java.
var page = document.getElementById('page');
var tabs = document.getElementById('tabs');
var S = {};            // what the phone knows; see state() in MainActivity.java
var trail = [];        // pages behind this one
var here = '';
var extra = null;      // what the page is about, such as a game's id
var drawn = '';
var busy = false;
var setup = false;     // going through the first setup
var key = '';          // a pasted Cloudflare key, held only until it is used
var calls = {}, nextCall = 1;
var TABS = ['home', 'games', 'puzzles', 'settings'];
var G = [], stamp = -1;  // every game kept on the phone, newest first
var V = { kind: 'all', sort: 'new' }; // how the list of games is shown
var many = 60;           // how much of a long list is drawn
var ORDER = ['user', 'cloud', 'places', 'access'];

// ----- small tools -----

function el(id) { return document.getElementById(id); }
function raw(s) { return { raw: s }; }
function esc(v) {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(esc).join('');
  if (v.raw !== undefined) return v.raw;
  return String(v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
}
// html`...` escapes everything put into it, except other html`...`.
function html(parts) {
  var out = parts[0];
  for (var i = 1; i < parts.length; i++) out += esc(arguments[i]) + parts[i];
  return raw(out);
}
var ICON = {
  pawn: raw('<svg class="pawn" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.500a4 4 0 0 1 2.500 7.100H16v2.200h-1.800c.2 3 1 4.700 2.800 6.400H7c1.800-1.700 2.600-3.400 2.800-6.400H8V9.600h1.500A4 4 0 0 1 12 2.500zM5.500 19.300h13v2.400h-13z"/></svg>'),
  blitz: raw('<i class="logo blitz" role="img" aria-label="Blitz"><svg viewBox="0 0 24 24"><path d="M13.800 2.500 5 13.600h5.600L9.400 21.500 19 9.900h-6.100z"/></svg></i>'),
  rapid: raw('<i class="logo rapid" role="img" aria-label="Rapid"><svg viewBox="0 0 24 24"><path d="M9.600 2.600h4.800M12 2.600v3M18.300 6.200l1.300 1.300"/><circle cx="12" cy="13.600" r="7.400"/><path d="M12 9.600v4.200l2.600 1.500"/></svg></i>'),
  pin: raw('<svg class="pin" viewBox="0 0 24 24" aria-label="Pinned"><path d="M8.500 3.500h7l-1 6.500 3.500 3.500H6L9.500 10zM12 13.500v7"/></svg>'),
  more: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.500v.010M12 12v.010M12 18.500v.010" stroke-width="3.400"/></svg>'),
  sort: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.500 5v14M4 15.500 7.500 19l3.500-3.500M13.500 6.500H20M13.500 12h5M13.500 17.500h3"/></svg>'),
  plus: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'),
  next: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'),
  back: raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>')
};

function ask(what, a, b, progress) {
  return new Promise(function (resolve, reject) {
    var id = nextCall++;
    calls[id] = { resolve: resolve, reject: reject, progress: progress };
    phone.call(id, what, a || '', b || '');
  });
}
window.answer = function (id, ok, value) {
  if (id < 0) { if (calls[-id] && calls[-id].progress) calls[-id].progress(value); return; }
  var call = calls[id];
  delete calls[id];
  if (!call) return;
  if (ok) return call.resolve(value);
  var cut = value.indexOf('|');
  call.reject({ code: value.slice(0, cut), message: value.slice(cut + 1) });
};
var hiding;
var undo = null;
function toast(text, back) {
  undo = back || null;
  el('toast').innerHTML = html`<span>${text}</span>${back ? html`<button data-do="undo">Undo</button>` : ''}`.raw;
  el('toast').className = back ? 'show ask' : 'show';
  clearTimeout(hiding);
  hiding = setTimeout(function () { el('toast').className = ''; undo = null; }, back ? 6000 : 4000);
}
// A panel from the bottom with a few choices.
function sheet(title, body) {
  var box = el('sheet');
  box.querySelector('.panel').innerHTML = html`<h2>${title}</h2>${body}`.raw;
  box.hidden = false;
}
function closeSheet() { var was = !el('sheet').hidden; el('sheet').hidden = true; return was; }
function load() {
  S = JSON.parse(phone.state());
  S.status = S.status || {};
  if (S.library !== stamp) {
    stamp = S.library;
    G = JSON.parse(phone.games()).sort(function (a, b) { return b.at - a.at; });
  }
  try { var v = JSON.parse(S.view || '{}'); V = { kind: KINDS[v.kind] ? v.kind : 'all', sort: SORTS[v.sort] ? v.sort : 'new' }; } catch (e) { /* keeps the usual order */ }
  if (S.dark) document.documentElement.dataset.dark = ''; else delete document.documentElement.dataset.dark;
}
function when(ms) {
  var d = new Date(ms), now = new Date();
  var days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5);
  var clock = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  return days === 0 ? clock : days === 1 ? 'yesterday at ' + clock : 'on ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
var old = function () { return S.linked && S.status.version && S.status.version < S.botVersion; };
function timeLeft(s) { return s < 60 ? 'About ' + Math.max(5, Math.ceil(s / 5) * 5) + ' s left' : 'About ' + Math.round(s / 60) + ' min left'; }
function cards() { return G; }
function byId(id) { return G.filter(function (c) { return c.id === id; })[0]; }
function other(c) { return c.me === 'white' ? 'black' : 'white'; }
function kindOf(c) { return /^Rapid/.test(c.tc) ? 'rapid' : 'blitz'; }
function day(c) { return when(c.at * 1000).replace(/^on /, ''); }
function counted(c, name) { return c.count && c.count[c.me][name] || 0; }
function numbered(ply, san) { return Math.ceil(ply / 2) + (ply % 2 ? '. ' : '... ') + san; }
var newBot = function () { return S.status.version >= 5; };
function change(id, patch) { phone.edit(id, JSON.stringify(patch)); load(); }
var KINDS = { all: 'All', blitz: 'Blitz', rapid: 'Rapid' };
// Each way to sort: its name, what counts (most first), and what the list then shows on the right.
var SORTS = {
  'new': ['Newest', function (c) { return c.at; }],
  best: ['Highest accuracy', function (c) { return c.accuracy[c.me]; }],
  worst: ['Lowest accuracy', function (c) { return -c.accuracy[c.me]; }],
  rating: ['Highest game rating', function (c) { return c.rating[c.me]; }, function (c) { return [c.rating[c.me], c.accuracy[c.me] + '%']; }],
  rival: ['Strongest opponent', function (c) { return c.players[other(c)][1] || 0; }, function (c) { return [c.players[other(c)][1], c.accuracy[c.me] + '%']; }],
  brilliant: ['Most brilliant moves', function (c) { return counted(c, 'Brilliant'); }, function (c) { return [counted(c, 'Brilliant') + ' !!', c.accuracy[c.me] + '%']; }],
  blunder: ['Most blunders', function (c) { return counted(c, 'Blunder'); }, function (c) { return [counted(c, 'Blunder') + ' ??', c.accuracy[c.me] + '%']; }]
};
function kept(list) { return V.kind === 'all' ? list : list.filter(function (c) { return kindOf(c) === V.kind; }); }
// Games reviewed before brilliant moves and puzzles were kept.
function unchecked() { return G.filter(function (c) { return !c.made; }); }
function brilliants(list) {
  var out = [];
  list.forEach(function (c) { (c.brilliant || []).forEach(function (b) { if (b.by === c.me) out.push({ c: c, b: b }); }); });
  return out;
}

// ----- moving around -----

function go(name, about) {
  if (busy) return;
  if (TABS.indexOf(name) >= 0 && !about) { trail = []; setup = false; phone.step(''); } else if (here && here !== name) trail.push([here, extra]);
  show(name, about);
}
window.go = go;
function show(name, about) {
  closeSheet();
  here = name; extra = about || null; drawn = ''; many = 60;
  load();
  if (setup && ORDER.indexOf(name) > 0) phone.step(name);
  draw();
  window.scrollTo(0, 0);
  page.focus({ preventScroll: true });
}
window.goBack = function () {
  if (busy) return true;
  if (closeSheet()) return true;
  var last = trail.pop();
  if (!last && TABS.indexOf(here) > 0) last = ['home'];
  if (!last) return false;
  show(last[0], last[1]);
  return true;
};
// Draws the page again only if something on it has changed.
function draw() {
  var next = PAGES[here]().raw;
  if (next === drawn) return;
  var first = !drawn;
  drawn = next;
  page.innerHTML = next;
  page.className = 'at-' + here;
  document.body.dataset.page = here;
  document.body.classList.toggle('tabbed', TABS.indexOf(here) >= 0);
  tabs.hidden = TABS.indexOf(here) < 0;
  tabs.querySelectorAll('button').forEach(function (b) {
    if (b.dataset.go === here) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (READY[here]) READY[here](first);
}
function refresh() { if (!busy) { load(); if (LIVE.indexOf(here) >= 0) draw(); } }

// Runs one slow job. Its button is switched off and errors appear in the page's .error line.
function job(button, label, work, done) {
  if (busy) return;
  busy = true;
  var before = button ? button.innerHTML : '';
  if (button) { button.disabled = true; button.textContent = label; }
  problem('');
  function end() { busy = false; if (button) { button.disabled = false; button.innerHTML = before; } var s = page.querySelector('.say'); if (s) s.textContent = ''; }
  work().then(function (value) { end(); load(); if (done) done(value); else { drawn = ''; draw(); } }, function (p) { end(); load(); if (p.code === 'accounts') accounts(JSON.parse(p.message)); else problem(p.message, p.code); });
}
function problem(text) {
  var out = page.querySelector('.error');
  if (out) { out.textContent = text; if (text) out.scrollIntoView({ block: 'nearest' }); } else if (text) toast(text);
}
function save(patch, button, label, done) { job(button, label, function () { return ask('settings', JSON.stringify(patch)); }, done); }

// ----- pieces -----

function top(title) {
  var at = ORDER.indexOf(here);
  var bar = setup && at >= 0
    ? html`<div class="steps" aria-hidden="true">${ORDER.map(function (_, i) { return html`<i class="${i <= at ? 'on' : ''}"></i>`; })}</div><span>Step ${at + 1} of 4</span>` : '';
  return html`<div class="top">${trail.length ? html`<button class="back" data-do="back" aria-label="Back">${ICON.back}</button>` : html`<i style="width:12px"></i>`}${bar}</div><h1>${title}</h1>`;
}
function game(c, tap) {
  var them = c.me === 'white' ? 'black' : 'white';
  function side(s, name) {
    return html`<div class="side ${s === 'white' ? 'w' : 'b'}"><em>${name}</em><strong>${c.accuracy[s]}<s>%</s></strong><small>${c.rating[s]} game rating</small></div>`;
  }
  return html`<${raw(tap ? 'button data-go="game" data-about="' + Number(c.id) + '"' : 'div')} class="game ${c.result}"><div class="result">${ICON[kindOf(c)]}<span>${c.title}</span><small>${c.tc}</small></div><div class="sides">${side(c.me, tap ? c.players[c.me][0] : 'You')}${side(them, tap ? c.players[them][0] : 'Opponent')}</div></${raw(tap ? 'button' : 'div')}>`;
}
function row(title, sub, attrs, right) {
  return html`<li><button class="row" ${raw(attrs)}><span><b>${title}</b>${sub ? html`<small>${sub}</small>` : ''}</span>${right === undefined ? ICON.next : right}</button></li>`;
}
function toggle(title, sub, name, on) {
  return html`<li><button class="row" role="switch" aria-checked="${on ? 'true' : 'false'}" data-do="${name}"><span><b>${title}</b><small>${sub}</small></span><i class="sw"></i></button></li>`;
}
// What the bot is doing right now.
function working() {
  var st = S.status, r = st.reviewing;
  if (!r && !st.asked && !st.looking) return '';
  return html`<div class="working" role="status"><b>${r ? 'Reviewing your game vs ' + r.opponent : 'Finding your game'}</b><div class="bar${r ? '' : ' search'}"><div style="width:${r ? Number(r.done) : 30}%"></div></div>${r && r.left ? html`<p class="soft small" style="margin-top:8px">${timeLeft(r.left)}</p>` : ''}${r && r.more ? html`<p class="soft small" style="margin-top:8px">${r.more === 1 ? '1 more game' : r.more + ' more games'} after this</p>` : ''}</div>`;
}
function kinds() {
  return html`<div class="seg" role="group" aria-label="Show">${Object.keys(KINDS).map(function (k) { return html`<button data-do="kind" data-about="${k}" aria-pressed="${V.kind === k ? 'true' : 'false'}">${k === 'all' ? '' : ICON[k]}${KINDS[k]}</button>`; })}</div>`;
}
function gameRow(c) {
  var s = (SORTS[V.sort][2] || function () { return [c.accuracy[c.me] + '%', c.rating[c.me]]; })(c);
  return html`<li class="with ${c.result}"><button class="row" data-go="game" data-about="${c.id}">${ICON[kindOf(c)]}<span><b>${c.players[other(c)][0]}${c.pinned ? ICON.pin : ''}</b><small>${c.title}, ${day(c)}</small></span><span class="score">${s[0]}<small>${s[1]}</small></span></button><button class="dots" data-do="more" data-about="${c.id}" aria-label="Pin or delete this game">${ICON.more}</button></li>`;
}
function moreButton(count) { return count > many ? html`<div class="stack"><button class="btn tint" data-do="showMore">Show more</button></div>` : ''; }
function boardOf(b, side) { return raw(Board.html(b.fen, { side: side, squares: [b.uci.slice(0, 2), b.uci.slice(2, 4)], look: 'brilliant', badge: b.uci.slice(2, 4) })); }
function places() {
  var t = S.status.telegram, d = S.status.discord;
  return html`<ul class="list">
    ${toggle('This phone', S.status.phone && !S.notifications ? 'Allow notifications to see new cards' : 'A notification, with nothing else to install', 'phone', S.status.phone)}
    ${row('Telegram', !t ? 'Your own bot' : t.started ? '@' + t.bot : 'Open @' + t.bot + ' and press Start', 'data-go="telegram"', t ? html`<i class="tick" style="font-style:normal">${t.started ? 'On' : 'Almost'}</i>` : undefined)}
    ${row('Discord', !d ? 'A channel in your server' : d.problem || d.name, 'data-go="discord"', d ? html`<i class="tick" style="font-style:normal">${d.problem ? 'Problem' : 'On'}</i>` : undefined)}
  </ul>`;
}

// What to do when Android says "App was denied access" or "Restricted setting".
function unblock() {
  return html`<ol class="todo small">
    <li>Try the switch. Android says <b>App was denied access</b>. Tap <b>Close</b>, then come back here.<br><button class="btn slim" data-open="usage">Open usage access</button></li>
    <li>In app info, tap <b>⋮</b> at the top right, then <b>Allow restricted settings</b>.<br><button class="btn slim" data-open="info">Open app info</button></li>
    <li>Try the switch again. Now it stays on.<br><button class="btn tint slim" data-open="usage">Open usage access</button></li>
  </ol><p>No ⋮? It only appears after step 1. On some phones the choice is at the bottom of app info.</p>`;
}

// ----- pages -----

var PAGES = {
  welcome: function () {
    return html`<div class="welcome">${game({ id: 0, me: 'white', result: 'win', title: 'Won by checkmate', tc: 'Blitz 3+0', accuracy: { white: 84, black: 61 }, rating: { white: 1750, black: 900 } })}
      <h1>A review after every game</h1>
      <p class="lead">Play on chess.com as usual. When you leave the app, you get a card for each rapid or blitz game you just finished.</p>
      <div class="stack"><button class="btn" data-do="begin">Set it up</button><button class="btn bare" data-go="link">I already have a bot</button></div></div>`;
  },
  user: function () {
    return html`${top('Your chess.com username')}
      <form id="form"><label class="field" for="name">Username</label><input class="text" id="name" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="done" value="${S.user || S.status.user || ''}">
      <p class="error" role="alert"></p><div class="stack"><button class="btn">${setup ? 'Continue' : 'Save'}</button></div></form>`;
  },
  cloud: function () {
    var update = extra === 'update';
    return html`${top(update ? 'Update your bot' : 'Create your reviewer')}
      <p class="lead">${update ? 'To replace the bot with the new version, the app needs a key to your Cloudflare account.' : 'Games are reviewed by a small program in your own free Cloudflare account. No card is needed.'}</p>
      <ol class="todo">
        ${update ? '' : html`<li>Create an account and confirm your email. Skip this if you have one.<br><button class="btn tint slim" data-open="signup">Create account</button></li>`}
        <li>Open the key page. It's already filled in, so scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.<br><button class="btn tint slim" data-open="key">Open key page</button></li>
        <li>Copy the key it shows, then come back here.</li>
      </ol>
      <ul class="list">${toggle('Keep the key on this phone', 'Encrypted. Later bot updates then take one tap.', 'keep', keep)}</ul>
      <p class="error" role="alert"></p><div id="accounts"></div>
      <div class="stack"><button class="btn" id="paste" data-do="create">${update ? 'Paste key and update' : 'Paste key and create'}</button></div><p class="say" role="status"></p>`;
  },
  places: function () {
    return html`${top('Where should cards go?')}<p class="lead">Pick as many as you like. You can change this later.</p>${places()}<p class="error" role="alert"></p>
      <div class="stack"><button class="btn" data-do="placed">Continue</button></div>`;
  },
  telegram: function () {
    var t = S.status.telegram;
    if (t) {
      return html`${top('Telegram')}<p class="lead">${t.started ? 'Cards go to @' + t.bot + '.' : 'One thing left: open @' + t.bot + ' and press Start. It can only write to you after that.'}</p><p class="error" role="alert"></p>
        <div class="stack"><button class="btn" data-open="bot:${t.bot}">${t.started ? 'Open bot' : 'Open bot and press Start'}</button>${t.started ? '' : html`<button class="btn tint" data-do="back">Done</button>`}<button class="btn bare" data-do="noTelegram">Stop using Telegram</button></div>`;
    }
    return html`${top('Connect Telegram')}
      <ol class="todo">
        <li>Open BotFather, Telegram's tool for making bots, and send <b>/newbot</b>.<br><button class="btn tint slim" data-open="botfather">Open BotFather</button></li>
        <li>Send it a name, such as <b>My chess reviews</b>. Then send this username:<button class="copy" data-do="copy"><b id="suggest">${suggestion()}</b><span>Copy</span></button></li>
        <li>BotFather replies with a long message. Copy all of it, then come back here.</li>
      </ol>
      <p class="error" role="alert"></p><button class="btn" data-do="telegram">Paste BotFather's message</button>`;
  },
  discord: function () {
    var d = S.status.discord;
    if (d) {
      return html`${top('Discord')}<p class="lead">${d.problem || 'Cards go to the webhook called ' + d.name + '.'}</p><p class="error" role="alert"></p>
        <div class="stack">${d.problem ? html`<button class="btn" data-do="noDiscord">Connect again</button>` : html`<button class="btn tint" data-do="noDiscord">Stop using Discord</button>`}</div>`;
    }
    return html`${top('Connect Discord')}
      <ol class="todo">
        <li>Open Discord and go to the channel you want, in a server you manage. A new server just for this works well.</li>
        <li>Tap <b>Edit channel</b>, then <b>Integrations</b>, then <b>Webhooks</b>, and create a webhook.</li>
        <li>Copy its <b>webhook URL</b>, then come back here.</li>
      </ol>
      <p class="soft">No Integrations on your phone? Open discord.com on a computer, or in your browser with Desktop site switched on.</p>
      <div class="stack"><button class="btn tint" data-open="discord">Open Discord</button></div>
      <p class="error" role="alert"></p><div class="stack" style="margin-top:10px"><button class="btn" data-do="discord">Paste webhook URL</button></div>`;
  },
  link: function () {
    return html`${top('Connect your bot')}
      <ol class="todo"><li>Send <b>/auto</b> to your bot in Telegram.</li><li>Tap the address in its reply to copy it, then come back here.</li></ol>
      <p class="error" role="alert"></p><button class="btn" data-do="link">Paste address</button>`;
  },
  access: function () {
    var maker = MAKERS.filter(function (m) { return m[0].test(S.maker); })[0];
    var tick = html`<i class="tick" style="font-style:normal">On</i>`;
    return html`${top(setup ? 'Let it notice when you leave' : 'Permissions')}
      <ul class="list">
        <li class="need"><div><h2>Usage access</h2>${S.usage ? tick : ''}</div>${S.usage ? '' : html`${S.fromFile ? html`<p>The app only looks for chess.com opening and closing. Android blocks this switch for apps from outside the Play Store, so allow it once:</p>${unblock()}`
          : html`<p>Find Postgame in the list and switch it on. The app only looks for chess.com opening and closing.</p><button class="btn slim" data-open="usage">Open usage access</button>
          ${S.sdk >= 33 ? html`<details><summary>It says "App was denied access"</summary>${unblock()}</details>` : ''}`}`}</li>
        ${S.status.phone ? html`<li class="need"><div><h2>Notifications</h2>${S.notifications ? tick : ''}</div>${S.notifications ? '' : html`<p>So new cards can appear on this phone.</p><button class="btn slim" data-open="notifications">Allow notifications</button>`}</li>` : ''}
        <li class="need"><div><h2>Run in the background</h2>${S.battery ? tick : ''}</div>${S.battery ? '' : html`<p>Stops Android from closing Postgame by itself.</p><button class="btn slim" data-open="battery">Allow</button>`}${maker ? html`<p>${maker[1]}</p><button class="btn tint slim" data-open="info">Open app info</button>` : ''}</li>
      </ul>
      ${setup ? html`<div class="stack"><button class="btn" data-go="home" ${raw(S.usage ? '' : 'disabled')}>${S.usage ? 'Finish' : 'Switch on usage access to finish'}</button></div>` : ''}`;
  },
  home: function () {
    var st = S.status, watching = S.on && S.usage, latest = cards()[0], r = st.reviewing, out = [];
    out.push(html`<h1>Postgame</h1><button class="power" role="switch" aria-checked="${watching ? 'true' : 'false'}" aria-label="Review my games" data-do="power"><strong>${watching ? 'On' : 'Off'}</strong><i class="track"><i class="thumb">${ICON.pawn}</i></i>
      <span>${watching ? (S.left ? 'You left chess.com ' + (/^\d/.test(when(S.left)) ? 'at ' : '') + when(S.left) + (S.sent >= S.left ? ', and your bot knows.' : '.') : 'Waiting for your next game.') : S.on ? 'Needs usage access to notice when you leave chess.com.' : 'Nothing runs. Games you play now are reviewed once you switch it on.'}</span></button>`);
    if (S.update) out.push(html`<div class="note"><h2>Postgame ${S.update.version} is ready</h2><button class="btn slim" data-go="update">See what's new</button></div>`);
    else if (old()) out.push(html`<div class="note"><h2>Your bot can be updated</h2><p>${st.version < 2 ? 'This app needs the newer version to show cards here or send them to Discord.' : 'The app has a newer version of it.'}</p><button class="btn slim" data-do="updateBot">Update bot</button><p class="say" role="status"></p></div>`);
    if (S.problem) out.push(html`<div class="note warn"><p>${S.problem}</p></div>`);
    if (st.telegram && !st.telegram.started) out.push(html`<div class="note warn"><h2>Press Start in Telegram</h2><p>@${st.telegram.bot} can't write to you yet.</p><button class="btn slim" data-open="bot:${st.telegram.bot}">Open bot</button></div>`);
    if (st.discord && st.discord.problem) out.push(html`<div class="note warn"><p>${st.discord.problem}</p><button class="btn slim" data-go="discord">Fix it</button></div>`);
    if (st.version > 1 && !st.phone && !st.telegram && !st.discord) out.push(html`<div class="note warn"><h2>Cards have nowhere to go</h2><button class="btn slim" data-go="places">Choose where</button></div>`);
    if (r || st.asked || st.looking) out.push(working());
    else if (st.said && Date.now() - st.said.at < 36e5) out.push(html`<div class="working" role="status"><p>${st.said.text.replace(/\n/g, '. ')}</p></div>`);
    if (latest) out.push(html`<div class="head"><h2>Latest game</h2><span class="soft small">${when(latest.at * 1000).replace(/^on /, '')}</span></div>${game(latest, true)}`);
    var left = puzzles().filter(function (z) { return !z.state; }).length;
    if (left) out.push(html`<ul class="list">${row(left === 1 ? '1 puzzle to solve' : left + ' puzzles to solve', 'From mistakes in your games', 'data-go="puzzles"')}</ul>`);
    if (st.version > 1) out.push(html`<div class="stack"><button class="btn ${latest ? 'tint' : ''}" data-do="ask" ${raw(r || st.asked || st.looking ? 'disabled' : '')}>${latest ? 'Check for a new game' : 'Review my last game'}</button></div>`);
    return html`${out}`;
  },
  games: function () {
    var add = newBot() ? html`<button class="btn tint slim add" data-go="past">${ICON.plus}Past game</button>` : '';
    if (!G.length) return html`<div class="title"><h1>Games</h1>${add}</div>${working()}<div class="empty">${ICON.pawn}<p>${old() ? 'Update your bot to see your games here.' : 'Your reviewed games will be listed here.'}</p></div>`;
    var by = SORTS[V.sort][1], list = kept(G).slice().sort(function (a, b) { return by(b) - by(a) || b.at - a.at; });
    var pinned = list.filter(function (c) { return c.pinned; }), rest = list.filter(function (c) { return !c.pinned; }), stars = brilliants(kept(G)).length;
    return html`<div class="title"><h1>Games</h1>${add}</div>${working()}
      <div class="tools">${kinds()}<button class="sorter" data-do="sort" aria-label="Sort: ${SORTS[V.sort][0]}">${ICON.sort}<span>${SORTS[V.sort][0]}</span></button></div>
      ${newBot() || stars ? html`<ul class="list">${row(stars === 1 ? '1 brilliant move' : stars + ' brilliant moves', unchecked().length ? (unchecked().length === 1 ? '1 older game' : unchecked().length + ' older games') + ' not checked yet' : 'Your collection', 'data-go="brilliant"', html`<u class="badge brilliant still"><span>!!</span></u>`)}</ul>` : ''}
      ${pinned.length ? html`<div class="head"><h2>Pinned</h2></div><ul class="list">${pinned.map(gameRow)}</ul>${rest.length ? html`<div class="head"><h2>${V.sort === 'new' ? 'Other games' : SORTS[V.sort][0]}</h2></div>` : ''}` : ''}
      ${rest.length ? html`<ul class="list">${rest.slice(0, many).map(gameRow)}</ul>${moreButton(rest.length)}` : pinned.length ? '' : html`<div class="empty"><p>No ${V.kind} games here yet.</p></div>`}`;
  },
  past: function () {
    var m = M.cache[M.month], out = [html`${top('Choose a past game')}${working()}`];
    if (M.error) out.push(html`<p class="error" role="alert">${M.error}</p><div class="stack"><button class="btn tint" data-do="month" data-about="${M.month}">Try again</button></div>`);
    else if (!m) out.push(html`<div class="empty"><p>Getting your games from chess.com</p></div>`);
    else {
      var at = M.months.indexOf(M.month), list = kept(m);
      out.push(html`<div class="months"><button class="back" data-do="month" data-about="${M.months[at + 1]}" aria-label="Month before" ${raw(M.months[at + 1] ? '' : 'disabled')}>${ICON.back}</button><button class="pick" data-do="months">${monthName(M.month)}</button><button class="back" data-do="month" data-about="${M.months[at - 1]}" aria-label="Month after" ${raw(at > 0 ? '' : 'disabled')}>${ICON.next}</button></div>${kinds()}<p class="error" role="alert"></p>`);
      out.push(list.length ? html`<ul class="list">${list.slice(0, many).map(function (g) {
        var had = byId(g.id) || g.twin && byId(g.twin), q = (S.status.queue || []).indexOf(g.id);
        return html`<li class="with ${g.result}"><div class="row">${ICON[kindOf(g)]}<span><b>${g.players[other(g)][0]}</b><small>${g.title}, ${day(g)}</small></span>
          ${had ? html`<button class="btn tint slim" data-go="game" data-about="${had.id}">${had.accuracy[had.me]}%</button>` : q >= 0 ? html`<span class="soft small wait">${q ? 'Waiting' : 'Reviewing'}</span>` : html`<button class="btn slim" data-do="review" data-about="${g.id}">Review</button>`}</div></li>`;
      })}</ul>${moreButton(list.length)}` : html`<div class="empty"><p>No ${V.kind === 'all' ? 'rapid or blitz' : V.kind} games in this month.</p></div>`);
    }
    return html`${out}`;
  },
  brilliant: function () {
    var list = brilliants(kept(G)), bare = newBot() ? unchecked().slice(0, 10) : [], busy = S.status.reviewing;
    return html`${top('Brilliant moves')}${working()}${kinds()}${list.length ? html`<div class="boards">${list.slice(0, many).map(function (x) {
      return html`<button class="mini" data-go="game" data-about="${x.c.id}">${boardOf(x.b, x.c.me)}<b>${numbered(x.b.ply, x.b.san)}</b><small>vs ${x.c.players[other(x.c)][0]}, ${day(x.c)}</small></button>`;
    })}</div>${moreButton(list.length)}` : html`<div class="empty"><p>None here yet. A brilliant move gives up material and is still one of the best, so most games have none.</p></div>`}<p class="error" role="alert"></p>
      ${bare.length && !busy ? html`<div class="stack"><button class="btn tint" data-do="makePuzzles" data-about="10">Check ${bare.length === 1 ? 'my older game' : 'my last ' + bare.length + ' older games'}</button></div><p class="soft small" style="text-align:center;margin-top:10px">Reviews them again, a minute or two per game. You get their puzzles too.</p>` : ''}`;
  },
  game: function () {
    var c = byId(extra);
    if (!c) return html`${top('Game')}<p class="lead">This game is no longer kept.</p>`;
    var mine = (c.puzzles || []).length, stars = (c.brilliant || []).slice().sort(function (a, b) { return (b.by === c.me) - (a.by === c.me) || a.ply - b.ply; });
    var waiting = (S.status.queue || []).indexOf(c.id) >= 0;
    return html`<div class="top"><button class="back" data-do="back" aria-label="Back">${ICON.back}</button><h2>vs ${c.players[other(c)][0]}</h2>${c.pinned ? ICON.pin : ''}<button class="back" data-do="more" data-about="${c.id}" aria-label="Pin or delete this game">${ICON.more}</button></div>
      ${c.picture ? html`<img class="picture" id="picture" alt="Review card: ${c.title}, your accuracy ${c.accuracy[c.me]}%" src="${PICTURES + c.id}.png${c.made ? '?' + c.made : ''}">` : game(c, true)}
      ${mine ? html`<div class="stack" style="margin-top:14px"><button class="btn" data-go="puzzles" data-about="g:${c.id}">${mine === 1 ? 'Solve the puzzle from this game' : 'Solve ' + mine + ' puzzles from this game'}</button></div>` : ''}
      <div class="stack pair" style="margin-top:${mine ? 10 : 14}px"><button class="btn tint" data-open="link:${c.link}">Lichess</button><button class="btn tint" data-open="link:${c.url}">chess.com</button></div>
      ${stars.length ? html`<div class="head"><h2>${stars.length === 1 ? 'Brilliant move' : 'Brilliant moves'}</h2></div>${stars.map(function (b) { return html`<figure class="star">${boardOf(b, c.me)}<figcaption><b>${numbered(b.ply, b.san)}</b> ${b.by === c.me ? 'by you' : 'by ' + c.players[b.by][0]}</figcaption></figure>`; })}` : ''}
      ${c.learn.length ? html`<div class="head"><h2>${c.learn.length === 1 ? 'The move' : 'Moves'} to learn from</h2></div><ul class="list">${c.learn.map(function (l) {
        return html`<li class="learn"><b>${l.move}</b> <span class="soft">${l.kind.toLowerCase()}</span><p>Better: <b>${l.better}</b></p><p class="soft small">${l.from} became ${l.to}</p></li>`;
      })}</ul>` : html`<p class="lead">Clean game: no mistakes, misses or blunders.</p>`}
      ${!c.made && newBot() ? html`<p class="lead">This review is from before puzzles and brilliant moves were kept.</p><p class="error" role="alert"></p><div class="stack" style="margin-top:12px"><button class="btn tint" data-do="reviewAgain" ${raw(waiting ? 'disabled' : '')}>${waiting ? 'Reviewing again' : 'Review again to get them'}</button></div>` : ''}`;
  },
  puzzles: function () {
    var all = puzzles(), fresh = all.filter(function (z) { return !z.state; }).length;
    if (!all.length) {
      var bare = unchecked().slice(0, 5);
      return html`<h1>Puzzles</h1>${working()}<div class="empty">${ICON.pawn}<p>${old() ? 'Update your bot to get puzzles from your games.' : 'Every mistake in a reviewed game becomes a puzzle here: find the move you missed.'}</p></div><p class="error" role="alert"></p>
        ${old() ? html`<div class="stack"><button class="btn" data-go="home">Go to the update</button></div>` : newBot() && bare.length && !S.status.reviewing ? html`<div class="stack"><button class="btn" data-do="makePuzzles">Make puzzles from ${bare.length === 1 ? 'my last game' : 'my last ' + bare.length + ' games'}</button></div><p class="soft small" style="text-align:center;margin-top:10px">Takes a minute or two per game.</p>` : ''}`;
    }
    return html`<div class="pztop">${trail.length ? html`<button class="back" data-do="back" aria-label="Back">${ICON.back}</button>` : ''}<h1>Puzzles</h1><button class="all" data-go="puzzlelist">${fresh ? fresh + ' to solve' : 'All ' + all.length}</button></div>
      <div id="board"></div><div id="panel"></div>`;
  },
  puzzlelist: function () {
    var all = puzzles();
    return html`${top('All puzzles')}<p class="lead">${all.filter(function (z) { return z.state === 1; }).length} of ${all.length} solved at the first try.</p><div class="boards">${all.slice(0, many).map(function (z) {
      return html`<button class="mini" data-go="puzzles" data-about="p:${z.key}">${raw(Board.html(z.p.fen, { side: z.c.me, squares: [z.p.last.slice(0, 2), z.p.last.slice(2, 4)] }))}<b>${{ 1: 'Solved', 2: 'Try again' }[z.state] || 'New'}</b><small>vs ${z.c.players[other(z.c)][0]}, ${day(z.c)}</small></button>`;
    })}</div>${moreButton(all.length)}`;
  },
  settings: function () {
    return html`<h1>Settings</h1>
      <div class="head"><h2>Send cards to</h2></div>${S.status.version > 1 ? places() : html`<ul class="list">${row('Telegram', old() ? 'Update your bot for more choices' : 'Checking your bot', old() ? 'data-do="updateBot"' : 'disabled')}</ul>`}<p class="error" role="alert"></p><p class="say" role="status"></p>
      <div class="head"><h2>General</h2></div><ul class="list">
        ${S.status.version > 1 ? row('Chess.com username', S.status.user, 'data-go="user"') : ''}
        ${row('Permissions', S.usage && (S.notifications || !S.status.phone) && S.battery ? 'All on' : 'Something is off', 'data-go="access"')}
        ${row('App update', S.update ? 'Version ' + S.update.version + ' is ready' : 'You have version ' + S.version, S.update ? 'data-go="update"' : 'data-do="check"')}
        ${S.linked && S.status.version ? row('Bot update', old() ? 'A newer version is ready' : 'Up to date', old() ? 'data-do="updateBot"' : 'data-do="test"') : ''}
        ${S.cloudKey ? row('Forget Cloudflare key', 'It is kept encrypted on this phone', 'data-do="forgetKey"') : ''}
        ${row('Connect a different bot', '', 'data-go="link"')}
        ${row('Create a new bot', '', 'data-do="begin"')}
        ${row('About', '', 'data-go="about"')}
      </ul>`;
  },
  update: function () {
    var u = S.update;
    if (!u) return html`${top('You have the newest version')}<p class="lead">Postgame ${S.version}</p>`;
    return html`${top('Postgame ' + u.version)}<p class="lead">You have ${S.version}.${u.size ? ' The download is ' + (u.size / 1048576).toFixed(1) + ' MB.' : ''}</p>
      ${u.notes ? html`<ul class="list"><li class="learn">${u.notes.split(/\n+/).map(function (l) { return html`<p>${l.replace(/^#+\s*|^[-*]\s+|\*\*/g, '')}</p>`; })}</li></ul>` : ''}
      ${S.mayInstall ? '' : html`<p class="lead">First let Postgame install its own updates. Android asks for this once.</p>`}
      <p class="error" role="alert">${S.updateProblem}</p>
      <div class="stack">${S.mayInstall ? html`<button class="btn" data-do="install">Update now</button>` : html`<button class="btn" data-open="installs">Allow updates</button>`}</div><p class="say" role="status"></p>`;
  },
  about: function () {
    return html`${top('About')}<p class="lead">Version ${S.version}</p>
      <div class="stack" style="margin-top:16px"><p>Postgame isn't made by or connected with chess.com, Lichess, Telegram, Discord or Cloudflare.</p>
      <p>There is no central server. Your phone talks to chess.com, Cloudflare, GitHub and your own bot.</p>
      <p>Accuracy, move names and puzzles come from Stockfish and our own formulas, so they can differ from chess.com's. The game rating is an estimate.</p>
      <p>Postgame is free software under the GNU General Public License, version 3, because it contains Stockfish. It also uses resvg (MPL 2.0), chess.js (BSD 2-Clause), Lichess opening names (CC0), the chess pieces by Colin M.L. Burnett (GPL 2 or later), and the Barlow and Onest typefaces (OFL 1.1).</p></div>
      <div class="stack"><button class="btn tint" data-open="source">Source code on GitHub</button></div>
      <details id="texts"><summary>Full licence texts</summary><pre></pre></details>`;
  }
};
var PICTURES = 'https://postgame.invalid/card/';
var M = { month: '', months: [], cache: {}, error: '' }; // past games, by month
function monthName(m) { var p = m.split('/'); return new Date(+p[0], p[1] - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); }
function month(name) {
  M.error = '';
  M.busy = true;
  if (name) M.month = name;
  many = 60;
  if (here === 'past') { drawn = ''; draw(); }
  return ask('past', name || '').then(function (text) {
    var found = JSON.parse(text);
    M.months = found.months.length ? found.months : found.month ? [found.month] : [];
    M.cache[found.month] = found.games;
    if (!name) M.month = found.month;
  }, function (p) { M.error = p.message; }).then(function () { M.busy = false; if (here === 'past') { drawn = ''; draw(); } });
}

// ----- puzzles -----

// Every mistake as a puzzle. state: 1 solved at the first try, 2 not yet, otherwise new.
function puzzles() {
  var out = [];
  G.forEach(function (c) { (c.puzzles || []).forEach(function (p) { out.push({ c: c, p: p, key: c.id + ':' + p.ply, state: c.solved && c.solved[p.ply] || 0 }); }); });
  return out;
}
var P = null, streak = []; // the puzzle on the board, and how the last ones went
function nextPuzzle() {
  var all = puzzles(), now = P && P.z.key, one = /^p:(.*)/.exec(extra || ''), from = /^g:(.*)/.exec(extra || '');
  if (one && !P) return all.filter(function (z) { return z.key === one[1]; })[0] || all[0];
  if (from) { // one after the other, until the game's last one
    var mine = all.filter(function (z) { return z.c.id === from[1]; }), at = mine.map(function (z) { return z.key; }).indexOf(now);
    if (mine[at + 1]) return mine[at + 1];
    extra = null;
  }
  var others = all.filter(function (z) { return z.key !== now; });
  return others.filter(function (z) { return !z.state; })[0] || others.filter(function (z) { return z.state === 2; })[0] || null;
}
function start(z) {
  P = { z: z, step: 0, chess: new ChessJS.Chess(z.p.fen), failed: false, over: false };
  var me = z.c.me === 'white' ? 'w' : 'b';
  P.board = new Board(el('board'), z.c.me, function (square) {
    var man = P.chess.get(square);
    return man && man.color === me ? P.chess.moves({ square: square, verbose: true }).map(function (m) { return m.to; }).filter(function (t, i, all) { return all.indexOf(t) === i; }) : null;
  }, tried);
  P.board.set(z.p.fen);
  P.board.last([z.p.last.slice(0, 2), z.p.last.slice(2, 4)], checked());
  P.board.on = true;
  panel('turn');
}
// The square of a king in check.
function checked() {
  if (!P.chess.isCheck()) return '';
  var side = P.chess.turn(), found = '';
  P.chess.board().forEach(function (r) { r.forEach(function (m) { if (m && m.type === 'k' && m.color === side) found = m.square; }); });
  return found;
}
function tried(from, to) {
  var all = P.chess.moves({ square: from, verbose: true }).filter(function (m) { return m.to === to; });
  if (all.length > 1) { // a pawn on the last row
    P.board.on = false;
    return P.board.promote(to, P.chess.turn(), function (piece) { P.board.on = true; if (piece) answerWith(from + to + piece); else P.board.go(P.chess.fen()); });
  }
  answerWith(all[0].lan);
}
function put(uci) {
  P.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  P.board.go(P.chess.fen(), uci);
  P.board.last([uci.slice(0, 2), uci.slice(2, 4)], checked());
}
function note(state) { if (P.z.state !== state) { P.z.state = state; var s = {}; s[P.z.p.ply] = state; change(P.z.c.id, { solved: s }); } }
function answerWith(uci) {
  var me = P, step = P.z.p.steps[P.step], was = P.chess.fen(), last = P.board.squares;
  P.board.on = false;
  put(uci);
  if (step.good.indexOf(uci) >= 0 || P.chess.isCheckmate()) {
    P.found = P.step ? P.found : P.chess.history().pop();
    P.board.sign(uci.slice(2, 4), 'right');
    return follow();
  }
  P.board.sign(uci.slice(2, 4), 'wrong');
  P.failed = true;
  note(2);
  panel('wrong', P.step === 0 && uci === P.z.p.played);
  setTimeout(function () {
    if (P !== me || P.over) return;
    P.chess.undo();
    P.board.sign('');
    P.board.go(was);
    P.board.last(last, checked());
    P.board.on = true;
  }, 900);
}
// After a right move: the opponent's reply, or the end.
function follow() {
  var me = P, reply = P.z.p.steps[P.step].reply;
  if (!reply || P.chess.isGameOver()) return finish();
  panel('right');
  P.step++;
  setTimeout(function () {
    if (P !== me) return;
    P.board.sign('');
    put(reply);
    if (P.show) return setTimeout(function () { if (P === me) solution(); }, 700);
    P.board.on = true;
    panel('turn');
  }, 700);
}
function finish() {
  P.over = true;
  if (!P.failed) note(1);
  streak = streak.concat(!P.failed).slice(-12);
  panel('done');
}
function solution() {
  P.show = P.failed = true;
  P.board.on = false;
  var uci = P.z.p.steps[P.step].good[0];
  put(uci);
  P.board.sign(uci.slice(2, 4), 'right');
  follow();
}
function panel(state, same) {
  var z = P.z, p = z.p, side = P.z.c.me === 'white' ? 'White' : 'Black', played = numbered(p.ply, p.san), out;
  var king = html`<i class="king ${z.c.me === 'white' ? 'wK' : 'bK'}"></i>`;
  if (state === 'turn') out = html`<div class="say2">${king}<div><strong>Your turn</strong><p>${P.step ? 'Find the next move for ' + side + '.' : html`You played <b>${played}</b> here. Find a better move for ${side}.`}</p></div></div>`;
  if (state === 'right') out = html`<div class="say2 good"><i class="sign">✓</i><div><strong>Best move!</strong><p>Keep going.</p></div></div>`;
  if (state === 'wrong') out = html`<div class="say2 bad"><i class="sign">✗</i><div><strong>${same ? "That's the move you played" : "That's not the move"}</strong><p>Try something else.</p></div></div>`;
  if (state === 'done') {
    var names = p.steps[0].good.map(function (u) { return new ChessJS.Chess(p.fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; });
    var also = names.slice(1), more = nextPuzzle();
    out = html`<div class="say2 ${P.failed ? '' : 'good'}"><i class="sign">${P.failed ? '✗' : '✓'}</i><div><strong>${P.failed ? 'Puzzle complete' : 'Solved!'}</strong><p>Best: <b>${numbered(p.ply, names[0])}</b>${also.length ? html`. Also good: ${also.slice(0, 4).join(', ')}${also.length > 4 ? ' and ' + (also.length - 4) + ' more' : ''}` : ''}</p></div></div>
      <p class="tale">Your ${p.san} (${p.kind.toLowerCase()}) went from ${p.from} to ${p.to}.</p>
      ${more ? html`<button class="btn" data-do="nextPuzzle">Next puzzle</button>` : html`<p class="tale">That was the last one. New puzzles come with your next games.</p>`}`;
  }
  el('panel').innerHTML = html`<div class="feedback" role="status">${out}</div>
    <div class="links">${state === 'done' ? html`<button data-do="againPuzzle">Try again</button>${/lichess\.org/.test(z.c.link) ? html`<button data-open="link:${z.c.link}#${p.ply - 1}">Analyse on Lichess</button>` : ''}` : html`<button data-do="solution">View the solution</button>`}</div>
    ${streak.length ? html`<div class="streak" aria-label="Last puzzles">${streak.map(function (ok) { return html`<i class="${ok ? 'ok' : 'no'}">${ok ? '✓' : '✗'}</i>`; })}</div>` : ''}
    <button class="from" data-go="game" data-about="${z.c.id}">${ICON[kindOf(z.c)]}<span>From your game vs <b>${z.c.players[other(z.c)][0]}</b><small>${z.c.tc}, ${day(z.c)}</small></span>${ICON.next}</button>`.raw;
}
var LIVE = ['home', 'games', 'past', 'game', 'brilliant', 'settings', 'places', 'telegram', 'access', 'update'];
var MAKERS = [
  [/xiaomi|redmi|poco/i, 'On your phone, also open app info, switch on Autostart, and set Battery saver to No restrictions.'],
  [/oppo|realme|oneplus/i, 'On your phone, also open app info, then Battery usage, and allow auto launch and background activity.'],
  [/vivo|iqoo/i, 'On your phone, also open app info, then Battery, and allow background use. Switch on Autostart too, if you see it.'],
  [/huawei|honor/i, 'On your phone, also open app info, then Battery or App launch, and allow it to start and run by itself.'],
  [/samsung/i, 'On your phone, also open app info, then Battery, and choose Unrestricted.']
];

var READY = {
  user: function () {
    el('form').onsubmit = function (e) {
      e.preventDefault();
      var name = el('name').value;
      el('name').blur();
      job(page.querySelector('.btn'), 'Checking', function () {
        return ask('player', name).then(function (user) { return setup ? user : ask('settings', JSON.stringify({ user: user })); });
      }, function () { if (setup) go('cloud'); else { toast('Saved'); window.goBack(); } });
    };
  },
  game: function () { var p = el('picture'); if (p) p.onload = function () { p.className = 'picture auto'; }; },
  past: function (first) { if (first && !M.busy && !M.error && !M.cache[M.month]) month(M.month); },
  puzzles: function () {
    P = null;
    if (!el('board')) return;
    var z = nextPuzzle();
    if (z) start(z); else { // all solved: start over from the newest
      z = puzzles()[0];
      start(z);
    }
  },
  about: function () { el('texts').ontoggle = function () { el('texts').querySelector('pre').textContent = window.LICENCES || ''; }; }
};

// ----- actions -----

var keep = true, suggested = '';
function suggestion() {
  if (suggested) return suggested;
  var base = (S.user || S.status.user || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 14);
  if (!/^[A-Za-z]/.test(base)) base = 'P' + base;
  return (suggested = base + '_' + Math.floor(1000 + Math.random() * 9000) + '_bot');
}
// Each finds what it needs in whatever was copied.
function botToken(text) { var m = text.match(/\d{6,}:[A-Za-z0-9_-]{30,}/); return m ? m[0] : ''; }
function cloudKey(text) { var m = text.match(/Bearer\s+([A-Za-z0-9_-]{30,})/) || text.trim().match(/^([A-Za-z0-9_-]{30,})$/); return m ? m[1] : ''; }
function webhook(text) { var m = text.match(/https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+/); return m ? m[0] : ''; }

function progress(step) { var s = page.querySelector('.say'); if (s) s.textContent = step; }
function create(account) {
  var update = extra === 'update';
  job(el('paste'), update ? 'Updating' : 'Creating', function () {
    return ask('create', JSON.stringify({ key: key, keep: keep, account: account || '', update: update }), '', progress);
  }, function () {
    key = '';
    if (update) { toast('Your bot is up to date'); return go('home'); }
    setup = true; trail = []; show('places');
  });
}
function accounts(list) {
  el('accounts').innerHTML = html`<div class="head"><h2>Which account?</h2></div><ul class="list">${list.map(function (a) { return row(a.name, '', 'data-do="account" data-about="' + esc(a.id) + '"'); })}</ul>`.raw;
  el('accounts').scrollIntoView({ block: 'nearest' });
}
var DO = {
  back: function () { window.goBack(); },
  begin: function () { setup = true; go('user'); },
  power: function () {
    if (S.on && !S.usage) return go('access');
    phone.turn(!S.on);
    refresh();
    if (S.on && !S.usage) go('access');
  },
  closeSheet: function () { closeSheet(); },
  undo: function () { var f = undo; el('toast').className = ''; undo = null; if (f) f(); },
  kind: function (b) { V.kind = b.dataset.about; many = 60; phone.view(JSON.stringify(V)); load(); draw(); },
  sort: function () {
    sheet('Sort by', html`<ul class="list">${Object.keys(SORTS).map(function (k) { return html`<li><button class="row" role="radio" aria-checked="${V.sort === k ? 'true' : 'false'}" data-do="sortBy" data-about="${k}"><span><b>${SORTS[k][0]}</b></span><i class="ring"></i></button></li>`; })}</ul>`);
  },
  sortBy: function (b) { closeSheet(); V.sort = b.dataset.about; many = 60; phone.view(JSON.stringify(V)); load(); draw(); window.scrollTo(0, 0); },
  showMore: function () { many += 60; drawn = ''; draw(); },
  more: function (b) {
    var c = byId(b.dataset.about);
    sheet('vs ' + c.players[other(c)][0], html`<ul class="list">${row(c.pinned ? 'Unpin' : 'Pin to the top', '', 'data-do="pin" data-about="' + esc(c.id) + '"', ICON.pin)}${row('Delete', (c.puzzles || []).length ? 'Its puzzles go too' : '', 'data-do="remove" data-about="' + esc(c.id) + '"', html`<svg class="bin" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400L17.500 7"/></svg>`)}</ul>`);
  },
  pin: function (b) { closeSheet(); var c = byId(b.dataset.about), on = !c.pinned; change(c.id, { pinned: on }); toast(on ? 'Pinned' : 'Unpinned'); drawn = ''; draw(); },
  remove: function (b) {
    var id = b.dataset.about;
    closeSheet();
    change(id, { gone: true });
    if (here === 'game') window.goBack(); else { drawn = ''; draw(); }
    toast('Game deleted', function () { change(id, { gone: false }); drawn = ''; draw(); });
  },
  month: function (b) { var m = b.dataset.about; if (M.cache[m]) { M.month = m; many = 60; drawn = ''; draw(); } else month(m); },
  months: function () {
    sheet('Month', html`<ul class="list">${M.months.map(function (m) { return html`<li><button class="row" role="radio" aria-checked="${M.month === m ? 'true' : 'false'}" data-do="pickMonth" data-about="${m}"><span><b>${monthName(m)}</b></span><i class="ring"></i></button></li>`; })}</ul>`);
  },
  pickMonth: function (b) { closeSheet(); DO.month(b); },
  review: function (b) { var id = b.dataset.about; job(b, 'Adding', function () { return ask('review', JSON.stringify({ id: id, month: M.month })); }, function () { toast('Your review takes a minute or two'); drawn = ''; draw(); soon(1500); }); },
  reviewAgain: function (b) {
    var c = byId(extra), d = new Date(c.at * 1000);
    job(b, 'Adding', function () { return ask('review', JSON.stringify({ id: c.id, month: d.getUTCFullYear() + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2) })); }, function () { toast('Your review takes a minute or two'); drawn = ''; draw(); soon(1500); });
  },
  makePuzzles: function (b) {
    var list = unchecked().slice(0, Number(b.dataset.about) || 5);
    job(b, 'Adding your games', function () {
      return list.reduce(function (before, c) {
        var d = new Date(c.at * 1000);
        return before.then(function () { return ask('review', JSON.stringify({ id: c.id, month: d.getUTCFullYear() + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2) })); });
      }, Promise.resolve());
    }, function () { toast('The first game is done in a minute or two'); go('home'); soon(1500); });
  },
  nextPuzzle: function () { var z = nextPuzzle(); if (z) { start(z); el('board').scrollIntoView({ block: 'nearest' }); } },
  againPuzzle: function () { start(P.z); },
  solution: function () { if (!P.over && !P.show) { note(2); solution(); } },
  keep: function (b) { keep = !keep; b.setAttribute('aria-checked', keep); drawn = ''; },
  create: function () {
    key = cloudKey(phone.paste());
    el('accounts').innerHTML = '';
    if (!key) return problem("That isn't a Cloudflare key. Copy it from the page that appears after Create Token, then try again.");
    create();
  },
  account: function (b) { el('accounts').innerHTML = ''; create(b.dataset.about); },
  updateBot: function (b) {
    if (!S.cloudKey) return go('cloud', 'update');
    job(b.classList.contains('btn') ? b : null, 'Updating', function () { return ask('create', JSON.stringify({ update: true }), '', progress); }, function () { toast('Your bot is up to date'); drawn = ''; draw(); });
  },
  phone: function () {
    var on = !S.status.phone;
    save({ phone: on }, null, '', function () { drawn = ''; draw(); if (on && !S.notifications && !setup) phone.open('notifications'); });
  },
  placed: function () {
    var st = S.status;
    if (!st.phone && !st.telegram && !st.discord) return problem('Choose at least one place.');
    go('access');
  },
  copy: function (b) { phone.copy(suggested); b.lastElementChild.textContent = 'Copied'; },
  telegram: function (b) {
    var token = botToken(phone.paste());
    if (!token) return problem("That isn't BotFather's message. Copy the one with your token in it, then try again.");
    save({ telegram: token }, b, 'Connecting');
  },
  noTelegram: function (b) { save({ telegram: null }, b, 'Stopping', function () { suggested = ''; window.goBack(); }); },
  discord: function (b) {
    var url = webhook(phone.paste());
    if (!url) return problem("That isn't a webhook URL. It starts with https://discord.com/api/webhooks/");
    save({ discord: url }, b, 'Connecting', function () { toast('Discord is connected'); window.goBack(); });
  },
  noDiscord: function (b) { save({ discord: null }, b, 'Stopping'); },
  link: function (b) { var text = phone.paste(); job(b, 'Connecting', function () { return ask('link', text); }, function () { setup = false; trail = []; if (S.usage) go('home'); else { setup = true; show('access'); } }); },
  ask: function (b) { job(b, 'Looking', function () { return ask('ask'); }, function () { refresh(); soon(1500); }); },
  check: function () { job(null, '', function () { toast('Checking'); return ask('check', 'now'); }, function () { if (S.update) go('update'); else { toast('You have the newest version'); drawn = ''; draw(); } }); },
  test: function () { job(null, '', function () { return ask('status'); }, function () { toast('Your bot answered. It is up to date.'); drawn = ''; draw(); }); },
  forgetKey: function () { job(null, '', function () { return ask('forgetKey'); }, function () { toast('Key removed from this phone'); drawn = ''; draw(); }); },
  install: function (b) { job(b, 'Updating', function () { return ask('install', '', '', progress); }, function () { progress('Android will ask you to confirm.'); }); }
};
document.addEventListener('click', function (e) {
  var b = e.target.closest ? e.target.closest('button') : null;
  if (!b || b.disabled) return;
  if (b.dataset.do) DO[b.dataset.do](b);
  else if (b.dataset.open) phone.open(b.dataset.open);
  else if (b.dataset.go) go(b.dataset.go, b.dataset.about);
});

// ----- keeping up to date -----

var timer, asking = false;
// Asks the bot how it is doing: every few seconds while it reviews, otherwise about once a minute.
function soon(ms) { clearTimeout(timer); timer = setTimeout(poll, ms); }
function poll() {
  if (document.hidden || !S.linked || asking || busy) return soon(3000);
  asking = true;
  ask('status').catch(function () {}).then(function () {
    asking = false;
    refresh();
    var st = S.status, close = st.nextIn !== null && st.nextIn !== undefined && st.nextIn < 90;
    soon(st.reviewing || st.asked || st.looking ? 1500 : here === 'telegram' || here === 'places' ? 3000 : close ? 8000 : 60000);
  });
}
window.resumed = function () {
  refresh();
  var card = phone.opened();
  if (card && card !== 'null' && S.linked) { trail = [['home', null]]; show('game', card); }
  soon(100);
  if (!setup && S.linked) ask('check').then(refresh, function () {});
};
setInterval(function () { if (!document.hidden) refresh(); }, 3000);

(function () {
  load();
  var step = S.step;
  if (step === 'cloud' && !S.user) step = 'user';
  if ((step === 'places' || step === 'access') && !S.linked) step = '';
  if (step) { setup = true; show(step); } else show(S.linked ? 'home' : 'welcome');
  window.resumed();
})();
})();
