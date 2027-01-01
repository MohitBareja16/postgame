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
var TABS = ['home', 'games', 'settings'];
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
function toast(text) {
  el('toast').textContent = text;
  el('toast').className = 'show';
  clearTimeout(hiding);
  hiding = setTimeout(function () { el('toast').className = ''; }, 4000);
}
function load() {
  S = JSON.parse(phone.state());
  S.status = S.status || {};
  if (S.dark) document.documentElement.dataset.dark = ''; else delete document.documentElement.dataset.dark;
}
function when(ms) {
  var d = new Date(ms), now = new Date();
  var days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5);
  var clock = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  return days === 0 ? clock : days === 1 ? 'yesterday at ' + clock : 'on ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
var old = function () { return S.linked && S.status.version && S.status.version < S.botVersion; };
function timeLeft(s) { return s < 60 ? 'About ' + Math.max(5, Math.ceil(s / 5) * 5) + ' seconds left' : 'About ' + Math.round(s / 60) + ' min left'; }
function cards() { return S.status.cards || []; }

// ----- moving around -----

function go(name, about) {
  if (busy) return;
  if (TABS.indexOf(name) >= 0) { trail = []; setup = false; phone.step(''); } else if (here && here !== name) trail.push([here, extra]);
  show(name, about);
}
window.go = go;
function show(name, about) {
  here = name; extra = about || null; drawn = '';
  load();
  if (setup && ORDER.indexOf(name) > 0) phone.step(name);
  draw();
  window.scrollTo(0, 0);
  page.focus({ preventScroll: true });
}
window.goBack = function () {
  if (busy) return true;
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
  return html`<${raw(tap ? 'button data-go="game" data-about="' + Number(c.id) + '"' : 'div')} class="game ${c.result}"><div class="result">${c.title}<small>${c.tc}</small></div><div class="sides">${side(c.me, tap ? c.players[c.me][0] : 'You')}${side(them, tap ? c.players[them][0] : 'Opponent')}</div></${raw(tap ? 'button' : 'div')}>`;
}
function row(title, sub, attrs, right) {
  return html`<li><button class="row" ${raw(attrs)}><span><b>${title}</b>${sub ? html`<small>${sub}</small>` : ''}</span>${right === undefined ? ICON.next : right}</button></li>`;
}
function toggle(title, sub, name, on) {
  return html`<li><button class="row" role="switch" aria-checked="${on ? 'true' : 'false'}" data-do="${name}"><span><b>${title}</b><small>${sub}</small></span><i class="sw"></i></button></li>`;
}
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
    if (r || st.asked || st.looking) out.push(html`<div class="working" role="status"><b>${r ? 'Reviewing your game vs ' + r.opponent : 'Finding your game'}</b><div class="bar${r ? '' : ' search'}"><div style="width:${r ? Number(r.done) : 30}%"></div></div>${r && r.left ? html`<p class="soft small" style="margin-top:8px">${timeLeft(r.left)}</p>` : ''}${r && r.more ? html`<p class="soft small" style="margin-top:8px">${r.more === 1 ? '1 more game' : r.more + ' more games'} after this</p>` : ''}</div>`);
    else if (st.said && Date.now() - st.said.at < 36e5) out.push(html`<div class="working" role="status"><p>${st.said.text.replace(/\n/g, '. ')}</p></div>`);
    if (latest) out.push(html`<div class="head"><h2>Latest game</h2><span class="soft small">${when(latest.at * 1000).replace(/^on /, '')}</span></div>${game(latest, true)}`);
    if (st.version > 1) out.push(html`<div class="stack"><button class="btn ${latest ? 'tint' : ''}" data-do="ask" ${raw(r || st.asked || st.looking ? 'disabled' : '')}>${latest ? 'Check for a new game' : 'Review my last game'}</button></div>`);
    return html`${out}`;
  },
  games: function () {
    if (!cards().length) return html`<h1>Games</h1><div class="empty">${ICON.pawn}<p>${old() ? 'Update your bot to see your games here.' : 'Your reviewed games will be listed here.'}</p></div>`;
    return html`<h1>Games</h1><ul class="list">${cards().map(function (c) {
      var them = c.me === 'white' ? 'black' : 'white';
      return html`<li class="${c.result}"><button class="row" data-go="game" data-about="${c.id}"><i class="dot"></i><span><b>${c.players[them][0]}</b><small>${c.title}, ${when(c.at * 1000).replace(/^on /, '')}</small></span><span class="score">${c.accuracy[c.me]}%<small>${c.rating[c.me]}</small></span></button></li>`;
    })}</ul><p class="soft small" style="margin:12px 4px">Your accuracy and estimated game rating. The last 20 games are kept.</p>`;
  },
  game: function () {
    var c = cards().filter(function (x) { return x.id === extra; })[0];
    if (!c) return html`${top('Game')}<p class="lead">This game is no longer kept.</p>`;
    return html`<div class="top"><button class="back" data-do="back" aria-label="Back">${ICON.back}</button><h2>vs ${c.players[c.me === 'white' ? 'black' : 'white'][0]}</h2></div>
      ${c.picture ? html`<img class="picture" id="picture" alt="Review card: ${c.title}, your accuracy ${c.accuracy[c.me]}%" src="${PICTURES + c.id}.png">` : game(c, true)}
      <div class="stack pair" style="margin-top:14px"><button class="btn" data-open="link:${c.link}">Lichess</button><button class="btn tint" data-open="link:${c.url}">chess.com</button></div>
      ${c.learn.length ? html`<div class="head"><h2>${c.learn.length === 1 ? 'The move' : 'Moves'} to learn from</h2></div><ul class="list">${c.learn.map(function (l) {
        return html`<li class="learn"><b>${l.move}</b> <span class="soft">${l.kind.toLowerCase()}</span><p>Better: <b>${l.better}</b></p><p class="soft small">${l.from} became ${l.to}</p></li>`;
      })}</ul>` : html`<p class="lead">Clean game: no mistakes, misses or blunders.</p>`}`;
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
      <p>Accuracy and move labels come from Stockfish and the formulas Lichess publishes, so they can differ from chess.com's. The game rating is an estimate.</p>
      <p>Postgame is free software under the GNU General Public License, version 3, because it contains Stockfish. It also uses resvg (MPL 2.0), chess.js (BSD 2-Clause), Lichess opening names (CC0), and the Barlow and Onest typefaces (OFL 1.1).</p></div>
      <div class="stack"><button class="btn tint" data-open="source">Source code on GitHub</button></div>
      <details id="texts"><summary>Full licence texts</summary><pre></pre></details>`;
  }
};
var PICTURES = 'https://postgame.invalid/card/';
var LIVE = ['home', 'games', 'settings', 'places', 'telegram', 'access', 'update'];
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
