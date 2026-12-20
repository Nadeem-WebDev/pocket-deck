const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const Core = require("./public/games/core.js");
/* Every game the server can host. Each engine exposes the same table interface (see public/games/core.js). */
const GAMES = { lastcard: require("./public/games/lastcard.js"), streak: require("./public/games/streak.js") };

const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => res.send("ok"));
const server = http.createServer(app);
const io = new Server(server);

/** code -> { code, E, hostId, members: Map<socketId, { name, tok }>, closeTimer } */
const tables = new Map();
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const EMPTY_GRACE_MS = 20000;

const cleanName = s => String(s || "").replace(/[^\p{L}\p{N} ._'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16);
const cleanCode = s => String(s || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
const cleanTok = s => String(s || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || null;
function newCode() {
  let c;
  do { c = ""; for (let i = 0; i < 4; i++) c += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]; } while (tables.has(c));
  return c;
}
const seatOf = (t, sid) => t.E.G.players.findIndex(p => p.p === sid);

function lobbyList() {
  return [...tables.values()].filter(t => t.members.size > 0).map(t => {
    const G = t.E.G;
    const host = G.players[G.hostSeat] || G.players[0];
    const hostMem = t.members.get(t.hostId);
    return {
      c: t.code,
      g: G.game,
      h: (host && host.n) || (hostMem && hostMem.name) || "Someone",
      k: G.players.filter(p => !p.b).length,
      n: G.players.length,
      f: G.players.length >= Core.MAX_SEATS ? 1 : 0,
      s: G.phase === "wait" ? 0 : 1
    };
  });
}
let lobbyTimer = null;
function pushLobby() {
  clearTimeout(lobbyTimer);
  lobbyTimer = setTimeout(() => io.emit("tables", lobbyList()), 250);
}
function broadcast(t) {
  for (const sid of t.members.keys()) {
    const seat = seatOf(t, sid);
    io.to(sid).emit("state", { ...t.E.snap(seat), you: seat, host: sid === t.hostId });
  }
  t.E.schedule();
  pushLobby();
}

function seatWaitingMembers(t) {
  const G = t.E.G;
  if (G.phase !== "wait") return;
  for (const [sid, info] of t.members) {
    if (G.players.length >= Core.MAX_SEATS) break;
    if (seatOf(t, sid) < 0) t.E.addHuman(sid, info.name, info.tok);
  }
  const hs = seatOf(t, t.hostId);
  if (hs >= 0) G.hostSeat = hs;
}

function leaveTable(socket, explicit) {
  const code = socket.data.code; if (!code) return;
  socket.data.code = null;
  const t = tables.get(code); if (!t) return;
  t.members.delete(socket.id);
  const G = t.E.G, seat = seatOf(t, socket.id);
  const humans = [...t.members.keys()];

  if (!humans.length) {
    if (explicit) {
      clearTimeout(t.closeTimer);
      t.E.stop(); tables.delete(code); pushLobby(); return;
    }
    // Brief grace window on unexpected disconnect so a solo host can reconnect after a Wi-Fi blip.
    if (seat >= 0) {
      const p = G.players[seat];
      p.p = null; p.gone = true;
      if (G.phase !== "wait") p.b = true;
    }
    clearTimeout(t.closeTimer);
    t.closeTimer = setTimeout(() => {
      if (tables.get(code) === t && t.members.size === 0) {
        t.E.stop(); tables.delete(code); pushLobby();
      }
    }, EMPTY_GRACE_MS);
    pushLobby();
    return;
  }

  if (seat >= 0) {
    const p = G.players[seat];
    if (G.phase === "wait") { t.E.removeSeat(seat); t.E.log(`${p.n} left`); }
    else { p.b = true; p.gone = true; p.p = null; t.E.log(`${p.n} left. A bot is playing their hand`); }
  }
  seatWaitingMembers(t);
  if (t.hostId === socket.id) {
    // Hand hosting to the next seated person, or anyone still watching.
    const next = humans.find(id => seatOf(t, id) >= 0) || humans[0];
    t.hostId = next;
    const ns = seatOf(t, next);
    if (ns >= 0) G.hostSeat = ns;
    const nextInfo = t.members.get(next);
    t.E.log(`${(nextInfo && nextInfo.name) || "Someone"} is now hosting`);
  } else {
    const hs = seatOf(t, t.hostId); if (hs >= 0) G.hostSeat = hs;
  }
  broadcast(t);
}

function findReclaimSeat(G, name, tok) {
  if (tok) {
    const byTok = G.players.findIndex(p => p.gone && p.tok && p.tok === tok);
    if (byTok >= 0) return byTok;
  }
  return G.players.findIndex(p => p.gone && !p.tok && p.n.toLowerCase() === name.toLowerCase());
}

function seatPerson(t, sid, name, tok) {
  const G = t.E.G;
  const r = findReclaimSeat(G, name, tok);
  if (r >= 0) {
    Object.assign(G.players[r], { p: sid, n: name, b: false, gone: false, tok: tok || G.players[r].tok || null });
    t.E.log(`${name} is back at the table`);
    return r;
  }
  if (G.phase === "wait") {
    // Drop any abandoned disconnect-grace seats if a different person joins an empty waiting table.
    for (let i = G.players.length - 1; i >= 0; i--) if (G.players[i].gone) t.E.removeSeat(i);
    return t.E.addHuman(sid, name, tok);
  }
  return -1;
}

io.on("connection", socket => {
  socket.emit("tables", lobbyList());

  socket.on("create", (msg, cb) => {
    cb = typeof cb === "function" ? cb : () => {};
    const name = cleanName(msg && msg.name);
    const tok = cleanTok(msg && msg.token);
    if (!name) return cb({ err: "Add your name first" });
    leaveTable(socket, true);
    const code = newCode();
    const Make = GAMES[msg && msg.game] || GAMES.lastcard;
    const t = { code, hostId: socket.id, members: new Map([[socket.id, { name, tok }]]), closeTimer: null };
    t.E = Make(code, socket.id, name, { hostTok: tok, onChange: () => broadcast(t) });
    tables.set(code, t);
    socket.data.code = code;
    cb({ ok: true, code });
    broadcast(t);
  });

  socket.on("join", (msg, cb) => {
    cb = typeof cb === "function" ? cb : () => {};
    const name = cleanName(msg && msg.name), code = cleanCode(msg && msg.code);
    const tok = cleanTok(msg && msg.token);
    if (!name) return cb({ err: "Add your name first" });
    const t = tables.get(code);
    if (!t) return cb({ err: `No table called ${code || "that"}. Check the code and try again.` });
    const G = t.E.G;
    const canReclaim = findReclaimSeat(G, name, tok) >= 0;
    const activeSeats = G.players.filter(p => !p.gone).length;
    if (!t.members.has(socket.id) && G.phase === "wait" && !canReclaim && activeSeats >= Core.MAX_SEATS) {
      return cb({ err: `Table ${code} is full (${Core.MAX_SEATS} / ${Core.MAX_SEATS} players).` });
    }
    if (socket.data.code !== code) leaveTable(socket, true);
    clearTimeout(t.closeTimer); t.closeTimer = null;
    const wasEmpty = t.members.size === 0;
    if (!t.members.has(socket.id)) {
      t.members.set(socket.id, { name, tok });
      const seat = seatPerson(t, socket.id, name, tok);
      if (wasEmpty) {
        t.hostId = socket.id;
        if (seat >= 0) G.hostSeat = seat;
      }
      socket.data.code = code;
    }
    cb({ ok: true, code });
    broadcast(t);
  });

  socket.on("act", (a, cb) => {
    const done = ok => { if (typeof cb === "function") cb(!!ok); };
    const t = tables.get(socket.data.code); if (!t) return done(false);
    const seat = seatOf(t, socket.id); if (seat < 0) return done(false);
    const res = t.E.handle(seat, a);
    if (res === "emo") {
      const e = (a && a.e) | 0;
      for (const sid of t.members.keys()) io.to(sid).emit("emo", { w: seat, e });
      return done(true);
    }
    if (!res) return done(false);
    done(true);
    broadcast(t);
  });

  socket.on("cmd", m => {
    const t = tables.get(socket.data.code); if (!t || t.hostId !== socket.id || !m) return;
    const E = t.E, G = E.G;
    if (Core.hostCmd(E, m)) {
      if (m.c === "kick") seatWaitingMembers(t);
      broadcast(t); return;
    }
    switch (m.c) {
      case "game":
        if (G.phase === "wait" && GAMES[m.v] && m.v !== G.game) {
          t.E = Core.switchGame(GAMES[m.v], E, t.code, () => broadcast(t));
          const hs = seatOf(t, t.hostId); if (hs >= 0) t.E.G.hostSeat = hs;
          break;
        }
        return;
      case "newgame":
        if (G.phase === "over" || G.phase === "round") {
          E.newGame();
          for (const [sid, info] of t.members) if (seatOf(t, sid) < 0) E.addHuman(sid, info.name, info.tok);
          const hs = seatOf(t, t.hostId); if (hs >= 0) G.hostSeat = hs;
          break;
        }
        return;
      default: return;
    }
    broadcast(t);
  });

  socket.on("leave", () => leaveTable(socket, true));
  socket.on("disconnect", () => leaveTable(socket, false));
});

server.listen(PORT, () => console.log(`Pocket Deck is running on http://localhost:${PORT}`));
