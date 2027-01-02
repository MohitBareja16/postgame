// The bot with its real engine in Cloudflare's own runtime. chess.com, Lichess, Telegram and Discord are fakes.
import { Miniflare, Response } from 'miniflare';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
const DIR = new URL('../assets/bot/', import.meta.url).pathname;
const KEY = 'a'.repeat(32), TTL = 20, HOOK = 'https://discord.com/api/webhooks/123/abc-DEF_9';
const now = () => Math.floor(Date.now() / 1000), calm = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers });
const OPERA = '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0';
const BLUNDER = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1';
const monthNow = () => { const d = new Date(); return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
// From a chess.com review, where 5... Nxe4 is Brilliant and 9... c6 a Mistake.
const BRILLIANT = '1. e4 e5 2. Qh5 Nf6 3. Qxe5+ Be7 4. Qg5 O-O 5. Bd3 Nxe4 6. Qh5 g6 7. Qe5 Nc5 8. Nf3 d6 9. Qd5 c6 0-1';
let n = 1000, passed = 0;
const ok = (m) => { passed++; console.log('ok  ', m); };
const game = (cls, moves, end = now(), code = `${(++n * 7919).toString(16).padStart(8, '0')}-05e6-11f2-924d-f9fbe301000f`) => ({ url: `https://www.chess.com/game/live/${n}`, code, pgn: `[Event "Live Chess"]\n[Link "https://www.chess.com/game/live/${code}"]\n[White "PawnPusher"]\n[Black "Rival"]\n[Result "${moves.split(' ').pop()}"]\n\n${moves}`, time_control: cls === 'rapid' ? '600' : cls === 'bullet' ? '60' : '180+2', end_time: end, time_class: cls, rules: 'chess',
  white: { username: 'PawnPusher', rating: 1500, result: moves.endsWith('1-0') ? 'win' : 'checkmated' }, black: { username: 'Rival', rating: 1480, result: moves.endsWith('1-0') ? 'checkmated' : 'win' } });

const asPgn = (g) => { const d = new Date(g.end_time * 1000).toISOString(); return g.pgn.replace('[White ', `[WhiteElo "1500"]\n[BlackElo "1480"]\n[TimeControl "${g.time_control}"]\n[Termination "${g.white.result === 'win' ? 'PawnPusher' : 'Rival'} won by checkmate"]\n[EndDate "${d.slice(0, 10).replaceAll('-', '.')}"]\n[EndTime "${d.slice(11, 19)}"]\n[White `); };
async function world(bindings) {
  const S = { games: [], copies: {}, asked: [], sent: [], photos: [], posts: [], dead: 0, lazy: 0, tgDown: 0, dcStatus: 200, id: 0, unhooked: 0 };
  const code = fs.readFileSync(DIR + 'worker.js', 'utf8').replace('NODES = 2000000', 'NODES = 200000').replace('LOOKS = [2, 25]', 'LOOKS = [0, 3]').replace('SHORT = [2]', 'SHORT = [0]').replace('age > 30000', 'age > 5000').replace('REST = 3900', `REST = ${TTL}`).replace('Math.max(60, Math.min', 'Math.max(1, Math.min').replaceAll('+ 20000', '+ 2000').replace('Date.now() + 30000', 'Date.now() + 1000')
    .replace('monthGames(user, month, format))', 'monthGames(user, month, format, this.ctx.id.name))').replace('async function monthGames(user, month, format, all) {', 'async function monthGames(user, month, format, where, all = where === true) {').replace('headers: agent(user),', "headers: { ...agent(user), 'x-where': String(where) },");
  assert.ok(code.includes('NODES = 200000;') && code.includes("'x-where': String(where)") && code.includes('format, where, all') && code.includes('age > 5000') && code.includes('LOOKS = [0, 3]') && code.includes(`REST = ${TTL};`));
  const file = (type, path) => ({ type, path, contents: fs.readFileSync(DIR + path, type === 'ESModule' || type === 'Text' ? 'utf8' : undefined) });
  S.mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'worker.js', contents: code }, ...['engine.js', 'chess.js', 'resvg.js'].map((f) => file('ESModule', f)), ...['stockfish.wasm', 'resvg.wasm'].map((f) => file('CompiledWasm', f)), ...['medium', 'semibold', 'bold'].map((f) => file('Data', `${f}.ttf`)), file('Text', 'book.txt')],
    compatibilityDate: '2025-09-01', bindings: { CHESSCOM_USERNAME: 'PawnPusher', ...bindings }, durableObjects: { COACH: { className: 'Coach', useSQLite: true }, SCOUT: { className: 'Scout', useSQLite: true } },
    async outboundService(q) {
      const u = new URL(q.url);
      if (u.host === 'api.chess.com') { // like the real one: a copy is only made anew if it was left alone for a while; asking again keeps it alive
        if (u.pathname.endsWith('/archives')) return J({ archives: ['2026/11', monthNow()].map((m) => `https://api.chess.com/pub/player/pawnpusher/games/${m}`) });
        if (u.pathname.endsWith('2026/11')) return J({ games: S.old || [] });
        const pgn = u.pathname.endsWith('/pgn'), where = q.headers.get('x-where') + (pgn ? '/pgn' : ''), path = u.pathname.replace('/pgn', '');
        if (S.dead) return J({}, 500);
        const d = new Date(); if (!path.endsWith(`${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`)) return J({}, 404);
        S.asked.push(where);
        const c = S.copies[where], made = !c || now() - c.at >= TTL;
        const renewed = made && c && S.lazy-- > 0; // the old list, said to be still right
        if (made && !renewed) S.copies[where] = { born: Date.now(), body: pgn ? [...S.games].reverse().map(asPgn).join('\n\n') : JSON.stringify({ games: S.games }) };
        S.copies[where].at = now();
        return new Response(S.copies[where].body, { headers: { 'cf-cache-status': renewed ? 'REVALIDATED' : made ? 'EXPIRED' : 'HIT', 'last-modified': new Date(S.copies[where].born).toUTCString() } });
      }
      if (u.host === 'lichess.org') return S.lichess ? J({}, S.lichess) : J({ id: 'abcd1234' });
      if (u.host === 'discord.com') { if (S.dcStatus !== 200) return J({}, S.dcStatus); if (q.method === 'GET') return J({ name: 'chess room' }); const f = await q.formData(); S.posts.push({ ...JSON.parse(f.get('payload_json')), size: f.get('files[0]')?.size }); return J({ id: 1 }); }
      const method = u.pathname.split('/').pop(), multi = (q.headers.get('content-type') || '').startsWith('multipart'), b = multi ? Object.fromEntries(await q.formData()) : await q.json();
      if (u.pathname.includes('BAD')) return J({ ok: false, description: 'Unauthorized' }, 401);
      if (method === 'getMe') return J({ ok: true, result: { username: 'Pawn_bot' } });
      if (method === 'setWebhook') S.secret = b.secret_token;
      if (method === 'deleteWebhook') S.unhooked++;
      if (/^send(Message|Photo)$/.test(method)) { if (S.tgDown-- > 0) return J({ ok: false, description: 'down' }); (b.photo ? S.photos : S.sent).push(b); return J({ ok: true, result: { message_id: ++S.id } }); }
      return J({ ok: true, result: true });
    },
  });
  S.app = async (what, body, key = S.key) => { const r = await S.mf.dispatchFetch('https://w.test/app/' + what, { method: body ? 'POST' : 'GET', headers: { 'X-Postgame-Key': key }, body: body && JSON.stringify(body) }); return r.headers.get('content-type')?.includes('json') ? r.json() : r; };
  S.ping = (s) => S.mf.dispatchFetch(`https://w.test/ping/${S.key}${s === undefined ? '' : `?s=${s}`}`);
  S.say = (text, id = 7) => S.mf.dispatchFetch('https://w.test/telegram', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': S.secret }, body: JSON.stringify({ message: { text, message_id: ++S.id, chat: { id, type: 'private' } } }) }).then((r) => r.text());
  S.idle = async (cards, seconds = 90) => { for (let t = Date.now(); Date.now() - t < seconds * 1000; await calm(100)) { const s = await S.app('status'); if (!s.reviewing && !s.asked && s.cards.length >= cards && (cards > S.had || s.nextIn === null)) { S.had = s.cards.length; return s; } } throw new Error('never idle: ' + JSON.stringify(await S.app('status'))); };
  S.had = 0; S.key = KEY;
  return S;
}
const until = async (f, seconds = 60) => { for (let t = Date.now(); !f(); await calm(50)) if (Date.now() - t > seconds * 1000) throw new Error('timed out'); };

