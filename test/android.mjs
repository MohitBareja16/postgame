// Uses the app on a real Android system the way a person would. Needs a running emulator, test/build-apks.sh and test/server.mjs.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
const APP = 'app.postgame.chess', KEY = 'GOODKEYGOODKEYGOODKEYGOODKEYGOODKEYGOOD0', APKS = `${process.cwd()}/build/apks`, SHOTS = `${process.cwd()}/build/shots`;
fs.mkdirSync(SHOTS, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8 }).trim();
const sh = (c) => { try { return adb('shell', c); } catch (e) { return String(e.stdout || ''); } };
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const control = async (q = '') => (await fetch(`http://127.0.0.1:8799/control?${q}`)).json();
let n = 0;
const ok = (c, what) => { if (!c) throw new Error(what); n++; console.log(`ok   ${what}`); };
const until = async (what, seconds, f) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch { v = null; } if (v) { ok(true, `${what} (${Math.round((Date.now() - t) / 1000)} s)`); return v; } if (Date.now() - t > seconds * 1000) throw new Error(`${what}: not within ${seconds} s`); await sleep(0.5); } };
const API = Number(sh('getprop ro.build.version.sdk'));
const shot = (name) => fs.writeFileSync(`${SHOTS}/${API}-${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 }));
const services = () => sh(`dumpsys activity services ${APP}`);
const serving = () => /ServiceRecord\{[^}]*WatchService/.test(services());
const home = () => sh('input keyevent 3');
const chess = () => sh('am start -W -n com.chess/.Board');

// The app's page, through the WebView's debugging port.
let socket, id = 0; const waiting = new Map();
async function attach() {
  const pid = sh(`pidof ${APP}`); adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const [target] = await (await fetch('http://127.0.0.1:9333/json')).json();
  socket?.close(); socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, e) => { socket.onopen = r; socket.onerror = e; });
  socket.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
}
const js = async (code) => { const d = await new Promise((r, e) => { waiting.set(++id, r); setTimeout(() => e(new Error('page is silent')), 8000); socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true } })); }); if (d.result.exceptionDetails) throw new Error(JSON.stringify(d.result.exceptionDetails)); return d.result.result.value; };
const text = () => js("document.querySelector('main').innerText");
const shows = (t, s = 15) => until(`shows "${t}"`, s, async () => (await text()).includes(t));
const tap = async (t) => { if (!(await js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.offsetParent&&b.innerText.includes(${JSON.stringify(t)}));b&&b.click();return !!b})()`))) throw new Error(`no button "${t}" in: ${await text()}`); };
const open = async () => { sh(`am start -W -n ${APP}/.MainActivity`); await until('app opens', 40, async () => { await attach(); return (await text()).length > 10; }); };

