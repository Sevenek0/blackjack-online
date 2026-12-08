// Blackjack ze znajomymi — serwer gry (Node.js + WebSocket)
// Uruchom: npm install && npm start  →  http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const DEAL_MS = 6000, FIRST_DEAL_MS = 4000, TURN_MS = 30000, STEP_MS = 900;
const START_BAL = 1000, MAX_SEATS = 6;

const R = ['A','2','3','4','5','6','7','8','9','10','J','Q','K'], S = ['♠','♥','♦','♣'];
const rk = c => c.slice(0, -1);
const rv = r => r === 'A' ? 11 : (['J','Q','K'].includes(r) ? 10 : +r);
function val(cs) {
  let t = 0, a = 0;
  for (const c of cs) { const r = rk(c); t += rv(r); if (r === 'A') a++; }
  while (t > 21 && a) { t -= 10; a--; }
  return { t, soft: a > 0, bj: cs.length === 2 && t === 21 };
}
const dealerMust = d => d.length < 2 || val(d).t < 17;

// ---------- HTTP: serwuje stronę gry ----------
const page = path.join(__dirname, 'index.html');
const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.end('ok'); return; }
  fs.readFile(page, (err, buf) => {
    if (err) { res.writeHead(500); res.end('Brak index.html'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(buf);
  });
});

// ---------- Stoły ----------
const tables = new Map();
function getTable(name) {
  let T = tables.get(name);
  if (!T) {
    T = { name, clients: new Set(), ph: 'bet', d: [], hide: false, s: [], t: -1, at: 0,
          m: 'Usiądź przy stole — rozdanie ruszy samo.', shoe: [], bal: {}, tm: {}, dropAt: 0 };
    newShoe(T);
    tables.set(name, T);
  }
  clearTimeout(T.tm.drop);
  return T;
}
function newShoe(T) {
  const sh = [];
  for (let k = 0; k < 6; k++) for (const r of R) for (const s of S) sh.push(r + s);
  for (let i = sh.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [sh[i], sh[j]] = [sh[j], sh[i]]; }
  T.shoe = sh;
}
const draw = T => { if (T.shoe.length < 52) newShoe(T); return T.shoe.pop(); };
const clear = (T, k) => { clearTimeout(T.tm[k]); T.tm[k] = null; };
const balOf = (T, id) => T.bal[id] ?? START_BAL;

// kto jest przy stole (unikalnie po tokenie gracza)
function players(T) {
  const m = new Map();
  for (const ws of T.clients) if (ws.p.id) {
    const cur = m.get(ws.p.id);
    if (!cur || ws.p.sit) m.set(ws.p.id, ws.p);
  }
  return m;
}

function syncSeats(T) {
  const ps = players(T);
  if (T.ph === 'bet' || T.ph === 'done') {
    T.s = T.s.filter(s => ps.get(s.p)?.sit);
    for (const [id, p] of ps) if (p.sit && !T.s.some(s => s.p === id) && T.s.length < MAX_SEATS)
      T.s.push({ p: id, n: p.nick, b: p.bet, c: [], st: '', r: '', w: '' });
    for (const s of T.s) { const p = ps.get(s.p); s.n = p.nick; s.b = p.bet; s.$ = balOf(T, s.p); }
  } else if (T.ph === 'play') {
    const cur = T.s[T.t];
    for (const s of T.s) if (!ps.has(s.p) && s.st === 'play') s.st = 'stand';
    if (cur && cur.st !== 'play') next(T);
  }
}

function deal(T) {
  clear(T, 'deal'); clear(T, 'turn'); clear(T, 'step');
  syncSeats(T);
  if (!T.s.length) { T.ph = 'bet'; T.m = 'Usiądź przy stole — rozdanie ruszy samo.'; return pub(T); }
  for (const s of T.s) {
    if (balOf(T, s.p) < 1) T.bal[s.p] = START_BAL;
    s.$ = balOf(T, s.p); s.b = Math.min(s.b, s.$); s.c = []; s.st = 'play'; s.r = ''; s.w = '';
  }
  T.d = [];
  for (let k = 0; k < 2; k++) { for (const s of T.s) s.c.push(draw(T)); T.d.push(draw(T)); }
  for (const s of T.s) if (val(s.c).bj) s.st = 'bj';
  T.hide = true; T.ph = 'play'; T.t = -1; T.at = 0;
  const up = rv(rk(T.d[0]));
  if ((up === 11 || up === 10) && val(T.d).bj) { T.hide = false; T.m = 'Krupier ma blackjacka!'; return settle(T); }
  next(T);
}

function armTurn(T, s) {
  clear(T, 'turn');
  T.at = Date.now() + TURN_MS;
  T.tm.turn = setTimeout(() => {
    if (T.ph === 'play' && T.s[T.t] === s && s.st === 'play') { s.st = 'stand'; s.r = 'Czas minął — stop'; next(T); }
  }, TURN_MS);
}

function next(T) {
  clear(T, 'turn');
  T.t++;
  while (T.t < T.s.length && T.s[T.t].st !== 'play') T.t++;
  if (T.t < T.s.length) { const s = T.s[T.t]; T.m = 'Ruch: ' + s.n; armTurn(T, s); return pub(T); }
  T.ph = 'dealer'; T.hide = false; T.t = -1; T.at = 0;
  if (!T.s.some(s => s.st === 'stand' || s.st === 'dbl')) { T.m = 'Nikt nie czeka na krupiera.'; return settle(T); }
  T.m = 'Krupier odkrywa kartę…'; pub(T); step(T);
}

