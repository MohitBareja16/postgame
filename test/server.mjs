// Fake chess.com, Telegram, Discord, Lichess and Cloudflare. What the app uploads is then run in Cloudflare's own runtime.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { Miniflare, Response as MR } from 'miniflare';
const KEY = 'GOODKEYGOODKEYGOODKEYGOODKEYGOODKEYGOOD0', OLD = '111111111:old-token-old-token-old-token-old00';
const STATE = fs.mkdtempSync(`${os.tmpdir()}/postgame-`);
const S = { sub: null, scripts: {}, log: [], mode: '', down: 2, mf: null, tg: [], dc: [], games: [], looks: '', pings: 0 };
const env = (r, s = 200) => [s, { success: s < 300, errors: [], result: r }];
const bad = (s, code, message) => [s, { success: false, errors: [{ code, message }], result: null }];
const now = () => Math.floor(Date.now() / 1000);
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const MOVES = '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0';
const game = () => ({ url: `https://www.chess.com/game/live/${5000 + S.games.length}`, pgn: `[Event "Live Chess"]\n[White "PawnPusher"]\n[Black "quiet_bishop"]\n[Result "1-0"]\n\n${MOVES}`, time_control: '180', end_time: now(), time_class: 'blitz', rules: 'chess', white: { username: 'PawnPusher', rating: 1412, result: 'win' }, black: { username: 'quiet_bishop', rating: 1430, result: 'checkmated' } });
const J = (o, status = 200, headers = {}) => new MR(JSON.stringify(o), { status, headers });

