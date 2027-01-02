(function () {
'use strict';
// A chess board that looks and handles like the one on Lichess: tap or drag, dots where a piece can go.
var FILES = 'abcdefgh';

function parse(fen) {
  var out = {}, rows = fen.split(' ')[0].split('/');
  for (var r = 0; r < 8; r++) {
    for (var i = 0, f = 0; i < rows[r].length; i++) {
      var c = rows[r][i];
      if (c >= '1' && c <= '8') { f += +c; continue; }
      out[FILES[f] + (8 - r)] = (c === c.toUpperCase() ? 'w' : 'b') + c.toUpperCase();
      f++;
    }
  }
  return out;
}
function place(square, side) {
  var x = FILES.indexOf(square[0]), y = 8 - square[1];
  return side === 'black' ? [7 - x, 7 - y] : [x, y];
}
function at(square, side) { var p = place(square, side); return 'transform:translate(' + p[0] * 100 + '%,' + p[1] * 100 + '%)'; }
function mark(square, kind, side) { return '<b class="' + kind + '" style="' + at(square, side) + '"></b>'; }
function badge(square, kind, side) {
  var p = place(square, side);
  return '<u class="badge ' + kind + '" style="left:' + (p[0] + 1) * 12.5 + '%;top:' + p[1] * 12.5 + '%;transform:translate(' + (p[0] === 7 ? -100 : -60) + '%,' + (p[1] === 0 ? 0 : -40) + '%)">' + '<span>' + { brilliant: '!!', right: '✓', wrong: '✗' }[kind] + '</span></u>';
}
// The board as HTML. o: { side, squares: [from, to], look: 'last' or 'brilliant', badge: square }
function draw(fen, o) {
  var side = o.side || 'white', men = parse(fen), out = '', i;
  out += '<div class="marks">' + (o.squares || []).map(function (s) { return s ? mark(s, o.look || 'last', side) : ''; }).join('') + '</div>';
  out += '<div class="men">' + Object.keys(men).map(function (s) { return '<i class="' + men[s] + '" data-at="' + s + '" style="' + at(s, side) + '"></i>'; }).join('') + '</div><div class="over">' + (o.badge ? badge(o.badge, o.look, side) : '') + '</div>';
  for (i = 0; i < 8; i++) {
    out += '<em class="rank" style="top:' + i * 12.5 + '%">' + (side === 'black' ? i + 1 : 8 - i) + '</em><em class="file" style="left:' + i * 12.5 + '%">' + FILES[side === 'black' ? 7 - i : i] + '</em>';
  }
  return '<div class="cg">' + out + '</div>';
}

// The same board, playable. can(square) gives the squares its piece may go to, or null if it may not move.
function Board(root, side, can, moved) {
  var self = this, cg, from = '', to = [], drag = null;
  this.on = false;

  function part(name) { return cg.querySelector('.' + name); }
  function man(square) { return cg.querySelector('.men i[data-at="' + square + '"]:not(.gone)'); }
  this.set = function (fen, squares) { root.innerHTML = draw(fen, { side: side, squares: squares }); cg = root.firstChild; from = ''; to = []; };
  this.last = function (squares, check) { self.squares = squares; self.check = check; marks(); };
  this.sign = function (square, kind) { part('over').innerHTML = square ? badge(square, kind, side) : ''; };
  function marks() {
    part('marks').innerHTML = (self.squares || []).filter(Boolean).map(function (s) { return mark(s, 'last', side); }).join('') + (self.check ? mark(self.check, 'check', side) : '') + (from ? mark(from, 'selected', side) : '')
      + to.map(function (s) { return mark(s, man(s) ? 'dest taken' : 'dest', side); }).join('');
  }
  function move(el, square) { el.dataset.at = square; el.style.transform = at(square, side).slice(10); }

  // Goes to another position. Pieces that are in both slide to their new square.
  this.go = function (fen, uci) {
    var want = parse(fen), first = uci && man(uci.slice(0, 2)), goal = uci && uci.slice(2, 4);
    if (first && man(goal)) gone(man(goal));
    if (first) move(first, goal);
    var stray = [], missing = {};
    Object.keys(want).forEach(function (s) { var el = man(s); if (!el || el.className.slice(0, 2) !== want[s]) missing[s] = want[s]; });
    cg.querySelectorAll('.men i:not(.gone)').forEach(function (el) { if (want[el.dataset.at] !== el.className.slice(0, 2)) stray.push(el); });
    stray.forEach(function (el) {
      var s = Object.keys(missing).filter(function (x) { return missing[x] === el.className.slice(0, 2); })[0];
      if (s) { delete missing[s]; move(el, s); } else gone(el);
    });
    Object.keys(missing).forEach(function (s) {
      var el = document.createElement('i');
      el.className = missing[s]; el.dataset.at = s; el.style.transform = at(s, side).slice(10);
      part('men').appendChild(el);
    });
  };
  function gone(el) { el.classList.add('gone'); setTimeout(function () { el.remove(); }, 180); }

  function square(e) {
    var box = cg.getBoundingClientRect(), x = Math.floor((e.clientX - box.left) / box.width * 8), y = Math.floor((e.clientY - box.top) / box.height * 8);
    if (x < 0 || y < 0 || x > 7 || y > 7) return '';
    return side === 'black' ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
  }
  function select(s) { from = s; to = s ? can(s) || [] : []; marks(); }
  this.clear = function () { if (drag) { drag.el.classList.remove('drag'); move(drag.el, drag.from); drag = null; } select(''); };
  function play(s) { var a = from; select(''); moved(a, s); }

  root.onpointerdown = function (e) {
    if (!self.on || e.target.closest('.promote') || drag) return;
    var s = square(e);
    if (from && to.indexOf(s) >= 0) { e.preventDefault(); return play(s); }
    if (!s || !can(s)) return select('');
    drag = { el: man(s), from: s, again: from === s, x: e.clientX, y: e.clientY, id: e.pointerId };
    select(s);
    try { root.setPointerCapture(e.pointerId); } catch (x) { /* the finger is already up */ }
  };
  root.onpointermove = function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.far && Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 8) return;
    drag.far = true;
    var box = cg.getBoundingClientRect(), size = box.width / 8;
    drag.el.classList.add('drag');
    drag.el.style.transform = 'translate(' + (e.clientX - box.left - size / 2) + 'px,' + (e.clientY - box.top - size / 2) + 'px)';
    var over = cg.querySelector('.hover'), s = square(e), dot = s && to.indexOf(s) >= 0 ? part('marks').querySelectorAll('.dest')[to.indexOf(s)] : null;
    if (over && over !== dot) over.classList.remove('hover');
    if (dot) dot.classList.add('hover');
  };
  root.onpointerup = root.onpointercancel = function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag, s = e.type === 'pointerup' ? square(e) : '';
    drag = null;
    if (d.far) {
      if (to.indexOf(s) >= 0) { move(d.el, s); requestAnimationFrame(function () { d.el.classList.remove('drag'); }); return play(s); }
      d.el.classList.remove('drag'); move(d.el, d.from); // dropped somewhere else
    } else if (d.again) select('');
  };

  // Which piece should the pawn become?
  this.promote = function (goal, color, done) {
    var p = place(goal, side), out = '';
    ['q', 'n', 'r', 'b'].forEach(function (t, i) { out += '<button data-piece="' + t + '" aria-label="' + { q: 'Queen', n: 'Knight', r: 'Rook', b: 'Bishop' }[t] + '" style="left:' + p[0] * 12.5 + '%;top:' + (p[1] === 0 ? i : 7 - i) * 12.5 + '%"><i class="' + color + t.toUpperCase() + '"></i></button>'; });
    var box = document.createElement('div');
    box.className = 'promote';
    box.innerHTML = out;
    box.onclick = function (e) { var b = e.target.closest('button'); e.stopPropagation(); box.remove(); done(b ? b.dataset.piece : ''); };
    cg.appendChild(box);
  };
}
Board.html = draw;
window.Board = Board;
})();