let S = await world({ APP_KEY: KEY }), s, before;
const asked = () => new Set(S.asked).size; // sources
assert.equal((await S.app('status', null, 'b'.repeat(32))).status, 403); assert.equal((await S.mf.dispatchFetch('https://w.test/ping/wrong')).status, 403); ok('only the right key is accepted');
s = await S.app('status'); assert.deepEqual([s.telegram, s.discord, s.phone, s.reviewing, s.looking], [null, null, false, null, false]); ok('new bot: nothing connected');
await S.ping(); await calm(1500); assert.equal(S.asked.length, 0); ok('nowhere to send cards: does no work');
await S.app('settings', { phone: true });

// Leaving without having played must come to an end. (It once checked every minute for hours.)
await S.ping(300); await calm(300); assert.equal((await S.app('status')).looking, true); s = await S.idle(0, 30); assert.equal(s.said.text, 'No new rapid or blitz game found.'); before = S.asked.length; assert.equal(asked(), 2); await calm(6000); assert.equal(S.asked.length, before); assert.equal(s.nextIn, null); ok(`left without playing: ${asked()} looks, then it sleeps`);

await calm(TTL * 1000); S.asked = []; S.games.push(game('bullet', OPERA), game('blitz', OPERA)); let t = Date.now(); await S.ping(300);
const seen = new Set(); let eta = null; for (let i = 0; i < 900; i++) { s = await S.app('status'); if (s.reviewing) { seen.add(s.reviewing.done); eta ??= s.reviewing.left; } if (s.cards.length) break; await calm(20); }
assert.ok(seen.size >= 3 && Math.max(...seen) <= 100 && eta > 0); assert.equal(asked(), 1); ok(`blitz game found at the first look, progress ${[...seen].join(', ')}%, first said ${eta} s left, took ${Math.round((Date.now() - t) / 1000)} s here; bullet ignored`);
let c = s.cards[0]; assert.equal(c.title, 'Won by checkmate'); assert.ok(c.picture && c.rating.white && c.accuracy.white > 80); let png = await S.app(`card/${c.id}.png`); assert.ok((await png.arrayBuffer()).byteLength > 50000); assert.equal((await S.app('card/5.png')).status, 404); s = await S.idle(1); assert.equal(s.nextIn, null); ok('card kept for the phone; asleep again');