async function boot(name) {
  const { meta, files } = S.scripts[name];
  if (S.mf) await S.mf.dispose();
  const kind = { 'application/javascript+module': 'ESModule', 'application/wasm': 'CompiledWasm', 'application/octet-stream': 'Data', 'text/plain': 'Text' };
  const body = (f) => (f.type.includes('wasm') || f.type.includes('octet') ? f.data : String(f.data));
  S.mf = new Miniflare({
    modules: [...files].map((f) => (f.name === 'worker.js' ? { ...f, data: String(f.data).replace('NODES = 2000000', 'NODES = 300000') } : f)).sort((a, b) => (b.name === meta.main_module) - (a.name === meta.main_module)).map((f) => ({ type: kind[f.type], path: f.name, contents: body(f) })),
    compatibilityDate: meta.compatibility_date, bindings: Object.fromEntries(meta.bindings.filter((b) => b.text !== undefined).map((b) => [b.name, b.text])),
    durableObjectsPersist: STATE,
    durableObjects: Object.fromEntries(meta.bindings.filter((b) => b.class_name).map((b) => [b.name, { className: b.class_name, useSQLite: true }])),
    async outboundService(q) {
      const u = new URL(q.url);
      if (u.host === 'api.telegram.org') {
        const [, token, method] = u.pathname.split('/');
        S.tg.push(method);
        return J({ ok: true, result: method === 'getMe' ? { username: token.includes(OLD) ? 'Old_bot' : 'Pawn_bot' } : { message_id: S.tg.length } });
      }
      if (u.pathname.endsWith('/games/archives')) { const d = new Date(); return J({ archives: [`https://api.chess.com/pub/player/x/games/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`] }); }
      if (u.host === 'api.chess.com') { const d = new Date(); return u.pathname.endsWith(`${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`) ? J({ games: S.games }) : J({}, 404); }
      if (u.host === 'lichess.org') return J({ id: 'abcd1234' });
      if (u.host === 'discord.com') { if (q.method === 'GET') return J({ name: 'chess room' }); S.dc.push(1); return J({ id: 1 }); }
      return J({}, 404);
    },
  });
  await S.mf.ready;
}
async function cloudflare(m, p, q, body) {
  if (q.headers.authorization !== `Bearer ${KEY}`) return bad(403, 9109, 'Invalid access token');
  if (p === '/accounts') return env(S.mode === 'two' ? [{ id: 'a2', name: 'Work' }, { id: 'a1', name: 'Home' }] : S.mode === 'none' ? [] : [{ id: 'a1', name: 'Home' }]);
  if (S.mode === 'email' && m === 'PUT') return bad(403, 10034, 'You need to verify your email address to use Workers.');
  if (p.startsWith('/accounts/a2')) return env({ subdomain: 'somewhere-else' });
  const w = p.replace('/accounts/a1/workers', '');
  if (w === '/subdomain') { if (m === 'PUT') S.sub = JSON.parse(body).subdomain; return S.sub ? env({ subdomain: S.sub }) : bad(404, 10007, 'This account has no workers.dev subdomain'); }
  if (w === '/scripts') return env(Object.entries(S.scripts).map(([id, s]) => ({ id, migration_tag: s.tag ?? null })));
  const [, , name, rest] = w.split('/');
  if (rest === 'settings') return env({ bindings: S.scripts[name].meta.bindings.map(({ text, ...b }) => b) });
  if (rest === 'subdomain') return env({ enabled: true });
  const form = await new Response(body, { headers: { 'content-type': q.headers['content-type'] } }).formData();
  const meta = JSON.parse(await form.get('metadata').text());
  const old = S.scripts[name]; const mig = meta.migrations;
  if (mig ? (mig.old_tag || undefined) !== old?.tag : !old?.tag) return bad(412, 10079, 'migration tag mismatch');
  for (const b of old?.meta.bindings || []) if (meta.keep_bindings?.includes(b.type) && !meta.bindings.some((n) => n.name === b.name)) meta.bindings.push(b);
  const files = [];
  for (const [n, f] of form) if (n !== 'metadata') files.push({ name: n, type: f.type, data: Buffer.from(await f.arrayBuffer()) });
  S.scripts[name] = { tag: mig ? mig.new_tag : old.tag, meta, files };
  S.log.push(`upload ${name} ${body.length} ${mig ? JSON.stringify(mig) : 'no migration'}`);
  await boot(name);
  S.down = 2;
  return env({});
}
http.createServer(async (q, r) => {
  const chunks = [];
  for await (const c of q) chunks.push(c);
  const body = Buffer.concat(chunks), u = new URL(q.url, 'http://x');
  let s = 200, o = {};
  try {
    if (u.pathname === '/control') {
      for (const [k, v] of u.searchParams) {
        if (k === 'legacy') { // a bot as it was before version 2: only its secrets and a page that says it runs
          S.scripts[v].meta = { ...S.scripts[v].meta, bindings: [{ type: 'plain_text', name: 'CHESSCOM_USERNAME', text: 'OldUser' }, { type: 'secret_text', name: 'TELEGRAM_TOKEN', text: OLD }] };
          await S.mf.dispose();
          S.mf = new Miniflare({ modules: true, script: "export default { fetch: () => new Response('Chess bot is running.') }" });
          S.legacyKey = hash(`ping:${OLD}`).slice(0, 32);
        } else if (k === 'played') S.games.push(game());
        else if (k === 'lost') S.games.push({ ...game(), pgn: game().pgn.replace('1-0"]', '0-1"]').replace(MOVES, '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1'), white: { username: 'PawnPusher', rating: 1412, result: 'checkmated' }, black: { username: 'quiet_bishop', rating: 1430, result: 'win' } });
        else S[k] = k === 'scripts' ? JSON.parse(v) : v;
      }
      o = { log: S.log, sub: S.sub, tg: S.tg, dc: S.dc.length, pings: S.pings, legacyKey: S.legacyKey, hashes: Object.fromEntries(Object.entries(S.scripts).map(([k, v]) => [k, v.files?.map((f) => `${f.name} ${hash(f.data)}`)])) };
    } else if (u.pathname.startsWith('/chess/')) {
      if (u.pathname.slice(7) === 'pawnpusher') o = { url: 'https://www.chess.com/member/PawnPusher' }; else s = 404;
    } else if (u.pathname.startsWith('/cf')) [s, o] = await cloudflare(q.method, u.pathname.slice(3), q, body);
    else if (u.pathname === '/release') { if (S.release) o = JSON.parse(S.release); else s = 404; }
    else if (u.pathname.startsWith('/file/')) { r.writeHead(200); r.end(fs.readFileSync(u.pathname.slice(6))); return; }
    else if (u.pathname.startsWith('/w/')) {
      const [, , name, sub, ...rest] = u.pathname.split('/');
      if (S.down-- > 0 || sub !== S.sub) { r.writeHead(404); r.end('no such address yet'); return; }
      if (rest[0] === 'ping') S.pings++;
      const key = q.headers['x-postgame-key'];
      const a = await S.mf.dispatchFetch(`https://${name}.${sub}.workers.dev/${rest.join("/")}${u.search}`, { method: q.method, headers: key ? { 'X-Postgame-Key': key } : {}, body: q.method === 'POST' ? body : undefined });
      r.writeHead(a.status, { 'content-type': a.headers.get('content-type') || 'text/plain' });
      r.end(Buffer.from(await a.arrayBuffer()));
      return;
    }
  } catch (e) { s = 500; o = { crash: String(e.stack) }; console.error(e); }
  r.writeHead(s, { 'content-type': 'application/json' });
  r.end(JSON.stringify(o));
}).listen(8799, '0.0.0.0', () => console.log('up'));
