import { DurableObject } from 'cloudflare:workers';
import { createEngine } from './engine.js';
import { Chess } from './chess.js';
import stockfish from './stockfish.wasm';
import { initWasm, Resvg } from './resvg.js';
import resvgWasm from './resvg.wasm';
import medium from './medium.ttf';
import semibold from './semibold.ttf';
import bold from './bold.ttf';
import bookText from './book.txt';

// Chess.com game reviews, on Cloudflare Workers (free plan).
//
// Sleeps until it is woken. Two things wake it:
//   - the phone calling /ping/<key> when you leave the chess.com app
//   - asking for a review, in the app or with the button in Telegram. The app can ask for any past game.
// It then fetches your game list, analyses new rapid/blitz games with Stockfish and sends you
// a card for each. After a ping it looks a few times, then goes back to sleep.
//
// Cards go to any of: a Telegram bot, a Discord channel, the Postgame app. The app sets these
// through /app/settings, and they are kept in the Coach object.
//
// In Telegram there is one message per game: a card (picture) with a short caption.
// Progress notes and button taps are deleted as soon as they are out of date.
//
// A game is in chess.com's list seconds after it ends, but chess.com's network keeps a copy of
// that list in each part of the world. A copy that is asked for again and again goes on being
// handed out for hours; one that has been left alone is made anew at the next request. So the bot
// has a Scout in each part of the world, and never asks one that hasn't rested. The list comes in
// two formats with separate copies, which doubles the number of sources. A list is new if
// cf-cache-status says it isn't a copy and Last-Modified is now: an old list can be "revalidated".
//
// The Scouts also share the analysis, so that a game takes seconds instead of a minute.
//
// Settings in Cloudflare: APP_KEY (secret), CHESSCOM_USERNAME (text), COACH and SCOUT (Durable Objects).
// Bots made before version 2 have TELEGRAM_TOKEN (secret) instead of APP_KEY; both work.
// Winning chances and game phases follow the formulas Lichess publishes.

const VERSION = 5;         // raise this with every change, so the app offers the update
const CHESS_API = 'https://api.chess.com/pub/player/';
const BUTTON = '♟ Analyse my last game';
const LOOKS = [2, 25];            // seconds after a ping
const SHORT = [2];                // the same, if chess.com was open for less than a minute
const REST = 3900;                // seconds to leave a source alone before asking it again
const TRIES = 3;                  // sources to ask per look
const REGIONS = ['apac', 'oc', 'wnam', 'afr', 'eeur', 'enam', 'weur'];
const NODES = 2000000;            // search effort per position
const BATCH = 2;                  // positions per piece of work: four took up to 29.9 of the 30 CPU seconds allowed
const PACE = 700;                 // milliseconds per position, until the bot has timed itself
const SOURCES = ['', '/pgn'].flatMap((format) => REGIONS.map((region) => region + format));
const TAIL = 40;                  // newest games to read from a month
const MAX_JOBS = 10;
const KEEP = 30;                  // newest cards kept here; the app keeps its own copy of every card
const PUZZLES = 6;                // most puzzles made from one game

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const coach = env.COACH.get(env.COACH.idFromName('me'));
    if (url.pathname === '/telegram' && request.method === 'POST') {
      if (!(await coach.knows('webhook', request.headers.get('X-Telegram-Bot-Api-Secret-Token')))) return new Response('Forbidden', { status: 403 });
      const { message } = await request.json();
      if (message?.chat?.type === 'private') ctx.waitUntil(coach.message(message.chat.id, message.text || '', url.origin, message.message_id));
      return new Response('ok');
    }
    if (url.pathname.startsWith('/ping/')) {
      if (!(await coach.knows('ping', url.pathname.slice(6)))) return new Response('Forbidden', { status: 403 });
      ctx.waitUntil(coach.ping(Number(url.searchParams.get('s') || 600)));
      return new Response('ok');
    }
    if (url.pathname.startsWith('/app/')) {
      if (!(await coach.knows('ping', request.headers.get('X-Postgame-Key')))) return new Response('Forbidden', { status: 403 });
      const what = url.pathname.slice(5);
      if (what === 'status') return Response.json(await coach.status(Number(url.searchParams.get('since') || 0)));
      if (what === 'past') return Response.json(await coach.past(url.searchParams.get('month')));
      if (what === 'review' && request.method === 'POST') return Response.json(await coach.review(await request.json()));
      if (what === 'ask' && request.method === 'POST') return Response.json(await coach.ask());
      if (what === 'settings' && request.method === 'POST') return Response.json(await coach.settings(await request.json(), url.origin));
      const png = what.match(/^card\/(\d+)\.png$/) && (await coach.picture(what.match(/\d+/)[0]));
      return png ? new Response(png, { headers: { 'Content-Type': 'image/png' } }) : new Response('Not found', { status: 404 });
    }
    const page = url.pathname.match(/^\/g\/(\d+)$/);
    if (page) {
      const game = await coach.recent(page[1]);
      return game ? html(importPage(game.pgn, game.black)) : new Response('Game not found.', { status: 404 });
    }
    return new Response('Chess bot is running.');
  },
};

// One per part of the world: fetches the game list there, and helps with the analysis.
export class Scout extends DurableObject {
  async games(user, months, format) {
    const lists = [];
    for (const month of months) lists.push(await monthGames(user, month, format));
    return { games: lists.flatMap((l) => l.games).filter(wanted), fresh: lists[0].fresh };
  }

  // A whole month, and which months there are.
  async past(user, month) {
    const r = await fetch(`${CHESS_API}${user}/games/archives`, { headers: agent(user) });
    const months = r.ok ? (await r.json()).archives.map((u) => u.split('/').slice(-2).join('/')).reverse() : [];
    const games = month || months.length ? (await monthGames(user, month || months[0], '', true)).games : [];
    return { months, month: month || months[0] || null, games: games.filter(wanted) };
  }

  // Finds the good moves in a position where the player went wrong.
  solve(played, side) { return this.turn(() => solve(played, side)); }

  // Evaluates some of a game's positions. `line` has each move and the position before it.
  weigh(line, plies, ending) {
    const work = async () => {
      const found = [];
      for (const ply of [...plies].reverse()) found.unshift(await weigh(line, ply, ending, !found.length)); // what follows helps to judge what came before
      return found;
    };
    return this.turn(work);
  }

  // Scouts can end up in the same process, where they share one engine: take turns.
  turn(work) {
    const turn = (queueForEngine || Promise.resolve()).catch(() => {}).then(work);
    queueForEngine = turn;
    return turn;
  }
}
let queueForEngine = null;

export class Coach extends DurableObject {
  read(key, fallback) { return this.ctx.storage.kv.get(key) ?? fallback; }
  write(key, value) { this.ctx.storage.kv.put(key, value); }

  // ----- settings -----

  // { user, phone: bool, telegram: { token, bot } or null, discord: { url, name } or null }
  config() { return this.read('config', {}); }
  user() { return (this.config().user || this.env.CHESSCOM_USERNAME || '').trim().toLowerCase(); }
  token() {
    const { telegram: t } = this.config();
    return t === undefined ? this.env.TELEGRAM_TOKEN || '' : t?.token || '';
  }
  talks() { return !!this.token() && !!this.read('owner'); } // someone pressed Start in Telegram
  ready() { const c = this.config(); return this.talks() || !!c.discord || !!c.phone; }

  // The app's private key. Older bots made it from the Telegram token.
  async key() { return this.env.APP_KEY || (this.env.TELEGRAM_TOKEN ? (await derive(this.env.TELEGRAM_TOKEN, 'ping')).slice(0, 32) : ''); }
  async knows(purpose, sent) {
    const right = purpose === 'ping' ? await this.key() : this.token() && (await derive(this.token(), purpose));
    return !!right && sent === right;
  }