// The game is not in the list yet at the first look.
await calm(TTL * 1000); S.asked = []; await S.ping(300); await calm(800); S.games.push(game('rapid', BLUNDER)); s = await S.idle(2); c = s.cards[0]; assert.equal(c.learn.length, 2); assert.match(c.learn[0].move, /^4\. Nxe5$/); assert.equal(asked(), 2); ok('game listed a moment later: found by asking another region');

// Half of the sources give the list in the other format.
await calm(TTL * 1000); for (let i = 0; i < 7; i++) { await S.ping(20); await calm(500); } S.asked = []; S.games.push(game('bullet', OPERA), game('blitz', BLUNDER)); await S.ping(300); s = await S.idle(3); assert.ok(S.asked[0].endsWith('/pgn')); c = s.cards[0]; assert.deepEqual([c.title, c.tc, c.players.white, c.learn.length], ['Lost by checkmate', 'Blitz 3+2', ['PawnPusher', 1500], 2]); assert.match(c.url, /-11f2-/);
await calm(TTL * 1000); S.asked = []; for (let i = 0; i < 8; i++) { await S.ping(20); await calm(500); } assert.ok(S.asked.some((x) => !x.endsWith('/pgn')) && S.asked.some((x) => x.endsWith('/pgn'))); assert.equal((await S.app('status')).cards.length, 3); ok('game found in the other format, and not reviewed twice');