function step(T) {
  clear(T, 'step');
  T.tm.step = setTimeout(() => {
    if (T.ph !== 'dealer') return;
    if (dealerMust(T.d)) {
      T.d.push(draw(T));
      const v = val(T.d);
      T.m = v.t > 21 ? `Krupier: ${v.t} — fura!` : `Krupier dobiera… ma ${v.t}.`;
    }
    if (dealerMust(T.d)) { pub(T); step(T); } else settle(T);
  }, STEP_MS);
}

function settle(T) {
  const dv = val(T.d);
  for (const s of T.s) {
    const pv = val(s.c), b = s.b; let d = 0, t = '';
    if (pv.t > 21) { d = -b; t = 'Fura'; }
    else if (pv.bj && !dv.bj) { d = b * 1.5; t = 'Blackjack!'; }
    else if (dv.bj && !pv.bj) { d = -b; t = 'Blackjack krupiera'; }
    else if (pv.bj && dv.bj) { t = 'Remis'; }
    else if (dv.t > 21) { d = b; t = 'Krupier ma furę'; }
    else if (pv.t > dv.t) { d = b; t = `${pv.t} bije ${dv.t}`; }
    else if (pv.t < dv.t) { d = -b; t = `${dv.t} bije ${pv.t}`; }
    else t = 'Remis ' + pv.t;
    T.bal[s.p] = balOf(T, s.p) + d; s.$ = T.bal[s.p];
    s.r = t + (d > 0 ? ' +' + d : d < 0 ? ' ' + d : ' (zwrot)'); s.w = d > 0 ? 'w' : d < 0 ? 'l' : 'p';
  }
  T.ph = 'done';
  T.m = dv.t > 21 ? `Krupier ma furę (${dv.t}).` : `Krupier stoi na ${dv.t}.`;
  pub(T);
}

function act(T, id, a) {
  if (T.ph !== 'play') return;
  const s = T.s[T.t]; if (!s || s.p !== id) return;
  if (a === 'hit') {
    s.c.push(draw(T)); const v = val(s.c).t;
    if (v > 21) { s.st = 'bust'; return next(T); }
    if (v === 21) { s.st = 'stand'; return next(T); }
    armTurn(T, s); return pub(T);
  }
  if (a === 'stand') { s.st = 'stand'; return next(T); }
  if (a === 'dbl' && s.c.length === 2 && balOf(T, s.p) >= s.b * 2) {
    s.b *= 2; s.c.push(draw(T)); s.st = val(s.c).t > 21 ? 'bust' : 'dbl'; return next(T);
  }
}

// rozsyła stan; zakryta karta krupiera nigdy nie wychodzi z serwera
function pub(T) {
  if (T.ph === 'bet' || T.ph === 'done') {
    if (T.s.length && !T.tm.deal) {
      T.at = Date.now() + (T.ph === 'done' ? DEAL_MS : FIRST_DEAL_MS);
      T.tm.deal = setTimeout(() => { T.tm.deal = null; deal(T); }, T.at - Date.now());
    }
    if (!T.s.length && T.tm.deal) { clear(T, 'deal'); T.at = 0; }
  }
  const g = {
    ph: T.ph, d: T.hide ? [T.d[0], '?'] : T.d, hide: T.hide, t: T.t, m: T.m,
    in: T.at ? Math.max(0, T.at - Date.now()) : 0,
    s: T.s.map(s => ({ p: s.p.slice(0, 6), n: s.n, b: s.b, c: s.c, st: s.st, r: s.r, w: s.w, $: s.$ ?? balOf(T, s.p) })),
  };
  const ppl = [...players(T).values()].map(p => ({ n: p.nick, sit: p.sit }));
  for (const ws of T.clients) if (ws.readyState === 1)
    ws.send(JSON.stringify({ t: 'state', g, ppl, you: ws.p.id ? ws.p.id.slice(0, 6) : '' }));
}

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
wss.on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const name = (q.get('stol') || 'main').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'main';
  const T = getTable(name);
  ws.p = { id: '', nick: 'Gracz', sit: false, bet: 50 };
  ws.alive = true;
  T.clients.add(ws);
  ws.on('pong', () => { ws.alive = true; });

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      const id = String(m.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 32);
      if (id.length < 12) return;
      ws.p.id = id;
    }
    if (!ws.p.id) return;
    if (typeof m.nick === 'string') ws.p.nick = m.nick.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16) || 'Gracz';
    if (typeof m.sit === 'boolean') ws.p.sit = m.sit;
    if (m.bet != null) ws.p.bet = Math.min(1e6, Math.max(1, Math.floor(+m.bet) || 1));
    if (m.t === 'act' && ['hit', 'stand', 'dbl'].includes(m.a)) act(T, ws.p.id, m.a);
    syncSeats(T); pub(T);
  });

  ws.on('close', () => {
    T.clients.delete(ws);
    syncSeats(T); pub(T);
    if (!T.clients.size) T.tm.drop = setTimeout(() => {
      if (!T.clients.size) { for (const k in T.tm) clearTimeout(T.tm[k]); tables.delete(T.name); }
    }, 30 * 60 * 1000); // pusty stół znika po 30 min (salda też)
  });
});

// wywala martwe połączenia
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 30000);

server.listen(PORT, () => console.log(`Blackjack działa na http://localhost:${PORT}`));