  // Changes only what is in `patch`. Returns the new status, or { error } in words for the person.
  async settings(patch, origin) {
    this.write('origin', origin);
    const c = this.config();
    try {
      if (patch.telegram) {
        const me = await telegram(patch.telegram, 'getMe', {}).catch(() => { throw new Error("Telegram doesn't recognise that token."); });
        if (this.token() && this.token() !== patch.telegram) await this.leaveTelegram();
        await telegram(patch.telegram, 'setWebhook', { url: `${origin}/telegram`, secret_token: await derive(patch.telegram, 'webhook'), allowed_updates: ['message'] });
        c.telegram = { token: patch.telegram, bot: me.username };
      } else if (patch.telegram === null) {
        await this.leaveTelegram();
        c.telegram = null;
      }
      if (patch.discord) {
        if (!DISCORD.test(patch.discord)) throw new Error("That isn't a Discord webhook link.");
        const r = await fetch(patch.discord);
        if (!r.ok) throw new Error(r.status === 404 || r.status === 401 ? 'Discord says that webhook no longer exists.' : `Discord didn't answer (error ${r.status}). Try again in a minute.`);
        const { name } = await r.json();
        await discord(patch.discord, { content: 'Connected. Your chess.com game reviews will appear here.' });
        c.discord = { url: patch.discord, name };
        this.write('discordProblem', '');
      } else if (patch.discord === null) {
        c.discord = null;
        this.write('discordProblem', '');
      }
      if ('phone' in patch) c.phone = !!patch.phone;
      if (patch.user && patch.user.trim().toLowerCase() !== this.user()) {
        c.user = patch.user.trim();
        for (const key of ['looks', 'queue', 'taps']) this.write(key, []);
        this.write('touched', {});
        this.write('last', null);
        this.write('since', nowSeconds());
      }
      this.write('config', c);
      if (!this.read('since')) this.write('since', nowSeconds());
    } catch (err) {
      console.error(err);
      return { error: err.message };
    }
    return this.status();
  }

  async leaveTelegram() {
    const token = this.token();
    if (token) await telegram(token, 'deleteWebhook', {}).catch(console.warn);
    for (const key of ['owner', 'note', 'taps']) this.ctx.storage.kv.delete(key);
  }

  // Everything the app shows. Only cards made after `since` (seconds) are included.
  async status(since = 0) {
    const c = this.config();
    const queue = this.read('queue', []);
    const job = queue[0];
    const seeking = Date.now() - this.read('seeking', 0) < 60000; // looking at this very moment
    const next = this.read('asked') || job || seeking ? Date.now() : this.read('looks', [])[0];
    const total = job?.moves ? job.moves.length + 1 : 60;
    const done = job?.evals ? job.evals.filter(Boolean).length : 0;
    // How long it will take: first from earlier games, then from how fast this one is going.
    const spent = job?.began ? Date.now() - job.began : 0, real = (0.92 * done) / total; // the rest is for its puzzles
    const whole = real > 0.1 ? spent / real : total * this.read('pace4', PACE);
    const share = Math.max(real, Math.min(0.95, spent / whole));
    const left = Math.ceil((whole * (1 - share)) / 1000) + 3;
    let bot = c.telegram?.bot;
    if (!bot && this.token()) {
      bot = (await telegram(this.token(), 'getMe', {}).catch(() => ({}))).username || '';
      if (bot) this.write('config', { ...c, telegram: { token: this.token(), bot } });
    }
    return {
      version: VERSION,
      user: c.user || this.env.CHESSCOM_USERNAME || '',
      phone: !!c.phone,
      telegram: this.token() ? { bot, started: !!this.read('owner') } : null,
      discord: c.discord ? { name: c.discord.name, problem: this.read('discordProblem', '') } : null,
      reviewing: job ? { opponent: job.opponent, done: Math.round(100 * share), more: queue.length - 1, left } : null,
      looking: !job && !!next && next - Date.now() < 100000, // for a game you just finished
      asked: !!this.read('asked'),
      queue: queue.map((j) => j.id),
      nextIn: next ? Math.max(0, Math.round((next - Date.now()) / 1000)) : null,
      said: this.read('said', null),
      cards: this.read('cards', []).filter((x) => !since || (x.made || 0) > since),
    };
  }

  // ----- past games -----

  // The Scout whose copy of the newest month was asked for last: its list has the games reviewed so far,
  // and the sources that are resting for the next game are left alone.
  keeper(month) {
    const touched = this.read('touched', {});
    const [source] = Object.keys(touched).filter((key) => key.endsWith(` ${month}`) && !key.includes('/pgn ')).sort((a, b) => touched[b] - touched[a]);
    return source ? source.split(' ')[0] : 'weur';
  }
  async month(month) {
    const now = monthOf(new Date());
    const region = this.keeper(now);
    const scout = this.env.SCOUT.get(this.env.SCOUT.idFromName(region), { locationHint: region });
    const found = await scout.past(this.user(), month);
    if (found.month === now) this.write('touched', { ...this.read('touched', {}), [`${region} ${now}`]: nowSeconds() });
    return found;
  }

  // A month of games to choose from, newest first.
  async past(month) {
    if (month && !MONTH.test(month)) return { error: 'No such month.' };
    try {
      const found = await this.month(month);
      const games = found.games.map((g) => toJob(g, this.user())).sort((a, b) => b.end - a.end);
      return { months: found.months, month: found.month, games: games.map(({ id, twin: other, end, result, title, tc, me, players }) => ({ id, twin: other, at: end, result, title, tc, me, players })) };
    } catch (err) {
      console.error(err);
      return { error: err.message };
    }
  }

  // Reviews one game from the past. Its card goes to the app only.
  async review({ id, month }) {
    const queue = this.read('queue', []);
    if (queue.some((j) => j.id === id)) return this.status();
    if (queue.length >= MAX_JOBS) return { error: `${MAX_JOBS} games are waiting already. Try again when some are done.` };
    try {
      const game = MONTH.test(month) && (await this.month(month)).games.find((g) => gameId(g) === String(id) || twin(g) === String(id));
      if (!game) return { error: "chess.com's list doesn't have that game." };
      this.write('queue', [...this.read('queue', []), { ...toJob(game, this.user()), id: String(id), picked: true }]);
      this.write('said', null);
      await this.schedule();
    } catch (err) {
      console.error(err);
      return { error: err.message };
    }
    return this.status();
  }

  picture(id) { return this.read(`png:${id}`, null); }

  // ----- Telegram -----

  call(method, body) { return telegram(this.token(), method, { chat_id: this.read('owner'), ...body }); }
  say(text, extra = {}) {
    return this.call('sendMessage', { text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra });
  }

  // The one temporary note in the chat, also shown in the app. A new note replaces the old one; a review removes it.
  async note(text, extra) {
    await this.tidy();
    this.write('said', { text: plain(text), at: Date.now() });
    if (!this.talks()) return;
    const sent = await this.say(text, { disable_notification: true, ...extra });
    this.write('note', sent.message_id);
  }
  async tidy() {
    const ids = [...this.read('taps', []), this.read('note')].filter(Boolean);
    this.write('taps', []);
    this.write('note', 0);
    this.write('said', null);
    if (ids.length && this.talks()) await this.call('deleteMessages', { message_ids: ids }).catch(console.warn);
  }

  // ----- wake-ups -----

