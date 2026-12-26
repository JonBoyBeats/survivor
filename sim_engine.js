/* sim_engine.js - THE SIMULATOR'S OWN PRICING, RE-RUN IN THE PAGE (D388).
 * A port of grade() in tools/entry_sim.py on the seasons that run wrote
 * beside its file (_entry_sim_worlds.json.gz): the same beam on survival
 * (teams under the floor off the menu, a doubles week never both sides of
 * one game), the same Splash payout (the last ones standing split the pot,
 * and where the whole field is gone those alive into its last week split
 * it), chosen on the even seasons and priced on the odd ones. One entry is
 * priced against the field the run rolled, which does not move with it, so
 * re-solving its completion after any locked weeks needs nothing else.
 * Works in the browser (window.SimEngine) and under node (the publish check). */
(function (root) {
  'use strict';
  function b64bytes(s) {
    if (typeof atob === 'function') {
      const bin = atob(s), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return u;
    }
    return new Uint8Array(Buffer.from(s, 'base64'));
  }
  // the worlds file, decoded once and split into its two halves of seasons,
  // the even ones the paths are chosen on and the odd ones they are priced on:
  // a Uint32 bitset per team per week per half, and per half the payout a
  // season gives an entry that dies going into each week (or survives)
  function load(doc) {
    const n = doc.n, L = doc.weeks.length, nh = [Math.ceil(n / 2), n >> 1];
    const nw = nh.map(x => Math.ceil(x / 32));
    const split = b => {
      const out = [new Uint32Array(nw[0]), new Uint32Array(nw[1])];
      for (let s = 0; s < n; s++) if (b[s >> 3] >> (s & 7) & 1) { const h = s & 1, j = s >> 1; out[h][j >> 5] |= 1 << (j & 31); }
      return out;
    };
    const wins = doc.weeks.map(w => { const o = {}; for (const t in doc.wins[w]) o[t] = split(b64bytes(doc.wins[w][t])); return o; });
    const F = doc.field.map(x => { const b = b64bytes(x); return new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(); });
    const pot = doc.pot;
    const pay = [0, 1].map(h => Array.from({ length: L + 1 }, () => new Float64Array(nh[h])));
    const left = [0, 1].map(h => new Float64Array(nh[h]));
    for (let s = 0; s < n; s++) {
      let lastF = -1;
      for (let k = L; k >= 0; k--) if (F[k][s] > 0) { lastF = k; break; }
      const h = s & 1, j = s >> 1;
      for (let k = 0; k <= L; k++) pay[h][k][j] = k >= lastF ? pot / (F[k][s] + 1) : 0;
      left[h][j] = F[L][s];
    }
    const full = [0, 1].map(h => { const u = new Uint32Array(nw[h]).fill(0xffffffff); if (nh[h] % 32) u[nw[h] - 1] = (2 ** (nh[h] % 32)) - 1; return u; });
    const plays = doc.weeks.map(w => new Set(doc.plays[w]));
    return { doc, n, nh, nw, L, wins, pay, left, full, plays, weeks: doc.weeks, T: doc.teams };
  }

  // the beam under the locks: `fixed[k]` the teams week k must hold (one
  // for a single week, one or two for a doubles week), and a locked team
  // comes off every other week; with nothing locked it is the run's beam
  function beam(W, used, fixed) {
    const d = W.doc, req = k => (fixed && fixed[k]) || [];
    const reserved = new Set();
    (fixed || []).forEach(r => (r || []).forEach(t => reserved.add(t)));
    let paths = [[[], 1]];
    for (let k = 0; k < W.L; k++) {
      const w = W.weeks[k], p = d.p[w] || {}, r = req(k);
      const opts = W.T.filter(t => !used.has(t) && (W.plays[k].has(t) || r.includes(t)) && (p[t] || 0) >= d.floor && (!reserved.has(t) || r.includes(t)));
      const nxt = [];
      for (const [path, sp] of paths) {
        const taken = new Set();
        path.forEach(g => g.split('+').forEach(t => taken.add(t)));
        const o = opts.filter(t => !taken.has(t));
        if (d.kw[k] === 2) {
          for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) {
            if (d.opp[w][o[i]] === o[j]) continue;
            if (r.length && !r.every(t => t === o[i] || t === o[j])) continue;
            nxt.push([path.concat(o[i] + '+' + o[j]), sp * p[o[i]] * p[o[j]]]);
          }
        } else {
          for (const t of o) {
            if (r.length && !r.every(x => x === t)) continue;
            nxt.push([path.concat(t), sp * p[t]]);
          }
        }
      }
      nxt.sort((a, b) => b[1] - a[1]);
      paths = nxt.slice(0, d.beam);
      if (!paths.length) break;
    }
    return paths.filter(x => x[0].length === W.L).map(x => x[0]);
  }

  // one path on one half of the seasons (0 the even, chosen on; 1 the odd,
  // priced on): its mean payout, and on the priced half its standard error,
  // its chance to be alive after the last week and the field alive with it
  function half(W, path, h) {
    const nw = W.nw[h], L = W.L, pay = W.pay[h], left = W.left[h];
    let alive = W.full[h].slice(), next = new Uint32Array(nw);
    let sum = 0, sq = 0, surv = 0, wsum = 0;
    for (let k = 0; k <= L; k++) {
      if (k < L) {
        next.set(alive);
        for (const t of path[k].split('+')) { const m = W.wins[k][t][h]; for (let i = 0; i < nw; i++) next[i] &= m[i]; }
      } else next.fill(0);
      const pk = pay[k];
      for (let i = 0; i < nw; i++) {
        let dead = alive[i] & ~next[i];
        while (dead) {
          const j = 32 * i + 31 - Math.clz32(dead & -dead); dead &= dead - 1;
          const v = pk[j]; sum += v;
          if (h) { sq += v * v; if (k === L) { surv++; wsum += left[j]; } }
        }
      }
      const t = alive; alive = next; next = t;
    }
    const m = W.nh[h], mean = sum / m;
    return h ? { pay: mean, se: Math.sqrt(Math.max(sq / m - mean * mean, 0) / m), s: surv / m, with: surv ? wsum / surv : null } : mean;
  }
  function price(W, path) {
    return Object.assign({ p: path, rank: half(W, path, 0) }, half(W, path, 1));
  }

  // the best path of a beam by the chosen half, priced on the other
  function best(W, paths) {
    let top = null, r = -Infinity;
    for (const p of paths) { const v = half(W, p, 0); if (v > r) { r = v; top = p; } }
    return top ? price(W, top) : null;
  }

  // THE PICK COLUMN: the earliest week the locks leave open, every team the
  // entry can still take there priced on its own best completion under the
  // locks; with every week locked, the locked path priced alone
  function column(W, used, fixed) {
    const req = k => (fixed && fixed[k]) || [];
    let kk = 0;
    while (kk < W.L && req(kk).length >= W.doc.kw[kk]) kk++;
    if (kk >= W.L) {
      const path = W.weeks.map((w, k) => req(k).join('+'));
      const ok = beam(W, used, fixed).length > 0;
      return { kk, best: ok ? price(W, path) : null, teams: {} };
    }
    const w = W.weeks[kk], p = W.doc.p[w] || {};
    const reserved = new Set();
    (fixed || []).forEach(r => (r || []).forEach(t => reserved.add(t)));
    const teams = {};
    let top = null;
    for (const t of W.T) {
      if (used.has(t) || reserved.has(t) || !W.plays[kk].has(t) || (p[t] || 0) < W.doc.floor) continue;
      const f2 = W.weeks.map((x, k) => req(k).slice());
      f2[kk].push(t);
      const b = best(W, beam(W, used, f2));
      if (!b) continue;
      teams[t] = b;
      if (!top || b.rank > top.rank) top = b;
    }
    return { kk, best: top, teams };
  }

  // THE CHECK: the unlocked beam, exactly as the run solved it, must find
  // the run's best path and its price to the cent; an entry whose pick this
  // week is already in (`locked`, D395) is solved with it held, as the run did
  function check(W, entry) {
    const paths = beam(W, new Set(entry.used), entry.locked ? [entry.locked] : null);
    const b = best(W, paths), o = entry.options[0];
    const same = b && W.weeks.every((w, k) => b.p[k] === o.path[String(w)]);
    return { ok: !!(same && Math.round(100 * b.pay) === Math.round(100 * o.pay)), got: b, want: o };
  }

  // TWO PATHS SET AGAINST EACH OTHER ON EVERY SEASON (D392): the mean of
  // their payout difference over both halves and its paired standard error,
  // so a gap that one half's noise makes is not read as a better path
  function payouts(W, path, h) {
    const nw = W.nw[h], L = W.L, pay = W.pay[h], out = new Float64Array(W.nh[h]);
    let alive = W.full[h].slice(), next = new Uint32Array(nw);
    for (let k = 0; k <= L; k++) {
      if (k < L) {
        next.set(alive);
        for (const t of path[k].split('+')) { const m = W.wins[k][t][h]; for (let i = 0; i < nw; i++) next[i] &= m[i]; }
      } else next.fill(0);
      for (let i = 0; i < nw; i++) {
        let dead = alive[i] & ~next[i];
        while (dead) { const j = 32 * i + 31 - Math.clz32(dead & -dead); dead &= dead - 1; out[j] = pay[k][j]; }
      }
      const t = alive; alive = next; next = t;
    }
    return out;
  }
  function paired(W, a, b) {
    let n = 0, s = 0, sq = 0;
    for (const h of [0, 1]) {
      const x = payouts(W, a, h), y = payouts(W, b, h);
      for (let j = 0; j < x.length; j++) { const d = x[j] - y[j]; s += d; sq += d * d; n++; }
    }
    const m = s / n;
    return { d: m, se: Math.sqrt(Math.max(sq / n - m * m, 0) * n / (n - 1) / n) };
  }

  const api = { load, beam, price, best, column, check, paired };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SimEngine = api;
})(typeof window !== 'undefined' ? window : this);
