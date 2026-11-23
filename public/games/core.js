/* Shared pieces for every game engine: shuffling, bot names, seats and the host commands.
   Loaded before the engines in the browser (as self.GameCore) and required by them on the server. */
(function (root) {
  "use strict";
  const BOTN = ["Mara", "Juno", "Otis", "Pip", "Rook", "Wren", "Ines", "Taro", "Sol", "Bea", "Kit", "Lumi"];
  const MAX_SEATS = 8;
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const rand = (a, b) => a + Math.random() * (b - a);

  /* Seat management. blank(p) adds the game's own per-player fields to a new seat. */
  function seats(G, log, blank) {
    function addBot(name) {
      if (G.players.length >= MAX_SEATS) return false;
      const used = new Set(G.players.map(p => p.n));
      const n = name && !used.has(name) ? name : BOTN.find(b => !used.has(b)) || ("Bot " + (G.players.length + 1));
      G.players.push(blank({ p: null, n, b: true, s: 0 }));
      log(`${n} joined as a bot`); return true;
    }
    function addHuman(id, name) {
      if (G.players.length >= MAX_SEATS) return -1;
      G.players.push(blank({ p: id, n: name, b: false, s: 0 }));
      log(`${name} sat down`); return G.players.length - 1;
    }
    function removeSeat(i) {
      if (i < 0 || i >= G.players.length) return;
      const host = G.players[G.hostSeat];
      G.players.splice(i, 1);
      G.hostSeat = Math.max(0, G.players.indexOf(host));
    }
    /* Between games: drop seats whose person left, keeping the host where they are. */
    function dropGone() {
      const host = G.players[G.hostSeat];
      G.players = G.players.filter(p => !p.gone);
      G.hostSeat = Math.max(0, G.players.indexOf(host));
    }
    return { addBot, addHuman, removeSeat, dropGone };
  }

  /* Reactions: the emote index is shared with the client, and each player is limited to one per 900ms. */
  function emote(p, seat, e, ev) {
    e = e | 0; const now = Date.now();
    if (e < 0 || e > 5 || now - (p.emT || 0) < 900) return;
    p.emT = now; ev({ ty: "emo", w: seat, e });
  }

  /* Host commands that work the same in every game. Returns false for an unknown command. */
  function hostCmd(E, m) {
    const G = E.G;
    switch (m.c) {
      case "addbot": if (G.phase === "wait") E.addBot(); return true;
      case "kick": { const i = m.i | 0; if (G.phase === "wait" && G.players[i] && G.players[i].b) E.removeSeat(i); return true; }
      case "opt": if (G.phase === "wait") E.setOption(String(m.k || ""), m.v); return true;
      case "start": if (G.phase === "wait") E.startGame(); return true;
      case "next": if (G.phase === "round") E.startRound(); return true;
    }
    return false;
  }

  /* Rebuild a waiting table as another game, keeping everyone in their seats. */
  function switchGame(Make, E, code, onChange) {
    const old = E.G, host = old.players[old.hostSeat] || old.players[0];
    const N = Make(code, host.p, host.n, { onChange });
    N.G.players = [];
    for (const p of old.players) {
      if (p.b) N.addBot(p.n); else N.addHuman(p.p, p.n);
    }
    N.G.hostSeat = Math.max(0, old.players.indexOf(host));
    N.G.log = [`Switched to ${Make.title}`];
    E.stop();
    return N;
  }

  const Core = { BOTN, MAX_SEATS, shuffle, rand, seats, emote, hostCmd, switchGame };
  if (typeof module !== "undefined" && module.exports) module.exports = Core;
  else root.GameCore = Core;
})(typeof self !== "undefined" ? self : this);