  async message(chat, text, origin, id) {
    const owner = this.read('owner');
    if (owner && owner !== chat) {
      await telegram(this.token(), 'sendMessage', { chat_id: chat, text: 'This is a private bot.' });
      return;
    }
    if (!owner) {
      this.write('owner', chat); // the first person to write becomes the only user
      if (!this.read('since')) this.write('since', nowSeconds());
    }
    this.write('origin', origin);
    const keyboard = { keyboard: [[{ text: BUTTON }]], resize_keyboard: true, is_persistent: true };
    if (text.startsWith('/auto')) {
      await this.say(`<b>Automatic reviews</b>\n\nHave your phone open this private address when you leave the chess.com app. Tap to copy it, and don't share it.\n\n<code>${origin}/ping/${await this.key()}</code>`, { reply_markup: keyboard });
      return;
    }
    if (text.startsWith('/')) {
      await this.call('setMyCommands', { commands: [{ command: 'start', description: 'Show the review button' }, { command: 'auto', description: 'Set up automatic reviews' }] });
      await this.say('<b>Your game reviews will appear here</b>\n\nYou get one card for each rapid or blitz game after you leave chess.com. To ask for one yourself, use the button below.', { reply_markup: keyboard });
      return;
    }
    this.write('taps', [...this.read('taps', []), id].slice(-20));
    await this.call('sendChatAction', { action: 'typing' }).catch(console.warn);
    await this.ask();
  }

  async ask() {
    this.write('asked', true);
    this.write('said', null);
    this.write('left', nowSeconds());
    if (!this.read('since')) this.write('since', nowSeconds());
    await this.schedule();
    return this.status();
  }

  async ping(seconds) {
    if (!this.ready()) return;
    if (!this.read('since')) this.write('since', nowSeconds() - 3600);
    this.write('said', null);
    this.write('left', nowSeconds());
    this.write('looks', (seconds < 60 ? SHORT : LOOKS).map((s) => Date.now() + s * 1000));
    await this.schedule();
  }

  // One alarm at a time: now if there is work, else the next planned look, else none.
  async schedule() {
    const busy = this.read('asked') || this.read('queue', []).length;
    const next = busy ? Math.max(Date.now(), this.read('retryAt', 0)) : this.read('looks', [])[0];
    if (next) await this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    const asked = this.read('asked', false);
    const looks = this.read('looks', []);
    const due = looks.some((t) => t <= Date.now());
    if (asked || due) {
      this.write('asked', false);
      this.write('looks', looks.filter((t) => t > Date.now()));
      this.write('seeking', Date.now());
      try {
        await this.look(asked);
      } catch (err) {
        console.error(err);
        if (asked) await this.note(`<b>That didn't work</b>\n${escape(err.message)}`).catch(console.error);
      }
    }
    this.write('seeking', 0);
    try {
      await this.work();
      this.write('retryAt', 0);
    } catch (err) {
      console.error(err);
      await this.setback(err);
    }
    await this.schedule();
  }

  async setback(err) {
    engine = null;
    const queue = this.read('queue', []);
    const job = queue[0];
    if (!job) return;
    job.tries = (job.tries || 0) + 1;
    if (job.tries < 3) {
      this.write('queue', queue);
      this.write('retryAt', Date.now() + 30000);
      return;
    }
    const told = this.read('told', {});
    this.finish(job);
    await this.tidy();
    this.write('said', { text: `No review for your game vs ${job.opponent}. ${err.message}`, at: Date.now() });
    if (this.talks() && !job.picked && !(told.id === job.id && told.telegram)) {
      await this.say(`<b>No review for your game vs ${escape(job.opponent)}</b>\n${escape(err.message)}`, { reply_markup: links({ 'Open on chess.com': job.url }) }).catch(console.error);
    }
  }

  recent(id) { return this.read('recent', []).find((g) => g.id === id); }

  finish(job) {
    this.write('queue', this.read('queue', []).slice(1));
    this.write('told', {});
    this.write('recent', [...this.read('recent', []), { id: job.id, pgn: job.pgn, black: job.black }].slice(-20));
    this.write('done', [...this.read('done', []), job.id, job.twin].filter(Boolean).slice(-200));
  }

  // ----- finding games -----

  async look(asked) {
    const user = this.user();
    const { games, fresh: current, retryIn } = await this.fetchGames(user);

    if (!this.read('codes')) { // bots before version 3 didn't note the codes of games they had done
      this.write('codes', true);
      this.write('since', Math.max(this.read('since', 0), this.read('cards', [])[0]?.at || 0));
    }
    const queue = this.read('queue', []);
    const known = new Set([...this.read('done', []), ...queue.flatMap((j) => [j.id, j.twin])].filter(Boolean));
    const isKnown = (g) => known.has(gameId(g)) || known.has(twin(g));
    const last = this.read('last');
    const latest = games.at(-1);
    const since = this.read('since', 0);
    const firstCard = asked && !last?.id && !last?.at && latest && !queue.length;
    const fresh = games.filter((g) => (firstCard && g === latest) || (!isKnown(g) && g.end_time > since)).slice(-MAX_JOBS);
    this.write('queue', [...queue, ...fresh.map((g) => toJob(g, user))]);
    const waiting = !current && !fresh.length && !this.read('looks', []).length; // no source could make a new list
    if (fresh.length) this.write('looks', []);
    if (waiting) this.write('looks', [Date.now() + retryIn * 1000]);
    const over = current && !fresh.length && !queue.length && !this.read('looks', []).length;
    if (!asked) {
      const note = this.read('note');
      if (over) this.write('said', { text: 'No new rapid or blitz game found.', at: Date.now() });
      if (over && note) await this.call('editMessageText', { message_id: note, text: 'No new rapid or blitz game found.' }).catch(console.warn);
      if (waiting && !queue.length) this.write('said', { text: `chess.com hasn't listed your game yet. Checking again in ${Math.ceil(retryIn / 60)} min.`, at: Date.now() });
      return;
    }

    if (fresh.length) return void await this.note(`Reviewing your game vs <b>${escape(toJob(latest, user).opponent)}</b>\nReady in a minute or two.`);
    if (queue.length) return void await this.note('Still reviewing. Your card is on its way.');
    const extra = last?.id ? { reply_parameters: { message_id: last.id, allow_sending_without_reply: true } } : {};
    if (waiting) {
      return void await this.note(`<b>No newer game yet</b>\nchess.com is still giving out an old list. I'll check again in ${Math.ceil(retryIn / 60)} min.`, extra);
    }
    if (!this.read('looks', []).length) this.write('looks', [Date.now() + 20000]);
    await this.note("<b>No newer game yet</b>\nJust finished one? I'll check again in a few seconds.", extra);
  }

  // Asks the sources that have rested longest, until one makes a new list.
  async fetchGames(user) {
    const now = nowSeconds();
    const today = new Date(now * 1000);
    const months = [monthOf(today)];
    if (today.getUTCDate() === 1 && today.getUTCHours() < 14) months.push(monthOf(new Date((now - 86400) * 1000)));
    const touched = this.read('touched', {});
    const last = (source) => touched[`${source} ${months[0]}`] || 0;
    const rested = SOURCES.filter((source) => now - last(source) > REST).sort((a, b) => last(a) - last(b));
    const found = new Map();
    let fresh = false;
    let failure = null;
    for (const source of rested.slice(0, TRIES)) {
      const [region, format] = source.split('/');
      touched[`${source} ${months[0]}`] = now;
      try {
        const scout = this.env.SCOUT.get(this.env.SCOUT.idFromName(region), { locationHint: region });
        const list = await scout.games(user, months, format);
        for (const g of list.games) found.set(gameId(g), g);
        fresh = list.fresh;
        failure = null;
        console.log(`${source}: ${list.games.length} games, ${fresh ? 'new list' : 'old list'}`);
        if (fresh) break;
      } catch (err) {
        failure = err;
      }
    }
    this.write('touched', Object.fromEntries(Object.entries(touched).filter(([key]) => key.endsWith(months[0]))));
    if (!found.size && failure) throw failure;
    const retryIn = Math.max(60, Math.min(...SOURCES.map(last)) + REST - now + 5);
    return { games: [...found.values()].sort((a, b) => a.end_time - b.end_time), fresh, retryIn };
  }

  // ----- analysing -----