// Every region's copy was just renewed: has to wait for one to run out, and says so.
await calm(TTL * 1000); for (let i = 0; i < 14; i++) { await S.ping(20); await calm(450); } S.games.push(game('blitz', BLUNDER)); await S.ping(300); await calm(4500); s = await S.app('status'); assert.match(s.said.text, /hasn't listed your game yet\. Checking again in \d+ min/); assert.ok(s.nextIn > 0 && s.nextIn <= TTL); s = await S.idle(4); ok('all copies old: says when it will check again, then finds the game'); await calm(1000); assert.equal((await S.app('status')).nextIn, null);

await calm(TTL * 1000); S.asked = []; await S.ping(20); await S.idle(4); assert.equal(asked(), 1); ok('opened chess.com for a moment: one look only');
await calm(TTL * 1000); S.dead = 1; S.games.push(game('blitz', BLUNDER)); await S.ping(300); await calm(1500); S.dead = 0; await S.idle(5); ok('chess.com down for a moment: the next look finds the game');
await calm(TTL * 1000); S.asked = []; S.lazy = 2; S.games.push(game('blitz', BLUNDER)); await S.ping(300); await S.idle(6); assert.equal(asked(), 3); S.lazy = 0; ok('old lists passed off as current: asks on until one is really new');

await calm(TTL * 1000); await S.app('ask', {}); await calm(1500); s = await S.app('status'); assert.match(s.said.text, /^No newer game yet/); await S.idle(6); ok('asked with nothing new: says so, then sleeps');

// A puzzle for each mistake, and only answers that are right.
c = s.cards.find((x) => x.learn.some((l) => l.move === '4. Nxe5')); assert.ok(c.puzzles.length >= 1 && c.puzzles.length <= 6); { const z = c.puzzles.find((x) => x.ply === 7); assert.equal(z.san, 'Nxe5'); assert.equal(z.last, 'c6d4'); assert.ok(z.fen.startsWith('r1bqkbnr/pppp1ppp/8/4p3/2BnP3/5N2')); assert.ok(z.steps[0].good.includes('f3d4') && !z.steps[0].good.includes('f3e5')); assert.equal(z.steps.at(-1).reply, undefined); } assert.ok(c.made > 0 && c.count.white.Blunder + (c.count.white.Mistake || 0) > 0); ok(`puzzles from mistakes: ${c.puzzles.map((z) => `${z.san} (${z.steps.map((x) => x.good.join('/')).join(', ')})`).join(', ')}`);

// Any game from the past.
{ const g = game('rapid', BRILLIANT, now() - 40 * 86400), old = { ...g, pgn: g.pgn.replace('"PawnPusher"', '"Rival"').replace('[Black "Rival"]', '[Black "PawnPusher"]'), white: { username: 'Rival', rating: 1200, result: 'resigned' }, black: { username: 'PawnPusher', rating: 1210, result: 'win' } }; S.old = [game('blitz', OPERA, now() - 41 * 86400), old, game('bullet', OPERA, now() - 39 * 86400)]; }
let past = await S.app('past?month=2026/11'); assert.deepEqual(past.months, [monthNow(), '2026/11']); assert.deepEqual(past.games.map((g) => [g.tc, g.me, g.title]), [['Rapid 10+0', 'black', 'Won by resignation'], ['Blitz 3+2', 'white', 'Won by checkmate']]); assert.equal((await S.app('past')).month, monthNow()); assert.ok((await S.app('past?month=../x')).error); ok('past games by month, without bullet');
const had = s.cards.length, at = now(); assert.ok((await S.app('review', { id: '1', month: '2026/11' })).error); s = await S.app('review', { id: past.games[0].id, month: '2026/11' }); assert.equal(s.reviewing.opponent, 'Rival'); s = await S.idle(had + 1); c = s.cards[0]; assert.ok(c.picked && c.id === past.games[0].id);
assert.deepEqual(c.brilliant.map((b) => [b.san, b.by, b.uci, b.fen.split(' ')[0]]), [['Nxe4', 'black', 'f6e4', 'rnbq1rk1/ppppbppp/8/6Q1/4n3/3B4/PPPP1PPP/RNB1K1NR']]); ok('a chosen game is reviewed, and its brilliant move kept with the position');
s = await S.app(`status?since=${at}`); assert.equal(s.cards.length, 1); await S.app('review', { id: c.id, month: '2026/11' }); await until(() => false, 1).catch(() => {}); for (;;) { s = await S.app('status'); if (!s.reviewing) break; await calm(200); } assert.equal(s.cards.length, had + 1); S.had = had + 1; ok('reviewed again on request: still one card');

// Places
assert.match((await S.app('settings', { discord: 'https://evil.example/api/webhooks/1/x' })).error, /isn't a Discord/); S.dcStatus = 404; assert.match((await S.app('settings', { discord: HOOK })).error, /no longer exists/); S.dcStatus = 200; s = await S.app('settings', { discord: HOOK }); assert.equal(s.discord.name, 'chess room'); assert.ok(!JSON.stringify(s).includes('abc-DEF')); ok('Discord connected; its link is not given back');
assert.match((await S.app('settings', { telegram: 'BAD' })).error, /doesn't recognise/); s = await S.app('settings', { telegram: 'TT' }); assert.deepEqual(s.telegram, { bot: 'Pawn_bot', started: false }); await S.say('/start'); await until(() => S.sent.length === 1); await S.say('hi', 99); await until(() => S.sent.length === 2); assert.match(S.sent[1].text, /private bot/); ok('Telegram connected, strangers turned away');
await calm(TTL * 1000); S.sent = []; S.posts = []; S.games.push(game('rapid', BLUNDER), game('blitz', OPERA)); await S.ping(900); await until(() => S.photos.length === 2 && S.posts.length === 2); s = await S.idle(9); assert.deepEqual(S.photos.map((p) => p.disable_notification), [undefined, 'true']); assert.equal(S.sent.length, 0); assert.ok(S.posts[0].size > 50000 && S.posts[1].flags === 4096); ok('two games: each goes once to the phone, Telegram and Discord, with one sound');
await calm(TTL * 1000); S.photos = []; S.posts = []; S.dcStatus = 500; S.games.push(game('blitz', BLUNDER)); await S.ping(300); await until(() => S.photos.length === 1); S.dcStatus = 200; await until(() => S.posts.length === 1); await S.idle(10); assert.equal(S.photos.length, 1); ok('Discord down for a moment: retried there only');
await calm(TTL * 1000); S.dcStatus = 404; S.lichess = 429; S.games.push(game('blitz', BLUNDER)); await S.ping(300); s = await S.idle(11); assert.match(s.discord.problem, /was deleted/); assert.match(s.cards[0].link, /w\.test\/g\/\d+$/); assert.match(await (await S.mf.dispatchFetch(s.cards[0].link)).text(), /api\/import/); ok('Discord webhook deleted and Lichess busy: the rest still works');
s = await S.app('settings', { discord: null, telegram: null, user: 'Rival' }); assert.deepEqual([s.user, s.telegram, S.unhooked], ['Rival', null, 1]); ok('disconnected, username changed'); await S.mf.dispose();

// A bot from before version 2, with its settings as secrets.
S = await world({ TELEGRAM_TOKEN: 'T' }); const hash = (x) => crypto.createHash('sha256').update(x).digest('hex'); S.key = hash('ping:T').slice(0, 32); S.secret = hash('webhook:T');
await S.say('/auto'); await until(() => S.sent.length === 1); assert.ok(S.sent[0].text.includes(`/ping/${S.key}`)); S.games.push(game('blitz', OPERA)); await S.say('button'); await until(() => S.photos.length === 1); assert.match(S.photos[0].caption, /^🟢 <b>Won by checkmate<\/b> vs Rival/); assert.match(S.sent[1].text, /Reviewing your game/); ok('older bot after an update: same address, button and cards'); await S.mf.dispose();
console.log(passed, 'passed'); process.exit(0);
