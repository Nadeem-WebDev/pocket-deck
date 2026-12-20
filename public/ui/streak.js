/* Hot Streak table UI. The main page (index.html) owns networking, the setup page, sound and
   reactions, and calls into this module for everything specific to Hot Streak. */
(function (root) {
  "use strict";
  const Engine = root.Games.streak;
  const STREAK = Engine.STREAK;
  const isNum = c => /^\d+$/.test(c);
  const isMod = c => c[0] === "+" || c === "x2";
  // Number cards run from cool (0) to hot (12), tuned for crisp contrast with white text.
  const HEAT = ["#5E6B85", "#2266D6", "#1F7FD0", "#0E95BE", "#0F9E94", "#22A55B", "#639619", "#A87E04", "#C86F0A", "#D9621F",
    "#E2363E", "#D9428F", "#9B5DE5"];
  const SVG = {
    FZ: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5"/><path d="M9.5 3.8L12 6l2.5-2.2M9.5 20.2L12 18l2.5 2.2M3.3 10.5l3.2-.6-1-3.2M20.7 13.5l-3.2.6 1 3.2M3.3 13.5l3.2.6-1 3.2M20.7 10.5l-3.2-.6 1-3.2"/></svg>',
    F3: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="9" height="13" rx="1.8" fill="currentColor" fill-opacity=".35" transform="rotate(-14 7 12.5)"/><rect x="7.5" y="5" width="9" height="13" rx="1.8" fill="currentColor" fill-opacity=".6"/><rect x="12.5" y="6" width="9" height="13" rx="1.8" fill="currentColor" transform="rotate(14 17 12.5)"/></svg>',
    SC: '<svg viewBox="0 0 24 24"><path d="M12 21s-8.5-5.2-8.5-11.2A4.8 4.8 0 0 1 12 6.6a4.8 4.8 0 0 1 8.5 3.2C20.5 15.8 12 21 12 21z" fill="currentColor"/><path d="M9 12.5l2.2 2.2L15.5 10" fill="none" stroke="#0F9E94" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  const ACT = {
    FZ: { col: "#2F8FD8", name: "Freeze", tip: "A player banks their points and sits out the round" },
    F3: { col: "#E2702B", name: "Flip Three", tip: "A player must flip the next three cards" },
    SC: { col: "#0F9E94", name: "Second Chance", tip: "Cancels one bust" }
  };
  const FLAME = '<svg viewBox="0 0 24 24"><path d="M12 2c1 4 6 6.5 6 12a6 6 0 0 1-12 0c0-3 1.5-4.8 3-6 .2 2 1 3.2 2.2 3.6C10.6 8.6 11 5 12 2z" fill="#F5B82E"/><path d="M12 11c.6 2 3 3.2 3 6a3 3 0 0 1-6 0c0-1.6.8-2.6 1.6-3.2.2 1 .7 1.6 1.2 1.8-.3-1.6 0-3.2.2-4.6z" fill="#E2363E"/></svg>';
  const label = c => isNum(c) ? c : isMod(c) ? (c === "x2" ? "Times two: doubles your numbers" : `${c} points`) : `${ACT[c].name}: ${ACT[c].tip}`;

  /* style: extra inline CSS, merged into the one style attribute that carries the card color. */
  function cardHTML(c, extra, style) {
    style = style ? ";" + style : "";
    const open = (cls, col) => `<div class="card hs-card ${cls} ${extra || ""}" style="--cc:${col}${style}" aria-label="${label(c)}" title="${label(c)}"><div class="face">`;
    if (isNum(c)) {
      return `${open("", HEAT[+c])}<span class="idx tl">${c}</span><div class="big${c.length > 1 ? " ten" : ""}">${c}</div><span class="idx br">${c}</span></div></div>`;
    }
    if (isMod(c)) {
      const t = c === "x2" ? "×2" : c;
      return `${open("hs-mod" + (c === "x2" ? " hs-x2" : ""), c === "x2" ? "#B4381F" : "#C47D00")}<div class="big">${t}</div><span class="hs-nm">${c === "x2" ? "double" : "bonus"}</span></div></div>`;
    }
    return `${open("hs-sp", ACT[c].col)}<div class="big">${SVG[c]}</div><span class="hs-nm">${ACT[c].name}</span></div></div>`;
  }
  const backHTML = extra => `<div class="card back hs-back ${extra || ""}"><div class="face"><div class="big">${FLAME}</div></div></div>`;

  root.GameUI = root.GameUI || {};
  root.GameUI.streak = function (ctx) {
    const { esc, AVC, initials, SFX } = ctx;
    // fresh: seat -> index of the first card that just arrived in that row (it flips in).
    let fresh = {}, freshDup = {}, prevRows = null, prevDups = null, prevRound = null, lastPhase = null, wasMine = false;

    function reset() {
      fresh = {}; freshDup = {}; prevRows = null; prevDups = null; prevRound = null; lastPhase = null; wasMine = false;
    }

    const nums = p => p.r.filter(isNum);
    const distinct = p => new Set(nums(p)).size;
    function bustOdds(S, p) {
      const total = S.pool != null ? S.pool : S.dk;
      if (!total) return 0;
      const have = new Set(nums(p)); let n = 0;
      for (const c of have) n += (S.mix && S.mix[c]) || 0;
      return n / total;
    }
    const stateName = p => p.fz ? "Frozen" : { in: "Playing", stay: "Stayed", bust: "Bust", streak: "Hot Streak!" }[p.st];

    function onSnap(S) {
      const me = ctx.me();
      // Cards that weren't in a row last time get the flip-in animation.
      fresh = {}; freshDup = {};
      if (S.rd === prevRound && prevRows) {
        S.pl.forEach((p, i) => {
          const was = prevRows[i] || 0;
          if (p.r.length > was) fresh[i] = was;
          if (p.dup && !(prevDups && prevDups[i])) freshDup[i] = true;
        });
      } else if (S.rd !== prevRound) {
        S.pl.forEach((p, i) => {
          if (p.r.length) fresh[i] = 0;
          if (p.dup) freshDup[i] = true;
        });
      }
      prevRows = S.pl.map(p => p.r.length);
      prevDups = S.pl.map(p => !!p.dup);
      prevRound = S.rd;
      if (S.ph !== lastPhase) {
        if ((S.ph === "round" || S.ph === "over") && lastPhase && S.rw) {
          const won = S.ph === "over" ? leader(S) === me : S.rw.w === me;
          if (won) ctx.confetti(S.ph === "over" ? 200 : 140);
          SFX.play(won || (me >= 0 && S.rw.best >= 0 && S.rw.best === me) ? "win" : "lose", .5);
        }
        lastPhase = S.ph;
      }
      const mine = me >= 0 && ((S.ph === "play" && S.t === me) || (S.ph === "pick" && S.pick && S.pick.w === me));
      if (mine && !wasMine) SFX.play("turn", .3);
      wasMine = mine;
    }
    const leader = S => S.pl.reduce((b, p, i) => p.s > S.pl[b].s ? i : b, 0);

    function laneHTML(S, p, i, me) {
      const on = (S.ph === "play" && S.t === i) || (S.ph === "pick" && S.pick && S.pick.w === i);
      const f = fresh[i];
      // Numbers first in the order they came, then the score cards.
      const order = p.r.map((c, k) => ({ c, k })).sort((a, b) => (isNum(a.c) ? 0 : 1) - (isNum(b.c) ? 0 : 1) || a.k - b.k);
      const cards = order.map(({ c, k }) => cardHTML(c, f != null && k >= f ? "fresh" : "", f != null && k >= f ? `animation-delay:${(k - f) * 90}ms` : ""))
        .join("") + (p.dup ? cardHTML(p.dup, "dup" + (freshDup[i] ? " fresh" : "")) : "");
      const d = distinct(p);
      const dots = Array.from({ length: STREAK }, (_, k) => `<i class="${k < d ? "on" : ""}"></i>`).join("");
      const tag = me ? "You" : p.b ? (p.x ? "bot playing" : "bot") : "";
      return `<section class="lane st-${p.st} ${p.fz ? "frozen" : ""} ${on ? "on" : ""} ${me ? "mine" : ""}" data-seat="${i}" aria-label="${esc(p.n)}, ${stateName(p)}, ${p.rs} this round">
        <header class="lhead">
          <span class="av" style="--ac:${AVC[i % 8]}">${esc(initials(p.n))}</span>
          <span class="lname">${esc(p.n)}${tag ? `<small>${tag}</small>` : ""}</span>
          ${p.sc ? `<span class="netb" title="Second Chance: cancels one bust">${SVG.SC}</span>` : ""}
          <span class="chip">${stateName(p)}</span>
        </header>
        <div class="lrow">${cards || `<span class="lempty">No cards yet</span>`}</div>
        <footer class="lfoot">
          <span class="dots6" aria-label="${d} of ${STREAK} different numbers">${dots}</span>
          <span class="rs"><b>${p.st === "bust" ? 0 : p.rs}</b> <span class="rsl">this round</span></span>
          <span class="tot">${p.s} pts</span>
        </footer>
      </section>`;
    }

    const PICK = {
      FZ: { what: "who to freeze", title: "Freeze someone",
        body: "They bank what they have now and sit out the rest of the round. Freeze yourself to lock in your points, or freeze someone before their row gets big." },
      F3: { what: "who flips three", title: "Flip Three",
        body: "They must flip the next three cards, stopping early if they bust or reach seven numbers. You can pick yourself." },
      SC: { what: "who gets the spare Second Chance", title: "Give away your Second Chance",
        body: "You can only hold one. Give this one to another player who is still in." }
    };

    function tableHTML(S) {
      const me = ctx.me(), pend = ctx.pending ? ctx.pending() : false, nm = i => esc(S.pl[i] ? S.pl[i].n : "");
      const order = S.pl.map((p, i) => i).filter(i => i !== me);
      const lanes = order.map(i => laneHTML(S, S.pl[i], i, false)).join("");
      const myLane = me >= 0 ? laneHTML(S, S.pl[me], me, true) : "";
      fresh = {}; freshDup = {}; // animate new cards once; later re-renders (opening reactions, say) shouldn't replay it
      let line = "", sub = "";
      if (S.ph === "play") {
        if (S.t === me) { line = "Your turn"; sub = "Flip a card or stay to bank your points"; }
        else line = `${nm(S.t)} is deciding`;
      } else if (S.ph === "pick" && S.pick) {
        const what = PICK[S.pick.c].what;
        line = S.pick.w === me ? `Choose ${what}` : `${nm(S.pick.w)} is choosing ${what}`;
        if (S.deal) sub = "During the opening deal";
      }
      const myP = me >= 0 ? S.pl[me] : null;
      let mine = "", controls = "";
      if (myP) {
        mine = myLane;
        const can = S.ph === "play" && S.t === me && myP.st === "in" && !pend;
        const odds = myP.st === "in" ? bustOdds(S, myP) : 0, pct = Math.round(odds * 100);
        const heat = odds < .2 ? "cool" : odds < .4 ? "warm" : "hot";
        const meter = myP.st === "in" ? `<div class="odds ${heat}" title="Chance your next card is a number you already have">
            <span>Bust chance</span><div class="ometer"><i style="width:${Math.max(3, pct)}%"></i></div><b>${pct}%</b>${myP.sc ? `<em>Second Chance</em>` : ""}</div>` : "";
        controls = `${meter}<div class="row hs-btns">
          <button class="btn ghost big" data-act="hs-stay" ${can ? "" : "disabled"}>Stay${can ? ` <small>bank ${myP.rs}</small>` : ""}</button>
          <button class="btn big hs-hit" data-act="hs-hit" ${can ? "" : "disabled"}>Flip a card</button></div>`;
      } else controls = `<span class="me">You’re watching. You’ll get a seat when the host starts a new game.</span>`;
      const deckText = S.dk ? `${S.dk} left` : S.dc ? `reshuffles (${S.dc})` : "0 left";
      return `<div class="ts hs">
        ${ctx.tbarHTML()}
        <div class="hs-wrap">
          <div class="hs-arena" data-keep-scroll="hs">
            <div class="hs-top">
              <div class="hs-deck" aria-label="${S.dk} cards in the deck">${backHTML()}${backHTML()}${backHTML()}<span class="dk">${deckText}</span></div>
              <div class="turnline" aria-live="polite">${line}${sub ? `<small>${sub}</small>` : ""}</div>
            </div>
            <div class="lanes">${lanes}</div>
          </div>
          ${ctx.reactHTML()}
        </div>
        <div class="hs-mine">${mine}<div class="hs-controls">${controls}</div></div>
      </div>`;
    }

    function overlayHTML(S) {
      const me = ctx.me(), pend = ctx.pending ? ctx.pending() : false;
      if (S.ph === "pick" && S.pick && S.pick.w === me) {
        const c = S.pick.c, k = PICK[c];
        const list = S.pick.to.map(i => {
          const p = S.pl[i];
          const info = c === "SC" ? `<span class="tcount"><b>${p.s}</b> pts</span>`
            : `<span class="tcount"><b>${p.rs}</b> in their row · ${Math.round(bustOdds(S, p) * 100)}% bust</span>`;
          return `<button class="target" data-act="hs-pick" data-to="${i}" ${pend ? "disabled" : ""}><span class="av" style="--ac:${AVC[i % 8]}">${esc(initials(p.n))}</span>
            <span class="grow">${i === me ? "You" : esc(p.n)}</span>${info}</button>`;
        }).join("");
        return `<div class="ov"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="hp">
          <div class="hs-pickcard">${cardHTML(c)}</div>
          <h2 id="hp">${k.title}</h2><p>${k.body}</p>
          <div class="targets">${list}</div></div></div>`;
      }
      if ((S.ph === "round" || S.ph === "over") && S.rw) {
        const over = S.ph === "over", w = S.rw.w, lead = leader(S);
        const who = i => i === me ? "You" : esc(S.pl[i].n);
        const title = over ? `${who(lead)} won the game` : w >= 0 ? `${who(w)} hit a Hot Streak` : "Round over";
        const body = over ? `${lead === me ? "You finished" : "They finished"} with ${S.pl[lead].s} points.`
          : w >= 0 ? `${STREAK} different numbers ends the round with a +${Engine.BONUS} bonus. Everyone still in banks what they have.`
          : S.rw.best >= 0 ? `Best this round: ${who(S.rw.best)} with ${S.pl[S.rw.best].rs}. Playing to ${S.tg}.`
          : `Everyone busted this round. Playing to ${S.tg}.`;
        const rows = S.pl.map((p, i) => ({ p, i })).sort((a, b) => b.p.s - a.p.s).map(({ p, i }) => `<li>
          <div class="av" style="--ac:${AVC[i % 8]}">${esc(initials(p.n))}</div>
          <div class="grow">${esc(p.n)}${i === me ? " (you)" : ""}<div class="bar"><i style="width:${Math.min(100, p.s / S.tg * 100)}%"></i></div></div>
          <span class="rsd ${p.st}">${p.st === "bust" ? "bust" : "+" + p.rs}</span><span class="score">${p.s}</span></li>`).join("");
        const hostName = esc((S.pl[S.hs] || S.pl[0] || { n: "the host" }).n);
        return `<div class="ov"><div class="modal" role="dialog" aria-modal="true"><h2>${title}</h2><p>${body}</p>
          <ul class="plist">${rows}</ul>
          <div class="row macts">${ctx.isHost() ? (over ? `<button class="btn big" data-act="newgame">Set up a new game</button>` : `<button class="btn big" data-act="next">Deal round ${S.rd + 1}</button>`)
            : `<span class="me">Waiting for ${hostName} to ${over ? "start a new game" : "deal"}.</span>`}
          <button class="btn ghost" data-act="leave">Leave table</button></div></div></div>`;
      }
      return "";
    }

    function events(S, evs) {
      let t = 0; const shake = {};
      for (const e of evs) {
        switch (e.ty) {
          case "deal": SFX.play("deal", t); break;
          case "flip": SFX.play("card", t); break;
          case "bust": SFX.play("ouch", t + .1); shake[e.w] = 1; break;
          case "save": SFX.play("save", t + .1); break;
          case "streak": SFX.play("uno", t + .1); break;
          case "freeze": SFX.play("freeze", t); break;
          case "flip3": SFX.play("stack", t, 6); break;
          case "give": SFX.play("swap", t); break;
          case "stay": SFX.play("pop", t); break;
          default: continue;
        }
        t += .12;
      }
      if (ctx.RM) return;
      // Shake the lanes that busted; the class goes on the element directly, so a later render doesn’t replay it.
      for (const w in shake) { const el = document.querySelector(`.lane[data-seat="${w}"]`); if (el) { el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); } }
    }

    function click(act, b) {
      switch (act) {
        case "hs-hit": ctx.send({ t: "hit" }); return true;
        case "hs-stay": ctx.send({ t: "stay" }); return true;
        case "hs-pick": ctx.send({ t: "pick", to: +b.dataset.to }); return true;
      }
      return false;
    }

    function settingsHTML(S, isHost) {
      const seg = `<div class="seg" role="radiogroup" aria-label="Points to win">${Engine.TARGETS.map(v => `<button role="radio" aria-checked="${S.tg === v}" class="${S.tg === v ? "on" : ""}" ${isHost ? `data-act="target" data-v="${v}"` : "disabled"}>${v}</button>`).join("")}</div>`;
      const items = [
        ["+4", "+2 to +10", "Add points to your row"],
        ["x2", "Times two", "Doubles your number total"],
        ["FZ", ACT.FZ.name, ACT.FZ.tip],
        ["F3", ACT.F3.name, ACT.F3.tip],
        ["SC", ACT.SC.name, ACT.SC.tip]
      ];
      const legend = items.map(([c, n, tip]) => `<li>${cardHTML(c, "tiny")}<span><b>${n}</b>${tip}</span></li>`).join("");
      return `<div class="setrow"><span class="lbl">Play to</span>${seg}</div>
        <div class="lbl">Special cards</div>
        <ul class="legend">${legend}</ul>`;
    }

    return { reset, onSnap, tableHTML, overlayHTML, events, click, settingsHTML };
  };
  root.GameUI.streakCard = cardHTML;
})(typeof self !== "undefined" ? self : this);
