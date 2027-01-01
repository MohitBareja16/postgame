// The scoring formulas, against a game that chess.com scored and against what players usually get.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const code = read('../assets/bot/worker.js');
const { accuracy, usual, gameRating } = new Function(`${code.slice(code.indexOf('const clamp ='), code.indexOf('// Where the middlegame and endgame start'))}; return { accuracy, usual, gameRating };`)();
const game = JSON.parse(read('fixtures/scored-game.json'));
const got = accuracy(game.cps, true);
assert.ok(Math.abs(got.white - game.chesscom[0]) <= 2 && Math.abs(got.black - game.chesscom[1]) <= 2); console.log(`ok   ${got.white} and ${got.black}, chess.com says ${game.chesscom.join(' and ')}`);
assert.deepEqual(accuracy([20, 20, 20], true), { white: 100, black: 100 }); assert.deepEqual(accuracy([20], true), { white: null, black: null }); console.log('ok   nothing lost is 100');
for (const kind of ['Blitz', 'Rapid']) for (const r of [100, 300, 900, 1500, 2300, 3200]) { const u = usual(kind, r); assert.ok(u > 55 && u < 90); assert.equal(gameRating(u, r, kind, 30), Math.round(r / 50) * 50); assert.ok(gameRating(u + 10, r, kind, 30) > r - 51 && gameRating(u - 10, r, kind, 30) < r + 51); } console.log('ok   a usual game gives your own rating');
assert.ok(gameRating(100, 1500, 'Blitz', 30) <= 2200 && gameRating(20, 1500, 'Blitz', 30) >= 800); assert.ok(gameRating(85, 1500, 'Blitz', 70) < gameRating(85, 1500, 'Blitz', 30)); console.log('ok   one game moves it by 700 at most');