  async work() {
    const queue = this.read('queue', []);
    const job = queue[0];
    if (!job) return;
    if (!job.moves) {
      const chess = new Chess();
      chess.loadPgn(job.pgn);
      job.moves = chess.history({ verbose: true }).map((m) => ({ san: m.san, uci: m.lan, fen: m.before, after: m.after, captured: m.captured }));
      job.fen = chess.fen();
      job.ending = chess.isCheckmate() ? 'mate' : chess.isStalemate() || chess.isInsufficientMaterial() ? 'draw' : '';
      job.evals = Array(job.moves.length + 1).fill(null);
      job.began = Date.now();
      if (job.moves.length < 2) {
        this.finish(job);
        return;
      }
      this.write('queue', [job, ...this.read('queue', []).slice(1)]);
    }
    const missing = job.evals.flatMap((e, ply) => (e ? [] : [ply]));
    if (missing.length) {
      const line = job.moves.map(({ uci, fen }) => ({ uci, fen }));
      const pieces = [];
      while (missing.length) pieces.push(missing.splice(0, BATCH));
      const failures = [];
      const help = async (region) => {
        const scout = this.env.SCOUT.get(this.env.SCOUT.idFromName(region), { locationHint: region });
        for (let plies; (plies = pieces.shift());) {
          const found = await scout.weigh(line, plies, job.ending);
          plies.forEach((ply, i) => { job.evals[ply] = found[i]; });
          const rest = this.read('queue', []).slice(1); // new games may have been added meanwhile
          this.write('queue', [job, ...rest]);
        }
      };
      await Promise.all(REGIONS.map((region) => help(region).catch((err) => failures.push(err))));
      if (job.evals.includes(null)) { // done so far is kept; the next try does the rest
        if (failures.length === REGIONS.length || (job.stuck = (job.stuck || 0) + 1) > 3) throw failures[0];
        this.write('queue', [job, ...this.read('queue', []).slice(1)]);
        return;
      }
      this.write('pace4', Math.min(5000, Math.round((Date.now() - job.began) / job.evals.length)));
    }
    const link = (await importToLichess(job)) || `${this.read('origin')}/g/${job.id}`;
    const stats = summarise(job);
    const puzzles = await this.puzzles(job, stats);
    let png = null;
    try {
      png = await draw(card(job, stats));
    } catch (err) {
      console.error('card failed', err);
    }
    await this.keep(job, stats, link, png, puzzles);
    if (!job.picked) {
      await this.deliver(job, stats, link, png);
      this.write('last', { ...this.read('last', {}), at: Date.now() });
    }
    this.finish(job);
  }

  // Your mistakes as puzzles: the position before, and what would have been good there.
  async puzzles(job, stats) {
    const mine = job.me === 'white' ? 0 : 1;
    const wrong = stats.ratings.map((x, i) => ({ ...x, i })).filter((x) => x.i % 2 === mine && ['Mistake', 'Miss', 'Blunder'].includes(x.name))
      .sort((a, b) => b.lost - a.lost).slice(0, PUZZLES).sort((a, b) => a.i - b.i);
    const made = [];
    const help = async (region) => {
      const scout = this.env.SCOUT.get(this.env.SCOUT.idFromName(region), { locationHint: region });
      for (let x; (x = wrong.shift());) {
        const { i, name } = x, m = job.moves[i];
        const steps = await scout.solve(job.moves.slice(0, i).map((y) => y.uci), mine ? -1 : 1);
        if (steps && !steps[0].good.includes(m.uci)) {
          made.push({ ply: i + 1, kind: name, fen: m.fen, last: i ? job.moves[i - 1].uci : '', played: m.uci, san: m.san, from: show(job.evals[i], mine), to: show(job.evals[i + 1], mine), steps });
        }
      }
    };
    // A card without puzzles is better than no card.
    await Promise.all(REGIONS.map((region) => help(region).catch((err) => console.warn('puzzle', err))));
    return made.sort((a, b) => a.ply - b.ply);
  }

  // Saved for the app, newest first.
  async keep(job, stats, link, png, puzzles) {
    const meta = {
      id: job.id, at: job.end || nowSeconds(), result: job.result, title: job.title, tc: job.tc, moves: Math.ceil(job.moves.length / 2), me: job.me,
      players: job.players, accuracy: stats.accuracy, rating: stats.level, learn: lessons(job, stats), link, url: job.url, picture: !!png,
      made: nowSeconds(), picked: !!job.picked, count: stats.count, puzzles,
      brilliant: stats.ratings.flatMap((x, i) => (x.name === 'Brilliant' ? [{ ply: i + 1, by: i % 2 ? 'black' : 'white', fen: job.moves[i].after, uci: job.moves[i].uci, san: job.moves[i].san }] : [])),
    };
    const cards = [meta, ...this.read('cards', []).filter((c) => c.id !== job.id)];
    for (const old of cards.splice(KEEP)) this.ctx.storage.kv.delete(`png:${old.id}`);
    if (png) this.write(`png:${job.id}`, new Uint8Array(await png.arrayBuffer()));
    this.write('cards', cards);
  }

  // To each place the person chose. If one fails, the next try skips the ones that worked.
  async deliver(job, stats, link, png) {
    const before = this.read('told', {});
    const told = before.id === job.id ? before : { id: job.id };
    const failures = [];
    // Several games in one go: only the first card makes a sound.
    const silent = nowSeconds() - this.read('buzzed', 0) < 120;
    await this.tidy();
    if (this.talks() && !told.telegram) {
      try {
        const extra = { caption: caption(job, stats, link), parse_mode: 'HTML', reply_markup: links({ Lichess: link, 'chess.com': job.url }) };
        if (silent) extra.disable_notification = true;
        const sent = png ? await this.call('sendPhoto', { ...extra, photo: png })
          : await this.say(`${extra.caption}\n\nAccuracy ${stats.accuracy[job.me]}%, opponent ${stats.accuracy[job.them]}%`, { ...extra, caption: undefined });
        this.write('last', { id: sent.message_id });
        told.telegram = true;
      } catch (err) {
        failures.push(err);
      }
    }
    const { discord: to } = this.config();
    if (to && !told.discord) {
      try {
        await discord(to.url, embed(job, stats, link, png, silent), png);
        told.discord = true;
        this.write('discordProblem', '');
      } catch (err) {
        if (err.gone) this.write('discordProblem', err.message); // trying again won't help
        else failures.push(err);
      }
    }
    this.write('told', told);
    if (failures.length) throw failures[0];
    if (!silent && (told.telegram || told.discord)) this.write('buzzed', nowSeconds());
  }
}

// ---------- Stockfish ----------

async function weigh(line, ply, ending, first) {
  if (ply === line.length && ending) return ending === 'draw' ? { cp: 0 } : { won: ply % 2 ? 1 : -1 };
  const played = line.slice(0, ply).map((m) => m.uci);
  const found = await search(played, NODES, null, first);
  if (line[ply]?.uci === found.best) { // how good was the next-best move? (for "Great")
    const others = new Chess(line[ply].fen).moves({ verbose: true }).map((m) => m.lan).filter((m) => m !== found.best);
    if (others.length) found.next = await search(played, NODES * 0.4, others);
  }
  return found;
}

// The right moves, step by step: [{ good: [uci, ...], reply: uci }, ...]. The first step takes every move that is
// about as good as the best, unless most moves are. It goes on after the opponent's reply for as long as only one move is right.
async function solve(played, side) {
  const steps = [];
  const line = [...played];
  const chess = new Chess();
  for (const uci of line) chess.move(uci);
  while (steps.length < 3) {
    const width = steps.length ? 2 : 6;
    const look = async (count, near) => {
      const { lines: found } = await search(line, steps.length ? NODES / 2 : NODES, null, !steps.length && count === width, count);
      const worth = found.map((l) => winPercent(asCp(l) * side));
      return [found, worth, found.filter((_, i) => worth[0] - worth[i] < near).map((l) => l.pv[0])];
    };
    let [lines, value, good] = await look(width, 4);
    const clear = good.length === 1 && (lines.length < 2 || value[0] - value[1] >= 10);
    if (steps.length && (!clear || lines.length < 2)) break;
    if (good.length === 6) { // there may be more: compare all moves
      const all = chess.moves().length;
      [lines, value, good] = await look(all, 6);
      if (good.length > all / 2) break; // nothing to find here
    }
    steps.push({ good });
    const [move, reply] = lines[0].pv;
    chess.move(move);
    if (!clear || !reply || chess.isGameOver()) break;
    chess.move(reply);
    if (chess.isGameOver()) break;
    steps.at(-1).reply = reply;
    line.push(move, reply);
  }
  if (steps.length) delete steps.at(-1).reply;
  return steps.length ? steps : null;
}

