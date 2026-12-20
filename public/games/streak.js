/* Hot Streak: a press-your-luck card game (Flip 7 rules, with the target score set by the host).
   Flip cards into your row one at a time. Seven different numbers ends the round with a +15 bonus,
   but flipping a number you already have busts you for the round. Stay to bank what you have.
   Every card is face up, so there is no hidden information.

   Cards: numbers "0".."12" (one 0, one 1, two 2s ... twelve 12s), score modifiers "+2" "+4" "+6" "+8" "+10" "x2",
   and actions "FZ" Freeze, "F3" Flip Three, "SC" Second Chance (three of each). 94 cards. */
(function (root) {
  "use strict";
  const Core = typeof module !== "undefined" && module.exports ? require("./core.js") : root.GameCore;
  const { shuffle, rand } = Core;

  const STREAK = 7, BONUS = 15;
  const TARGETS = [100, 150, 200, 250];
  const MODS = ["+2", "+4", "+6", "+8", "+10", "x2"];
  const ACTIONS = ["FZ", "F3", "SC"];
  const DECK_SIZE = 79 + MODS.length + ACTIONS.length * 3; // 94
  const NAMES = { FZ: "Freeze", F3: "Flip Three", SC: "Second Chance", x2: "Times Two" };
  const isNum = c => /^\d+$/.test(c);
  const isMod = c => MODS.includes(c);
  const cardLabel = c => NAMES[c] || c;

  function buildDeck() {
    const d = ["0"];
    for (let v = 1; v <= 12; v++) for (let k = 0; k < v; k++) d.push(String(v));
    d.push(...MODS);
    for (const a of ACTIONS) d.push(a, a, a);
    return shuffle(d);
  }
  const nums = p => p.row.filter(isNum);
  /* Numbers add up, x2 doubles that total, then the + cards and the seven-number bonus are added. */
  function roundScore(p) {
    if (p.st === "bust") return 0;
    let n = nums(p).reduce((a, c) => a + +c, 0);
    if (p.row.includes("x2")) n *= 2;
    for (const c of p.row) if (c[0] === "+") n += +c.slice(1);
    return n + (p.st === "streak" ? BONUS : 0);
  }

  function Engine(code, hostId, hostName, opts) {
    opts = opts || {};
    const G = {
      game: "streak", code, phase: "wait", players: [], deck: [], disc: [], turn: 0, dealer: 0, round: 0,
      target: TARGETS.includes(+opts.target) ? +opts.target : 200, rw: null, hostSeat: 0,
      pick: null,   // { w, c, to:[seats] }: seat w must choose who card c goes to
      q: [],        // actions waiting to be resolved, in order: { w, c }
      f3: null,     // a Flip Three in progress: { to, left, held:[actions set aside until it finishes] }
      dealAt: 0,    // > 0 while the opening deal is still going round the table
      log: [], evs: [], evk: 0
    };
    let botTimer = null, botKey = null, stopped = false;
    const onChange = opts.onChange || (() => {});
    const delay = opts.botDelay || 900;

    const N = () => G.players.length;
    const idx = i => ((i % N()) + N()) % N();
    const log = t => { G.log.push(t); if (G.log.length > 6) G.log.shift(); };
    const ev = o => { o.k = ++G.evk; G.evs.push(o); if (G.evs.length > 14) G.evs.shift(); };
    const botEmote = (seat, list, chance) => {
      const p = G.players[seat];
      if (p && p.b && Math.random() < chance) ev({ ty: "emo", w: seat, e: list[Math.floor(Math.random() * list.length)] });
    };
    const blank = p => Object.assign(p, { row: [], dup: null, sc: false, fz: false, st: "in", rs: 0, bold: rand(-0.06, 0.06) });
    const { addBot, addHuman, removeSeat, dropGone } = Core.seats(G, log, blank);
    G.players.push(blank({ p: hostId, n: hostName || "Host", b: false, s: 0, tok: opts.hostTok || null }));

    function setOption(k, v) {
      if (k === "target" && TARGETS.includes(+v) && G.target !== +v) { G.target = +v; return true; }
      return false;
    }

    /* The deck is only reshuffled when it runs out, from the discard pile (cards in front of players stay put). */
    function draw() {
      if (!G.deck.length) {
        if (!G.disc.length) return null;
        G.deck = shuffle(G.disc); G.disc = []; log("The discard pile was shuffled into a new deck");
      }
      return G.deck.pop();
    }
    function clearTable() {
      for (const p of G.players) {
        G.disc.push(...p.row); if (p.dup) G.disc.push(p.dup); if (p.sc) G.disc.push("SC");
        p.row = []; p.dup = null; p.sc = false; p.fz = false; p.st = "in"; p.rs = 0;
      }
      G.q = []; G.f3 = null; G.pick = null; G.dealAt = 0;
    }
    function startGame() {
      if (N() < 2) return;
      G.players.forEach(p => { p.s = 0; });
      clearTable(); G.deck = buildDeck(); G.disc = [];
      G.round = 0; G.dealer = Math.floor(Math.random() * N()); startRound();
    }
    function startRound() {
      clearTable();
      G.round++; G.rw = null; G.phase = "deal"; G.dealAt = 1;
      log(`Round ${G.round}: ${G.players[G.dealer].n} deals`);
      ev({ ty: "deal" });
      pump();
    }
    function newGame() {
      G.phase = "wait"; clearTable(); dropGone();
      G.players.forEach(p => { p.s = 0; });
      G.rw = null; G.round = 0;
    }
    const over = () => G.phase === "round" || G.phase === "over";
    function endRound(streaker) {
      let best = -1, bestScore = 0;
      G.players.forEach((p, i) => {
        p.rs = roundScore(p); p.s += p.rs;
        if (p.rs > bestScore) { bestScore = p.rs; best = i; }
      });
      // Actions still waiting are discarded.
      for (const a of G.q) G.disc.push(a.c);
      if (G.f3) G.disc.push(...G.f3.held);
      if (G.pick) G.disc.push(G.pick.c);
      G.q = []; G.f3 = null; G.pick = null; G.dealAt = 0;
      G.rw = { w: streaker, best };
      const top = Math.max(...G.players.map(p => p.s));
      // The game ends once someone reaches the target, unless the lead is tied.
      G.phase = top >= G.target && G.players.filter(p => p.s === top).length === 1 ? "over" : "round";
      G.dealer = idx(G.dealer + 1);
      if (streaker >= 0) log(`${G.players[streaker].n} flipped seven different numbers. Hot Streak!`);
      else log("Everyone has stayed or busted. Round over");
    }

    const activeSeats = () => G.players.map((p, i) => i).filter(i => G.players[i].st === "in");
    /* Who card c from seat w may go to. Freeze and Flip Three can target anyone still in, including yourself.
       A spare Second Chance goes to someone else still in who doesn't have one. */
    function targets(w, c) {
      if (c === "SC") return activeSeats().filter(i => i !== w && !G.players[i].sc);
      return activeSeats();
    }

    /* Puts card c in front of `seat`. Actions are queued; during a Flip Three, Freeze and Flip Three are held until it ends. */
    function flipTo(seat, c) {
      const p = G.players[seat];
      ev({ ty: "flip", w: seat, c });
      if (isNum(c)) {
        if (p.row.includes(c)) {
          if (p.sc) {
            p.sc = false; G.disc.push(c, "SC");
            ev({ ty: "save", w: seat });
            log(`${p.n} flipped a second ${c}, but their Second Chance saved them`);
            botEmote(seat, [1, 4], 0.4);
          } else {
            p.dup = c; p.st = "bust";
            ev({ ty: "bust", w: seat, c });
            log(`${p.n} flipped a second ${c} and busted`);
            botEmote(seat, [1, 2], 0.6);
          }
          return;
        }
        p.row.push(c);
        if (new Set(nums(p)).size >= STREAK) { p.st = "streak"; ev({ ty: "streak", w: seat }); botEmote(seat, [3, 5], 0.7); endRound(seat); }
        return;
      }
      if (isMod(c)) { p.row.push(c); return; }
      if (c === "SC") {
        if (!p.sc) { p.sc = true; log(`${p.n} has a Second Chance`); return; }
        G.q.unshift({ w: seat, c }); return; // a spare one is given away right away
      }
      if (G.f3 && G.f3.to === seat) G.f3.held.push(c);
      else G.q.push({ w: seat, c });
    }
    function apply(w, c, to) {
      const p = G.players[w], o = G.players[to];
      const who = to === w ? "themselves" : o.n;
      if (c === "SC") {
        o.sc = true; ev({ ty: "give", w, v: to });
        log(`${p.n} gave their spare Second Chance to ${o.n}`); return;
      }
      G.disc.push(c);
      if (c === "FZ") {
        o.st = "stay"; o.fz = true; ev({ ty: "freeze", w, v: to });
        log(`${p.n} froze ${who}. ${o.n} banks ${roundScore(o)}`);
        if (to !== w) botEmote(to, [2], 0.5);
        return;
      }
      G.f3 = { to, left: 3, held: [] }; ev({ ty: "flip3", w, v: to });
      log(`${p.n} played Flip Three on ${who}`);
    }
    /* Runs the round forward until someone has to make a choice, or the current turn is over. */
    function pump() {
      for (let guard = 0; guard < 500; guard++) {
        if (over()) return;
        if (G.q.length) {
          const a = G.q[0], p = G.players[a.w];
          // Actions belonging to someone who has since busted or been frozen are discarded.
          if (p.st !== "in") { G.q.shift(); G.disc.push(a.c); continue; }
          const ts = targets(a.w, a.c);
          if (!ts.length) { G.q.shift(); G.disc.push(a.c); continue; }
          if (ts.length === 1 && a.c === "SC") { G.q.shift(); apply(a.w, a.c, ts[0]); continue; }
          G.q.shift(); G.pick = { w: a.w, c: a.c, to: ts }; G.phase = "pick"; return;
        }
        if (G.f3) {
          const t = G.players[G.f3.to];
          if (t.st !== "in" || !G.f3.left) {
            const { to, held } = G.f3; G.f3 = null;
            if (t.st === "in") G.q.push(...held.map(c => ({ w: to, c })));
            else G.disc.push(...held);
            continue;
          }
          G.f3.left--;
          const c = draw(); if (c == null) { G.f3.left = 0; continue; }
          flipTo(G.f3.to, c); continue;
        }
        if (G.dealAt) {
          if (G.dealAt > N()) { G.dealAt = 0; startTurns(); return; }
          const s = idx(G.dealer + G.dealAt); G.dealAt++;
          const p = G.players[s];
          if (p.st !== "in" || p.row.length || p.sc) continue; // frozen, bust, or already has cards from a Flip Three
          const c = draw(); if (c != null) flipTo(s, c);
          continue;
        }
        G.phase = "play"; next(); return;
      }
    }
    /* The first turn goes to the player after the dealer who is still in. */
    function startTurns() {
      G.phase = "play";
      if (!activeSeats().length) { endRound(-1); return; }
      for (let k = 1; k <= N(); k++) { const s = idx(G.dealer + k); if (G.players[s].st === "in") { G.turn = s; return; } }
    }
    function next() {
      if (G.phase !== "play") return;
      if (!activeSeats().length) { endRound(-1); return; }
      for (let k = 1; k <= N(); k++) { const s = idx(G.turn + k); if (G.players[s].st === "in") { G.turn = s; return; } }
    }
    function handle(seat, a) {
      const p = G.players[seat]; if (!p || !a || typeof a !== "object") return false;
      switch (a.t) {
        case "emo": return Core.emote(p, seat, a.e) ? "emo" : false;
        case "hit": {
          if (G.phase !== "play" || G.turn !== seat || p.st !== "in") return false;
          const c = draw();
          if (c == null) { p.st = "stay"; log(`The deck is empty, so ${p.n} stays`); next(); return true; }
          G.phase = "busy"; flipTo(seat, c); pump();
          return true;
        }
        case "stay":
          if (G.phase !== "play" || G.turn !== seat || p.st !== "in") return false;
          p.st = "stay"; ev({ ty: "stay", w: seat });
          log(`${p.n} stays and banks ${roundScore(p)}`);
          next(); return true;
        case "pick": {
          if (G.phase !== "pick" || !G.pick || G.pick.w !== seat) return false;
          const to = a.to | 0;
          if (!G.pick.to.includes(to)) return false;
          const c = G.pick.c; G.pick = null;
          G.phase = G.dealAt ? "deal" : "busy";
          apply(seat, c, to); pump();
          return true;
        }
      }
      return false;
    }

    /* ---- bots ---- */
    /* Chance that the next card busts this player. When the deck is empty, the discard pile will be reshuffled first. */
    function nextPool() { return G.deck.length ? G.deck : G.disc; }
    function bustOdds(p) {
      const pool = nextPool();
      if (!pool.length) return 0;
      const have = new Set(nums(p));
      return pool.filter(c => have.has(c)).length / pool.length;
    }
    function wantsHit(p) {
      const risk = bustOdds(p), rs = roundScore(p), have = new Set(nums(p)).size;
      if (p.sc) return risk < 0.75;
      const lead = Math.max(...G.players.map(o => o.s)), behind = lead - p.s;
      if (p.s + rs >= G.target && p.s + rs > lead) return false; // banking wins the game
      let thr = rs < 15 ? 0.4 : rs < 30 ? 0.28 : 0.2;
      if (have === STREAK - 1) thr += 0.08;
      if (behind > G.target * 0.35) thr += 0.08;
      // Last one in, already beating everyone this round: no need to risk it.
      if (activeSeats().length === 1 && G.players.every(o => o === p || o.st === "bust" || roundScore(o) < rs)) return false;
      return risk < thr + p.bold;
    }
    function botPick(w, c, ts) {
      // A spare Second Chance goes to whoever is furthest behind, the smallest threat.
      if (c === "SC") return ts.slice().sort((a, b) => G.players[a].s - G.players[b].s)[0];
      // Freeze yourself to lock in a good row; otherwise freeze someone before their row gets big.
      // Flip Three yourself only when it's safe; otherwise aim it at a big, risky row.
      const val = to => {
        const o = G.players[to], rs = roundScore(o), risk = bustOdds(o);
        if (c === "FZ") return to === w ? (rs >= 25 || risk > 0.35 ? 100 : -100) : 40 - rs + o.s * 0.1;
        return to === w ? (risk < 0.12 && rs < 20 ? 60 : -100) : rs * (0.4 + risk) + o.s * 0.05;
      };
      return ts.slice().sort((a, b) => val(b) - val(a))[0];
    }
    function botStep() {
      if (G.phase === "pick") {
        if (!G.pick) return;
        const { w, c, to } = G.pick; if (!G.players[w] || !G.players[w].b) return;
        handle(w, { t: "pick", to: botPick(w, c, to) }); return;
      }
      if (G.phase !== "play") return;
      const s = G.turn, p = G.players[s]; if (!p || !p.b) return;
      handle(s, { t: wantsHit(p) ? "hit" : "stay" });
    }
    function schedule() {
      if (stopped) { clearTimeout(botTimer); botTimer = null; botKey = null; return; }
      const actor = G.phase === "pick" ? (G.pick ? G.pick.w : -1) : G.phase === "play" ? G.turn : -1;
      const shouldBot = actor >= 0 && G.players[actor] && G.players[actor].b;
      if (shouldBot) {
        const key = `${G.round}:${G.phase}:${actor}:${G.players[actor].row.length}:${G.pick ? G.pick.c : ""}`;
        if (!botTimer || botKey !== key) {
          clearTimeout(botTimer);
          botKey = key;
          botTimer = setTimeout(() => { botTimer = null; botKey = null; botStep(); onChange(); }, delay + rand(0, 600));
        }
      } else {
        clearTimeout(botTimer); botTimer = null; botKey = null;
      }
    }

    function snap() {
      const pool = nextPool();
      return {
        gm: "streak", ph: G.phase, code: G.code, tg: G.target, rd: G.round, hs: G.hostSeat, t: G.turn,
        dk: G.deck.length, dc: G.disc.length, pool: pool.length, deal: G.dealAt ? 1 : 0,
        // The next-draw pool's makeup is public (everything else is face up), so the client can show real bust odds.
        mix: pool.reduce((m, c) => { m[c] = (m[c] || 0) + 1; return m; }, {}),
        pick: G.pick ? { w: G.pick.w, c: G.pick.c, to: G.pick.to.slice() } : null,
        f3: G.f3 ? { to: G.f3.to, left: G.f3.left } : null,
        pl: G.players.map(p => {
          const o = { n: p.n, s: p.s, r: p.row.slice(), st: p.st, rs: over() ? p.rs : roundScore(p) };
          if (p.b) o.b = 1; if (p.gone) o.x = 1; if (p.sc) o.sc = 1; if (p.fz) o.fz = 1; if (p.dup) o.dup = p.dup;
          return o;
        }),
        lg: G.log.slice(-3), ev: G.evs.slice(-12), rw: G.rw
      };
    }
    function stop() { stopped = true; clearTimeout(botTimer); botTimer = null; botKey = null; }
    return { G, handle, addBot, addHuman, removeSeat, setOption, startGame, startRound, newGame, schedule, snap, stop, log };
  }
  Engine.id = "streak";
  Engine.title = "Hot Streak";
  Engine.TARGETS = TARGETS;
  Engine.STREAK = STREAK;
  Engine.BONUS = BONUS;
  Engine.DECK_SIZE = DECK_SIZE;
  Engine.cardLabel = cardLabel;
  if (typeof module !== "undefined" && module.exports) module.exports = Engine;
  else (root.Games = root.Games || {}).streak = Engine;
})(typeof self !== "undefined" ? self : this);
