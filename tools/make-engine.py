# Run from the repository's root after: npm install stockfish@19.0.2
import hashlib
g=open('node_modules/stockfish/bin/stockfish-19-lite-single.js',encoding='utf-8').read()
pre='''// Runs Stockfish.js 19 inside a Worker: hides the browser/Node globals it looks for, and hands it the compiled module.
export async function createEngine(wasm, listener) {
  const document = { currentScript: {} };
  (function (document, globalThis, self, global, window, process, onmessage, require, module, define) {
'''
post='''
  })(document, {}, { location: { href: "https://worker/" } });
  const sf = { listener, locateFile: (f) => f, instantiateWasm: (imports, done) => { const i = new WebAssembly.Instance(wasm, imports); sf.memory = Object.values(i.exports).find((x) => x instanceof WebAssembly.Memory); done(i, wasm); return i.exports; } };
  await document.currentScript._exports(sf);
  while (sf._isReady && !sf._isReady()) await new Promise((r) => setTimeout(r, 5));
  return (cmd) => sf.ccall("command", null, ["string"], [cmd], { async: /^go\\b/.test(cmd) });
}
'''
out=pre+g+post
open('assets/bot/engine.js','w',encoding='utf-8').write(out)
print(len(out),hashlib.sha256(out.encode()).hexdigest(),hashlib.sha256(g.encode()).hexdigest())