let engine = null;

async function search(moves, nodes, only, clear, width = 1) {
  if (!engine) {
    const fresh = { hear: () => {} };
    fresh.send = await createEngine(stockfish, (line) => fresh.hear(line));
    fresh.send('setoption name Hash value 32');
    engine = fresh;
  }
  const black = moves.length % 2 === 1;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { engine = null; reject(new Error('the engine stopped responding.')); }, 60000);
    let score = { cp: 0 };
    const lines = [];
    engine.hear = (line) => {
      const s = line.match(/ score (cp|mate) (-?\d+)\b(?! (?:upper|lower)bound)/);
      if (s) { // always from White's side
        const found = { [s[1]]: black ? -s[2] : +s[2] };
        const rank = Number((line.match(/ multipv (\d+)/) || [])[1] || 1);
        if (rank === 1) score = found;
        if (width > 1) lines[rank - 1] = { ...found, pv: line.split(' pv ')[1]?.split(' ') || [] };
      }
      const b = line.match(/^bestmove (\S+)/);
      if (!b) return;
      clearTimeout(timer);
      if (width > 1) engine.send('setoption name MultiPV value 1');
      resolve({ ...score, best: b[1], ...(width > 1 ? { lines: lines.filter((l) => l?.pv.length) } : {}) });
    };
    if (clear) engine.send('ucinewgame');
    if (width > 1) engine.send(`setoption name MultiPV value ${width}`);
    engine.send(`position startpos${moves.length ? ` moves ${moves.join(' ')}` : ''}`);
    engine.send(`go nodes ${nodes}${only ? ` searchmoves ${only.join(' ')}` : ''}`);
  });
}

// ---------- scoring ----------

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const asCp = (e) => clamp(e.won ? e.won * 1000 : e.mate !== undefined ? Math.sign(e.mate) * 1000 : e.cp, -1000, 1000);
const chances = (cp) => 2 / (1 + Math.exp(-0.00368208 * cp)) - 1;
const winPercent = (cp) => 50 + 50 * chances(cp);

// Accuracy is 100 less the average cost of a move. What counts is how far a move sets its player back, in
// pawns that count for less the further ahead someone is; small losses cost next to nothing. The constants
// are fitted to chess.com's accuracies of seven games (test/fixtures, 5 points off on average) and to
// what 1400 to 2000 rated players usually get there, using 192 blitz games from Lichess.
const LEAD = 7, WORST = 160, HEAVY = 1.5, SHAPE = 1.5;
function accuracy(cps, firstIsWhite) {
  const lead = cps.map((cp) => LEAD * Math.tanh(cp / 100 / LEAD));
  const sides = { white: [], black: [] };
  for (let i = 0; i + 1 < lead.length; i++) {
    const white = (i % 2 === 0) === firstIsWhite;
    const lost = Math.max(0, white ? lead[i] - lead[i + 1] : lead[i + 1] - lead[i]);
    sides[white ? 'white' : 'black'].push(WORST * (1 - Math.exp(-((lost / HEAVY) ** SHAPE))));
  }
  const score = (list) => (list.length ? Math.round(Math.max(0, 100 - list.reduce((x, y) => x + y, 0) / list.length)) : null);
  return { white: score(sides.white), black: score(sides.black) };
}

// Median accuracy of players by rating, from 35,871 games reviewed by chess.com (whatsthisposition.com/chess-accuracy).
const USUAL = { Blitz: [[300, 62.8], [1100, 73], [1500, 75], [2800, 86.1]], Rapid: [[300, 60.5], [1100, 72.4], [1500, 76.3], [2300, 82.5]] };
function usual(kind, rating) {
  const points = USUAL[kind] || USUAL.Blitz;
  const r = clamp(rating, points[0][0], points.at(-1)[0]);
  const i = Math.max(1, points.findIndex(([x]) => x >= r));
  const [[r0, a0], [r1, a1]] = [points[i - 1], points[i]];
  return a0 + ((a1 - a0) * (r - r0)) / (r1 - r0);
}

// The level this game was played at. Like chess.com's, it starts from the player's own rating and moves
// with how far the accuracy is from what is usual at that rating: 30 points per percent, and never more than 700.
// Long games score up to 5% higher (80.6 against 75 in the Lichess sample), so more is expected there.
function gameRating(acc, rating, kind, moves) {
  const expected = usual(kind, rating) + clamp((moves - 40) / 4, 0, 5);
  const extra = 700 * Math.tanh((30 * (acc - expected)) / 700);
  return clamp(Math.round((rating + extra) / 50) * 50, 100, 3200);
}

// Where the middlegame and endgame start, as ply numbers.
function phases(fens) {
  const mixed = (y, w, b) => {
    const table = {
      '0,1': 1 + y, '0,2': y < 6 ? 8 - y : 0, '0,3': y < 7 ? 10 - y : 0, '0,4': y < 7 ? 10 - y : 0,
      '1,0': 9 - y, '1,1': 5 + Math.abs(4 - y), '1,2': 11 - y, '1,3': 12 - y,
      '2,0': y > 2 ? y : 0, '2,1': 3 + y, '2,2': 7, '3,0': y > 1 ? 2 + y : 0, '3,1': 4 + y, '4,0': y > 1 ? 2 + y : 0,
    };
    return table[`${w},${b}`] || 0;
  };
  let middle = null;
  for (let ply = 0; ply < fens.length; ply++) {
    const rows = fens[ply].split(' ')[0].replace(/\d/g, (d) => '.'.repeat(+d)).split('/').reverse();
    const pieces = rows.join('').replace(/[.kp]/gi, '').length;
    if (middle === null) {
      let mix = 0;
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const square = rows[y].slice(x, x + 2) + rows[y + 1].slice(x, x + 2);
          mix += mixed(y + 1, square.replace(/[^A-Z]/g, '').length, square.replace(/[^a-z]/g, '').length);
        }
      }
      const sparse = rows[0].replace(/[^A-Z]/g, '').length < 4 || rows[7].replace(/[^a-z]/g, '').length < 4;
      if (pieces <= 10 || sparse || mix > 150) middle = ply;
    }
    if (middle !== null && pieces <= 6) return { middle: middle < ply ? middle : null, end: ply };
  }
  return { middle, end: null };
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// What the side to move can win by capturing on `square`, if both sides keep recapturing sensibly.
function gain(chess, square) {
  const takes = chess.moves({ verbose: true }).filter((m) => m.to === square && m.captured).sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
  if (!takes.length) return 0;
  chess.move(takes[0]);
  const net = VALUE[takes[0].captured] - gain(chess, square);
  chess.undo();
  return Math.max(0, net);
}
function sacrifices(fen, uci) {
  const chess = new Chess(fen);
  const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (chess.isGameOver()) return false;
  const before = new Chess(fen);
  const mine = m.color;
  const won = m.captured ? VALUE[m.captured] : 0;
  let worst = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.color === mine && !'pk'.includes(p.type)) worst = Math.max(worst, gain(chess, p.square));
  return worst - won >= 2;
}
// A player's chance of winning (0 to 1) from an evaluation. Being a pawn up means less to weaker players.
function chance(e, side, rating) {
  const pawns = clamp(e.won ? e.won * 15 : e.mate !== undefined ? Math.sign(e.mate) * 15 : e.cp / 100, -15, 15) * side;
  const perPawn = 0.2 + 0.2 * clamp((rating - 600) / 1400, 0, 1);
  return 1 / (1 + Math.exp(-perPawn * pawns));
}