async function main() {
  console.log(`Android API ${API}, WebView ${sh("dumpsys webviewupdate | grep 'Current WebView'")}`);
  sh('settings put global window_animation_scale 0; settings put global hide_error_dialogs 1; input keyevent 82'); // slow emulators show "isn't responding" pop-ups for other apps
  await control('looks=15,60'); await control('played=1');
  adb('install', '-r', `${APKS}/chess.apk`); adb('install', '-r', `${APKS}/app.apk`);

  await open(); await shows('A review after every game'); shot('1-welcome');
  await tap('Set it up'); await shows('Your chess.com username');
  await js("document.getElementById('name').value='pawnpusher'"); await tap('Continue'); await shows('Create your reviewer'); shot('2-key');
  await js("phone.copy('wrong')"); await tap('Paste key'); await shows("That isn't a Cloudflare key");
  await js(`phone.copy('${KEY}')`); await tap('Paste key'); await shows('Where should cards go?', 90); shot('3-places');
  ok(JSON.parse(await js('phone.state()')).cloudKey, 'the key is kept, encrypted');
  ok(!sh(`run-as ${APP} cat shared_prefs/postgame.xml`).includes(KEY), "and cannot be read from the app's files");
  await tap('Continue'); await shows('Let it notice'); await js("phone.open('usage')"); await sleep(3); ok(/settings/i.test(sh('dumpsys window | grep mCurrentFocus')), "the button opens Android's usage access page"); shot('4-usage'); sh('input keyevent 4');
  sh(`appops set ${APP} GET_USAGE_STATS allow`); if (API >= 33) sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`); sh(`dumpsys deviceidle whitelist +${APP}`);
  await open(); await shows('Finish'); await tap('Finish'); await shows('Waiting for your next game'); ok(serving(), 'watching');
  await tap('Review my last game'); await shows('Won by checkmate', 150); await sleep(1); shot('5-home');
  await js("go('game', JSON.parse(phone.state()).status.cards[0].id)"); await until('card picture shown', 20, () => js("document.getElementById('picture').naturalWidth===1080")); await sleep(1); shot('6-game');

  let pings = (await control()).pings;
  chess(); await sleep(6); await control('played=1'); await sleep(14); ok((await control()).pings === pings, 'still in chess.com: quiet'); home();
  await until('left chess.com: bot told', 45, async () => (await control()).pings === pings + 1);
  await until('card arrives as a notification', 240, async () => { sh(`cmd jobscheduler run -f ${APP} 2`); await sleep(5); return /Won by checkmate vs quiet_bishop/.test(sh('dumpsys notification --noredact')); });
  sh('cmd statusbar expand-notifications'); await sleep(2); shot('7-notification'); sh('cmd statusbar collapse');

  chess(); await sleep(6); sh('input keyevent 223'); await until('screen switched off in chess.com: bot told', 45, async () => (await control()).pings === pings + 2); sh('input keyevent 224'); sh('input keyevent 82'); home();

  await open(); await js("go('home')"); await js("document.querySelector('.power').click()"); await sleep(2); ok(!serving(), 'switched off: nothing runs'); shot('8-off');
  chess(); await sleep(5); home(); await sleep(35); ok((await control()).pings === pings + 2, 'switched off: no signal');
  await open(); await js("document.querySelector('.power').click()"); await until('switched on again: the missed game is reported', 45, async () => (await control()).pings === pings + 3); ok(serving(), 'watching again');

  const uploads = (await control()).log.length; await js(`phone.call(9001,'create','{"update":true}','')`); await until('bot updated with the kept key', 60, async () => (await control()).log.length === uploads + 1); await sleep(8);
  ok(JSON.parse(await js('phone.state()')).status.phone, 'bot kept its address');

  sh('appops write-settings'); await sleep(2); // Android saves permissions set by command only now and then
  adb('reboot'); await sleep(15); adb('wait-for-device'); await until('phone restarted', 240, () => sh('getprop sys.boot_completed') === '1'); await until('watching after a restart without opening the app', 120, serving); sh('input keyevent 82');
  pings = (await control()).pings; await sleep(10); chess(); await sleep(8); home(); await until('and still notices', 60, async () => (await control()).pings === pings + 1);

  sh(`appops set ${APP} GET_USAGE_STATS ignore`); sh('su 0 am broadcast -a android.intent.action.MY_PACKAGE_REPLACED -n ${APP}/.BootReceiver'.replace('${APP}', APP)); await sleep(2); if (API >= 33) ok(/needs usage access again/.test(sh('dumpsys notification --noredact')), 'usage access lost: says so'); sh(`appops set ${APP} GET_USAGE_STATS allow`);

  const file = `${APKS}/Postgame.apk`, sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const release = (sum) => control('release=' + encodeURIComponent(JSON.stringify({ tag_name: 'v99.0', body: '- Something new', assets: [{ name: 'Postgame.apk', size: fs.statSync(file).size, digest: `sha256:${sum}`, browser_download_url: `http://10.0.2.2:8799/file/${file}` }] })));
  await release('0'.repeat(64)); await open(); await js("go('settings')"); await tap('App update'); await shows('Postgame 99.0');
  if ((await text()).includes('Allow updates')) { await js("phone.open('installs')"); await sleep(3); shot('9-allow'); sh('input keyevent 4'); sh(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow`); await open(); await js("go('update')"); await shows('Update now'); }
  await tap('Update now'); await shows('damaged', 60); ok(!sh(`dumpsys package ${APP}`).includes('versionName=99.0'), 'damaged download: not installed');
  await release(sha); await js("go('settings')"); await js("phone.call(9002,'check','now','')"); await sleep(3); await js("go('update')"); await shows('Something new'); shot('9-update'); await tap('Update now');
  await until('updated from inside the app', 120, async () => {
    if (sh(`dumpsys package ${APP}`).includes('versionName=99.0')) return true;
    sh('uiautomator dump /sdcard/ui.xml'); const b = sh('cat /sdcard/ui.xml').match(/text="(?:UPDATE|Update|INSTALL|Install)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (b) { shot('9-confirm'); sh(`input tap ${(+b[1] + +b[3]) / 2} ${(+b[2] + +b[4]) / 2}`); await sleep(3); }
    return false;
  });
  await until('watching again after the update', 60, serving); await open(); await shows('Latest game'); ok(JSON.parse(await js('phone.state()')).version === '99.0', 'settings and games kept'); shot('10-updated');
  const crash = adb('logcat', '-d', '-b', 'crash'); ok(!crash.includes(APP), `no crashes ${crash.slice(0, 1500)}`);
}
main().then(() => { console.log(`${n} passed on API ${API}`); process.exit(0); }, async (e) => {
  console.error(`FAILED: ${e.message}`);
  console.error(`OPS: ${sh(`appops get ${APP}; uptime`)}\nLOG: ${sh("logcat -d -b all | grep -iE 'Postgame|BOOT_COMPLETED|app.postgame' | grep -v BLOCKED | tail -60")}\nPAGE: ${await text().catch((x) => x.message)}\nSTATE: ${await js('phone.state()').catch((x) => x.message)}\nSERVICES: ${services().slice(0, 1500)}\nSERVER: ${JSON.stringify(await control())}`);
  try { shot('failed'); } catch { /* no screen */ } console.error(sh('logcat -d -t 600 | grep -iE "postgame|chromium|AndroidRuntime" | tail -60')); process.exit(1); });