// Names each move the way chess.com describes it: by the winning chances it gives away, with the limits
// from support.chess.com/en/articles/8572705. Brilliant, Great and Miss are only put in words there, so
// those rules are our own reading.
function rate(moves, evals, players) {
  let inBook = true;
  const out = [];
  moves.forEach((m, i) => {
    const side = i % 2 ? -1 : 1, rating = players[i % 2 ? 'black' : 'white'][1] || 1200;
    const of = (e) => chance(e, side, rating);
    const best = m.uci === evals[i].best;
    const before = of(evals[i]), after = best ? Math.max(before, of(evals[i + 1])) : of(evals[i + 1]);
    const lost = Math.max(0, before - after);
    const gift = i ? Math.max(0, before - of(evals[i - 1])) : 0; // what the opponent's last move gave away
    const without = best && evals[i].next ? of(evals[i].next) : before; // the chances with another good move
    inBook = inBook && bookText.includes(`\n${m.after.split(' ').slice(0, 4).join(' ').replace(/ [a-h][36]$/, ' -')}\n`);
    const recapture = i > 0 && m.captured && moves[i - 1].uci.slice(2, 4) === m.uci.slice(2, 4);
    const obvious = () => recapture || (moves[i - 1]?.san.endsWith('+') && new Chess(m.fen).moves().length <= 4);
    let name;
    if (inBook && lost < 0.1) name = 'Book';
    else if (lost < 0.02 && after >= 0.5 && without < 0.85 && sacrifices(m.fen, m.uci)) name = 'Brilliant';
    else if (best && evals[i].next && after >= 0.3 && before - without >= 0.1 && !obvious()) name = 'Great';
    else if (best) name = 'Best';
    else if (lost < 0.1) name = lost < 0.02 ? 'Excellent' : lost < 0.05 ? 'Good' : 'Inaccuracy';
    else if (gift >= 0.1 && lost >= gift / 2 && after >= 0.3) name = 'Miss';
    else name = lost < 0.2 ? 'Mistake' : 'Blunder';
    out.push({ name, lost });
  });
  return out;
}

function summarise(job) {
  const { moves, evals } = job;
  const cps = evals.map(asCp);
  const ratings = rate(moves, evals, job.players);
  const count = { white: {}, black: {} };
  const loss = { white: [], black: [] };
  ratings.forEach(({ name }, i) => {
    const side = i % 2 ? 'black' : 'white';
    count[side][name] = (count[side][name] || 0) + 1;
    loss[side].push(Math.max(0, (cps[i] - cps[i + 1]) * (i % 2 ? -1 : 1)));
  });
  const phase = {};
  const { middle, end } = phases([...moves.map((m) => m.fen), job.fen]);
  if (middle !== null) {
    const phaseOf = (ply) => (ply < middle ? 'Opening' : end !== null && ply >= end ? 'Endgame' : 'Middlegame');
    for (const name of ['Opening', 'Middlegame', 'Endgame']) {
      const plies = cps.map((_, ply) => ply).filter((ply) => phaseOf(ply) === name || phaseOf(ply + 1) === name);
      if (plies.length > 1) phase[name] = accuracy(plies.map((p) => cps[p]), plies[0] % 2 === 0);
    }
  }
  const mean = (list) => Math.round(list.reduce((a, b) => a + b, 0) / list.length);
  const total = accuracy(cps, true);
  const level = (side) => gameRating(total[side], job.players[side][1] || 1200, job.tc.split(' ')[0], moves.length / 2);
  return { ratings, count, phase, accuracy: total, level: { white: level('white'), black: level('black') }, acpl: { white: mean(loss.white), black: mean(loss.black) } };
}

// An evaluation in words, seen by White (0) or Black (1).
function show(e, side) {
  const s = side ? -1 : 1;
  if (e.won) return 'checkmate';
  if (e.mate !== undefined) return e.mate * s > 0 ? `mate in ${Math.abs(e.mate)}` : `getting mated in ${Math.abs(e.mate)}`;
  return ((e.cp * s > 0 ? '+' : '') + ((e.cp * s) / 100).toFixed(1)).replace('-', '\u2212');
}

// Up to three moves that cost the most, in the order they were played.
function lessons(job, stats) {
  const mine = job.me === 'white' ? 0 : 1;
  return stats.ratings.map((x, i) => ({ ...x, i }))
    .filter((x) => x.i % 2 === mine && ['Mistake', 'Miss', 'Blunder'].includes(x.name))
    .sort((a, b) => b.lost - a.lost).slice(0, 3).sort((a, b) => a.i - b.i)
    .map(({ i, name }) => ({
      ply: i + 1, kind: name, move: `${Math.floor(i / 2) + 1}${mine ? '...' : '.'} ${job.moves[i].san}`,
      better: new Chess(job.moves[i].fen).move(job.evals[i].best).san, from: show(job.evals[i], mine), to: show(job.evals[i + 1], mine),
    }));
}

function caption(job, stats, link) {
  const worst = lessons(job, stats).map((l) => {
    const move = link.includes('lichess.org') ? `<a href="${link}#${l.ply}">${escape(l.move)}</a>` : `<b>${escape(l.move)}</b>`;
    return `${move} (${l.kind.toLowerCase()})\nBetter: <b>${escape(l.better)}</b>\n${l.from} became ${l.to}`;
  });
  const dot = { win: '🟢', loss: '🔴', draw: '⚪' }[job.result];
  const learn = worst.length ? `<b>${worst.length === 1 ? 'The move' : `${worst.length} moves`} to learn from</b>\n<blockquote expandable>${worst.join('\n\n')}</blockquote>` : 'Clean game: no mistakes, misses or blunders.';
  return `${dot} <b>${escape(job.title)}</b> vs ${escape(job.opponent)}\n\n${learn}`;
}

// Draws the game card as SVG. The card is split like the two armies: White's half is light, Black's is dark.
// You are always on the left.
const HALF = {
  white: { bg: '#E9EDE9', ink: '#1A2225', faint: '#A3ADAA', bar: '#BFC9C5', tile: '#FFFFFF' },
  black: { bg: '#20292D', ink: '#F0F4F1', faint: '#5F6D72', bar: '#46555B', tile: '#35434A' },
};
const RESULT = { win: '#2B7A57', loss: '#A23E38', draw: '#58666D' };
const NEUTRAL = '#3D4C52', EMPTY = '#87938F';
const KINDS = [
  ['Brilliant', '#0E9A8B', '#FFFFFF'], ['Great', '#2F74CF', '#FFFFFF'], ['Best', '#2F8B4B', '#FFFFFF'], ['Excellent', '#5E9E36', '#FFFFFF'],
  ['Good', '#A4C76F', '#1F2A12'], ['Book', '#A37B4E', '#FFFFFF'], ['Inaccuracy', '#EBBE35', '#2A2208'], ['Mistake', '#E67F26', '#FFFFFF'],
  ['Miss', '#C9508C', '#FFFFFF'], ['Blunder', '#C8322F', '#FFFFFF'],
];
const MARK = { Brilliant: '!!', Great: '!', Inaccuracy: '?!', Mistake: '?', Blunder: '??' };
const W = 1080, MID = W / 2, PILL = 320, NUM = 105;
const label = (x, y, s, size, fill, { font = 'Barlow Condensed', weight = 600, anchor = 'middle' } = {}) =>
  `<text x="${x}" y="${y}" font-family="${font}" font-weight="${weight}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${escape(s)}</text>`;

function mark(kind, x, y, ink) { // centred on x, y; about 34 px
  const line = (d) => `<path d="${d}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (MARK[kind]) return label(x, y + 13, MARK[kind], 40, ink, { weight: 700 });
  if (kind === 'Best') return `<path d="M${x} ${y - 16}L${x + 14} ${y}L${x} ${y + 16}L${x - 14} ${y}Z" fill="${ink}"/>`;
  if (kind === 'Excellent') return line(`M${x - 13} ${y + 1}L${x} ${y - 11}L${x + 13} ${y + 1}M${x - 13} ${y + 13}L${x} ${y + 1}L${x + 13} ${y + 13}`);
  if (kind === 'Good') return line(`M${x - 13} ${y + 7}L${x} ${y - 5}L${x + 13} ${y + 7}`);
  if (kind === 'Book') return line(`M${x} ${y - 9}V${y + 13}M${x} ${y - 9}C${x - 6} ${y - 14} ${x - 12} ${y - 13} ${x - 16} ${y - 12}V${y + 9}C${x - 12} ${y + 8} ${x - 6} ${y + 8} ${x} ${y + 13}C${x + 6} ${y + 8} ${x + 12} ${y + 8} ${x + 16} ${y + 9}V${y - 12}C${x + 12} ${y - 13} ${x + 6} ${y - 14} ${x} ${y - 9}`);
  return `<circle cx="${x}" cy="${y}" r="12" fill="none" stroke="${ink}" stroke-width="5"/>`;
}

function card(job, stats) {
  const g = { ...job, ...stats };
  const { me, them } = g;
  const L = HALF[me], R = HALF[them];
  const at = { [me]: NUM, [them]: W - NUM };
  const out = [];
  let y = 124;
  const pill = (h, fill, s, ink, kind) => {
    const x = MID - PILL / 2;
    out.push(`<rect x="${x}" y="${y}" width="${PILL}" height="${h}" rx="10" fill="${fill}"/>`);
    if (kind) { out.push(mark(kind, x + 44, y + h / 2, ink)); out.push(label(x + 86, y + h / 2 + 13, s, 38, ink, { anchor: 'start' })); }
    else out.push(label(MID, y + h / 2 + 13, s, 38, ink));
  };
  const both = (f) => [[me, L], [them, R]].forEach(([s, half]) => f(s, half, at[s], s === me ? -1 : 1));

  // names
  both((s, half) => {
    const x = s === me ? W / 4 : (W * 3) / 4, [name, rating] = g.players[s];
    out.push(label(x, y + 74, name, Math.min(60, 460 / (name.length * 0.47)), half.ink, { weight: 700 }));
    out.push(label(x, y + 118, `${rating} playing ${s === 'white' ? 'White' : 'Black'}`, 33, half.ink, { font: 'Barlow', weight: 500 }));
  });
  y += 150;

  // accuracy
  both((s, half) => {
    const x = s === me ? 190 : W - 190;
    out.push(label(x, y + 122, `${g.accuracy[s]}%`, 148, half.ink, { weight: 700 }));
  });
  y += 48; pill(56, NEUTRAL, 'Accuracy', '#FFFFFF'); y += 118;

  // phases: bars grow outwards from the middle
  for (const name of ['Opening', 'Middlegame', 'Endgame']) {
    if (!g.phase[name]) continue;
    pill(50, NEUTRAL, name, '#FFFFFF');
    both((s, half, x, dir) => {
      const v = g.phase[name][s]; if (v === null) return;
      const len = (v / 100) * 205, edge = MID + dir * (PILL / 2 + 10);
      out.push(`<rect x="${dir < 0 ? edge - len : edge}" y="${y + 9}" width="${len}" height="32" rx="4" fill="${half.bar}"/>`);
      out.push(label(x, y + 40, `${v}%`, 46, half.ink));
    });
    y += 60;
  }
  y += 26;

  // move ratings
  for (const [kind, fill, ink] of KINDS) {
    const n = { white: g.count.white[kind] || 0, black: g.count.black[kind] || 0 };
    const none = !n.white && !n.black;
    pill(50, none ? EMPTY : fill, kind, none ? '#E4E9E6' : ink, kind);
    both((s, half) => out.push(label(s === me ? 190 : W - 190, y + 42, n[s], 50, n[s] ? half.ink : half.faint, { weight: n[s] ? 700 : 600 })));
    y += 58;
  }
  y += 26;
  pill(50, NEUTRAL, 'Avg centipawn loss', '#FFFFFF');
  both((s, half) => out.push(label(s === me ? 190 : W - 190, y + 42, g.acpl[s], 50, half.ink, { weight: 700 })));
  y += 76;
  both((s, half) => {
    const x = s === me ? 190 : W - 190;
    out.push(`<rect x="${x - 115}" y="${y}" width="230" height="96" rx="12" fill="${half.tile}"/>`);
    out.push(label(x, y + 71, g.level[s], 70, half.ink, { weight: 700 }));
  });
  y += 20;
  pill(56, NEUTRAL, 'Game rating', '#FFFFFF');
  y += 76 + 40;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" viewBox="0 0 ${W} ${y}">
<rect width="${MID}" height="${y}" fill="${L.bg}"/><rect x="${MID}" width="${MID}" height="${y}" fill="${R.bg}"/>
<rect width="${W}" height="124" fill="${RESULT[g.result]}"/>
${label(48, 84, g.title, Math.min(66, 620 / (g.title.length * 0.43)), '#FFFFFF', { anchor: 'start', weight: 700 })}${label(W - 48, 82, `${g.tc}, ${Math.ceil(g.moves.length / 2)} moves`, 38, '#FFFFFF', { anchor: 'end' })}
${out.join('\n')}</svg>`;
}

let canvasReady = null;
async function draw(svg) {
  canvasReady ||= initWasm(resvgWasm);
  await canvasReady;
  const image = new Resvg(svg, { font: { fontBuffers: [medium, semibold, bold].map((f) => new Uint8Array(f)), defaultFontFamily: 'Barlow Condensed' } });
  const drawn = image.render();
  const png = drawn.asPng();
  drawn.free();
  image.free();
  return new Blob([png], { type: 'image/png' });
}

// ---------- chess.com ----------

const nowSeconds = () => Math.floor(Date.now() / 1000);
// Games have a number in one format's address and a long code in the other's. The code is also in the PGN.
const fromCode = (text) => { const m = String(text).match(/game\/live\/([0-9a-f]{8})-([0-9a-f]{4})-/); return m ? String(parseInt(m[1] + m[2], 16)) : ''; };
const gameId = (g) => (String(g.url).match(/\/(\d+)$/) || [])[1] || fromCode(g.url);
const twin = (g) => fromCode((String(g.pgn).match(/\[Link "([^"]*)"\]/) || [])[1]);
const playedBlack = (g, user) => g.black.username.toLowerCase() === user;
const monthOf = (d) => `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

const wanted = (g) => g.rules === 'chess' && ['rapid', 'blitz'].includes(g.time_class) && g.pgn && gameId(g);

const MONTH = /^20\d\d\/(0[1-9]|1[0-2])$/;
const agent = (user) => ({ 'User-Agent': `postgame-bot/5 (github.com/MohitBareja16/postgame; username: ${user})`, Accept: '*/*' });

async function monthGames(user, month, format, all) {
  const r = await fetch(`${CHESS_API}${user}/games/${month}${format ? `/${format}` : ''}`, {
    headers: agent(user),
  });
  if (r.status === 404) return { games: [], fresh: true };
  if (!r.ok) throw new Error(`chess.com answered HTTP ${r.status}. Try again in a minute.`);
  const age = Date.now() - Date.parse(r.headers.get('last-modified')); // NaN if it isn't said
  const fresh = !['HIT', 'STALE', 'UPDATING'].includes(r.headers.get('cf-cache-status')) && !(age > 30000);
  const text = await r.text();
  return { games: all ? JSON.parse(text).games || [] : format ? pgnGames(text) : newestGames(text), fresh };
}

// The other format: PGN, newest game first. Turned into what the usual list would say.
function pgnGames(text) {
  const games = [];
  let from = 0;
  while (games.length < TAIL && from < text.length) {
    let to = text.indexOf('\n[Event ', from + 1);
    if (to < 0) to = text.length;
    const pgn = text.slice(from, to).trim();
    from = to + 1;
    const tag = (name) => (pgn.match(new RegExp(`\\[${name} "([^"]*)"\\]`)) || [])[1] || '';
    const [base, inc] = tag('TimeControl').split('+').map(Number);
    const length = base + 40 * (inc || 0);
    if (!length || tag('Variant') || tag('SetUp') || !tag('Link')) continue; // daily games and variants
    const how = (WAYS.find(([pattern]) => pattern.test(tag('Termination'))) || [])[1] || '';
    const result = { '1-0': ['win', how], '0-1': [how, 'win'] }[tag('Result')] || [how, how];
    games.push({
      url: tag('Link'), pgn, rules: 'chess', time_control: tag('TimeControl'), time_class: length < 180 ? 'bullet' : length < 600 ? 'blitz' : 'rapid',
      end_time: Math.floor(Date.parse(`${tag('EndDate').replaceAll('.', '-')}T${tag('EndTime')}Z`) / 1000) || 0,
      white: { username: tag('White'), rating: Number(tag('WhiteElo')), result: result[0] }, black: { username: tag('Black'), rating: Number(tag('BlackElo')), result: result[1] },
    });
  }
  return games.reverse();
}
const WAYS = [
  [/timeout vs/, 'timevsinsufficient'], [/insufficient/, 'insufficient'], [/checkmate/, 'checkmated'], [/resign/, 'resigned'], [/on time/, 'timeout'],
  [/abandon/, 'abandoned'], [/agree/, 'agreed'], [/repetition/, 'repetition'], [/stalemate/, 'stalemate'], [/50/, '50move'],
];

// A month can be several MB, so only the end of it is parsed.
function newestGames(text) {
  const mark = '{"url":"';
  let from = text.length;
  for (let i = 0; i < TAIL; i++) {
    const at = from > 0 ? text.lastIndexOf(mark, from - 1) : -1;
    if (at < 0) break;
    from = at;
  }
  if (from < text.length) {
    try {
      return JSON.parse('[' + text.slice(from, text.lastIndexOf(']') + 1));
    } catch { /* layout changed: read the whole file below */ }
  }
  return (JSON.parse(text).games || []).slice(-TAIL);
}

const DRAWS = {
  agreed: 'agreement', repetition: 'repetition', stalemate: 'stalemate',
  insufficient: 'insufficient material', '50move': '50-move rule', timevsinsufficient: 'timeout vs insufficient material',
};
const LOSSES = { checkmated: 'checkmate', resigned: 'resignation', timeout: 'timeout', abandoned: 'abandonment' };

function toJob(g, user) {
  const me = playedBlack(g, user) ? 'black' : 'white';
  const them = me === 'black' ? 'white' : 'black';
  const [mine, theirs] = [g[me], g[them]];
  const result = mine.result === 'win' ? 'win' : theirs.result === 'win' ? 'loss' : 'draw';
  const by = (way) => (way ? ` by ${way}` : '');
  const title = { win: `Won${by(LOSSES[theirs.result] || theirs.result)}`, draw: `Draw${by(DRAWS[mine.result])}`, loss: `Lost${by(LOSSES[mine.result] || mine.result)}` }[result];
  const [base, inc] = String(g.time_control).split('+').map(Number);
  return {
    id: gameId(g), twin: twin(g), url: g.url, pgn: g.pgn, end: g.end_time, me, them, black: me === 'black', opponent: theirs.username, result, title,
    tc: `${g.time_class === 'blitz' ? 'Blitz' : 'Rapid'} ${base / 60}+${inc || 0}`,
    players: { white: [g.white.username, g.white.rating], black: [g.black.username, g.black.rating] },
  };
}

// ---------- Lichess ----------

async function importToLichess(job) {
  try {
    const r = await fetch('https://lichess.org/api/import', {
      method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams({ pgn: job.pgn }),
    });
    if (!r.ok) { console.warn(`Lichess import: HTTP ${r.status}`); return null; }
    const { id } = await r.json();
    return id ? `https://lichess.org/${id}${job.black ? '/black' : ''}` : null;
  } catch (err) {
    console.warn('Lichess import failed', err);
    return null;
  }
}

// Backup when Lichess refuses the server: the phone imports the game itself.
function importPage(pgn, black) {
  const data = JSON.stringify({ pgn, side: black ? '/black' : '' }).replace(/</g, '\\u003c');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Open in Lichess</title>
<style>body{font:18px system-ui;background:#161512;color:#ddd;display:grid;place-items:center;min-height:90vh;text-align:center;padding:16px}
a{display:inline-block;background:#3a7a12;color:#fff;padding:16px 28px;border-radius:8px;text-decoration:none}</style>
<main id="m">Importing your game…</main>
<script>
const d=${data},m=document.getElementById('m');
const show=(href,text)=>{const a=document.createElement('a');a.href=href;a.textContent=text;m.replaceChildren(a)};
fetch('https://lichess.org/api/import',{method:'POST',headers:{Accept:'application/json'},body:new URLSearchParams({pgn:d.pgn})})
 .then(r=>{if(!r.ok)throw 0;return r.json()})
 .then(g=>show('https://lichess.org/'+g.id+d.side,'Open on Lichess'))
 .catch(()=>show('https://lichess.org/paste','Lichess is busy. Reload in a minute, or paste the game yourself'));
</script>`;
}

// ---------- Telegram ----------

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const html = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

const links = (map) => ({ inline_keyboard: [Object.entries(map).map(([text, url]) => ({ text, url }))] });

async function telegram(token, method, body) {
  const init = { method: 'POST' };
  if (body.photo) {
    init.body = new FormData();
    for (const [k, v] of Object.entries(body)) {
      if (v instanceof Blob) init.body.append(k, v, 'review.png');
      else if (v !== undefined) init.body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
  } else {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, init);
  const res = await r.json();
  if (!res.ok) throw new Error(`Telegram: ${res.description}`);
  return res.result;
}

// Private keys made from the bot token, so there is nothing extra to store.
async function derive(token, purpose) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${purpose}:${token}`));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Discord ----------

const DISCORD = /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/;

async function discord(url, body, png) {
  const form = new FormData();
  form.append('payload_json', JSON.stringify({ allowed_mentions: { parse: [] }, ...body }));
  if (png) form.append('files[0]', png, 'review.png');
  const r = await fetch(`${url}?wait=true`, { method: 'POST', body: form });
  if (r.ok) return;
  const err = new Error(r.status === 404 || r.status === 401 ? 'Discord says the webhook was deleted. Connect it again.' : `Discord answered with error ${r.status}.`);
  err.gone = r.status === 404 || r.status === 401;
  throw err;
}

function embed(job, stats, link, png, silent) {
  const safe = (t) => String(t).replace(/([\\_*~`|>#[\]()])/g, '\\$1');
  const learn = lessons(job, stats).map((l) => `**${link.includes('lichess.org') ? `[${safe(l.move)}](${link}#${l.ply})` : safe(l.move)}** (${l.kind.toLowerCase()})\nBetter: **${safe(l.better)}**, ${l.from} became ${l.to}`);
  return {
    username: 'Postgame',
    ...(silent ? { flags: 4096 } : {}),
    embeds: [{
      title: `${job.title} vs ${job.opponent}`.slice(0, 250), url: link, color: parseInt(RESULT[job.result].slice(1), 16),
      description: [...(png ? [] : [`Accuracy ${stats.accuracy[job.me]}%, opponent ${stats.accuracy[job.them]}%`]), ...(learn.length ? [`Moves to learn from\n\n${learn.join('\n\n')}`] : []), `[Open on Lichess](${link}) or [chess.com](${job.url})`].join('\n\n'),
      ...(png ? { image: { url: 'attachment://review.png' } } : {}),
    }],
  };
}
