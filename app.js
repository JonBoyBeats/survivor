/* app.js - the pick loop. One portfolio per contest: pick the most valuable
 * entry, see its options priced against the book as it stands, bank one, and
 * every other entry re-prices. Picks live in this browser (localStorage),
 * follow you to every device holding a gist token (the Sync button, D337), and
 * leave it as a cheat sheet or an exported file. */
(function () {
  'use strict';
  const E = window.SurvivorEngine;
  const $ = (s, el) => (el || document).querySelector(s);
  const app = { index: [], leans: [], leansDocs: {}, plans: [], planDocs: {}, turkey: [], turkeyDocs: {}, planMode: 'p', week: null, docs: {}, cur: null, sel: {} };

  const money = v => (Math.abs(v) >= 1000 ? '$' + Math.round(v).toLocaleString()
    : '$' + v.toFixed(2));
  const pct = v => (100 * v).toFixed(1) + '%';
  // the yardstick: every alive entry's equal cut of the pot, and a value as a multiple of it
  // `standing` where the week's early games are in (D395): the field less
  // the entries they put out
  const still = doc => doc.standing || doc.field;
  const fair = doc => doc.pot / still(doc);
  const times = (v, doc) => (v / fair(doc)).toFixed(1) + '×';
  // a standard error or a gap in dollars: whole dollars once they reach 100
  const gap = v => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(2));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const weekKey = r => r.season + '-' + r.week;
  const lsKey = (doc) => 'sb:' + doc.season + '-' + doc.week + '-' + doc.slug;

  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  // the chalk the operator types, one list per week, read by every contest
  const chalkKey = () => 'sb:chalk:' + app.week;
  function chalk() { return new Set(lsGet(chalkKey()) || []); }
  // the teams the operator is considering this week, one list per week: the
  // options shown are cut to them, every contest alike
  const shortKey = () => 'sb:short:' + app.week;
  function shortlist() { return new Set(lsGet(shortKey()) || []); }
  // THE OPERATOR'S FOCUS TEAMS (D381), one list per week, kept and synced
  // like the picks so the season's focus can be graded against the model's:
  // highlighted, never used to filter
  const focusKey = () => 'sb:focus:' + app.week;
  function focus() { return new Set(lsGet(focusKey()) || []); }
  // THE WEEK'S GAMES ALREADY PLAYED (D341), one record a week: the teams that
  // lost and won, and per contest the realised share of entries on a loser;
  // every book of the week is read over the worlds where they went that way
  const resKey = () => 'sb:results:' + app.week;
  function results() { const r = lsGet(resKey()) || {}; return { lost: r.lost || [], won: r.won || [], share: r.share || {} }; }
  function resFor(doc) { const r = results(); return { lost: r.lost, won: r.won, share: r.share[doc.slug] || {} }; }
  // a write that changes what a key holds is an edit the other devices should
  // see; the page re-saving the same picks on load (with a new `saved` stamp) is not
  function lsSet(k, v) {
    let changed;
    try {
      const nv = JSON.stringify(v);
      changed = stripSaved(localStorage.getItem(k)) !== stripSaved(nv);
      localStorage.setItem(k, nv);
    } catch (e) { return; /* private window */ }
    if (changed && k.startsWith('sb:')) markLocal(k);
  }
  function stripSaved(raw) {
    if (raw == null) return raw;
    try { const o = JSON.parse(raw); if (o && typeof o === 'object' && !Array.isArray(o)) delete o.saved; return JSON.stringify(o); }
    catch (e) { return raw; }
  }

  async function init() {
    let idx;
    try { idx = await (await fetch('data/index.json', { cache: 'no-cache' })).json(); }
    catch (e) { $('#main').innerHTML = '<p class="pad">No data yet: run <code>book_prep.py WEEK --all</code> and publish.</p>'; return; }
    app.index = idx.contests || [];
    try { app.leans = (await (await fetch('data/leans/index.json', { cache: 'no-cache' })).json()).weeks || []; }
    catch (e) { app.leans = []; }
    try { app.plans = (await (await fetch('data/plan/index.json', { cache: 'no-cache' })).json()).plans || []; }
    catch (e) { app.plans = []; }
    try { app.sims = (await (await fetch('data/sim/index.json', { cache: 'no-cache' })).json()).sims || []; }
    catch (e) { app.sims = []; }
    try { app.turkey = (await (await fetch('data/turkey/index.json', { cache: 'no-cache' })).json()).plans || []; }
    catch (e) { app.turkey = []; }
    const weeks = [...new Set(app.index.concat(app.leans, app.turkey).map(weekKey))]
      .sort((a, b) => { const [sa, wa] = a.split('-').map(Number), [sb, wb] = b.split('-').map(Number); return sb - sa || wb - wa; });
    const sel = $('#week');
    sel.innerHTML = weeks.map(k => { const [s, w] = k.split('-'); return `<option value="${k}">${s} week ${w}</option>`; }).join('');
    const h = location.hash.slice(1).split('/');
    app.week = weeks.includes(h[0]) ? h[0] : weeks[0];
    sel.value = app.week;
    sel.onchange = () => { app.week = sel.value; go(null); };
    window.onhashchange = () => { const p = location.hash.slice(1).split('/'); if (p[1] && p[1] !== app.cur) show(p[1]); };
    go(h[1] || null);
    paintSync();
    autoSync();
  }

  function weekRows() { return app.index.filter(r => weekKey(r) === app.week); }
  function leansRow() { return app.leans.find(r => weekKey(r) === app.week); }
  function turkeyRows() { return app.turkey.filter(r => weekKey(r) === app.week); }
  function planRows() { return app.plans.filter(r => weekKey(r) === app.week); }

  function go(slug) {
    const rows = weekRows();
    const ok = s => (s === 'portfolio' && rows.length) || (s === 'leans' && leansRow())
      || planRows().some(r => 'plan-' + r.slug === s) || rows.some(r => r.slug === s)
      || turkeyRows().some(r => 'turkey-' + r.slug === s);
    const tk = turkeyRows()[0];
    show(slug && ok(slug) ? slug : (rows[0] ? rows[0].slug : !leansRow() && tk ? 'turkey-' + tk.slug : 'leans'));
  }

  /* ONE TAB PER CONTEST (D384), as the page used to work: every contest we
   * hold this week, Turkey, then the portfolio and the upset leans. The
   * one-entry planners are folded into their contests' path builders. */
  function tabs() {
    const rows = weekRows();
    const nav = $('#ctabs');
    const tab = (slug, label, n) => `<button type="button" data-tab="${esc(slug)}" class="${app.cur === slug ? 'on' : ''}">${label}${n ? '<span class="n">' + n + '</span>' : ''}</button>`;
    nav.innerHTML = rows.map(r => {
      const st = lsGet('sb:' + r.season + '-' + r.week + '-' + r.slug);
      const n = st && st.summary ? st.summary.banked : 0;
      return tab(r.slug, esc(r.name), n + '/' + r.entries);
    }).join('')
      + turkeyRows().map(r => tab('turkey-' + r.slug, esc(r.name))).join('')
      + (rows.length ? '<span class="sep"></span>' + tab('portfolio', 'Portfolio') : '')
      + (leansRow() ? tab('leans', 'Upset leans') : '');
    nav.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => show(b.dataset.tab));
    const on = $('.on', nav);
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  async function show(slug) {
    app.cur = slug;
    location.hash = app.week + '/' + slug;
    tabs();
    if (slug === 'portfolio') return renderPortfolio();
    if (slug === 'leans') return renderLeans();
    if (slug.startsWith('plan-')) return renderPlan(slug.slice(5));
    if (slug.startsWith('turkey-')) return renderTurkey(slug.slice(7));
    const row = weekRows().find(r => r.slug === slug);
    $('#main').innerHTML = '<p class="muted pad">Loading ' + esc(row.name) + '…</p>';
    const key = app.week + '/' + slug;
    if (!app.docs[key]) {
      const doc = await (await fetch('data/' + row.file, { cache: 'no-cache' })).json();
      const book = new E.Book(doc, resFor(doc));
      const st = new E.State(book);
      app.docs[key] = { doc, book, st, history: [], stale: [] };
      restore(app.docs[key]);
    }
    renderContest(app.docs[key]);
  }

  /* ---- persistence: picks by team (or one path), re-matched if the data was rebuilt ---- */
  function restore(c) {
    const saved = lsGet(lsKey(c.doc));
    if (!saved || !saved.picks) return;
    for (const id of saved.order || Object.keys(saved.picks)) {
      const p = saved.picks[id];
      const gi = c.book.groupOf[id];
      if (!p || gi === undefined) { c.stale.push(p ? p.pick + ' (' + id + ')' : id); continue; }
      let key = 't:' + p.pick;   // a team, and every pick saved before teams existed
      if (p.key && p.key.startsWith('p:')) {
        // one path: matched by its plan, since a rebuild can move its id
        const ci = c.doc.groups[gi].cands.find(x => JSON.stringify(c.doc.cands[x].path) === JSON.stringify(p.path));
        key = ci === undefined ? null : 'p:' + ci;
      }
      if (!key || !c.st.bank(id, key)) { c.stale.push(p.pick + ' for ' + (p.name || id)); continue; }
      c.vals = c.vals || {}; c.vals[id] = p.value;
    }
    save(c);
  }

  function save(c) {
    app.port = null;          // the portfolio is read again after any bank
    const picks = {};
    for (const id of c.st.order) {
      const t = c.st.picks[id];
      const e = c.book.entries.find(x => x.id === id);
      picks[id] = { key: t.key, pick: t.pick, path: t.key.startsWith('p:') ? c.doc.cands[t.cands[0]].path : undefined,
        name: e ? e.name : id, value: (c.vals || {})[id] };
    }
    lsSet(lsKey(c.doc), { built: c.doc.built, name: c.doc.name, slug: c.doc.slug, pot: c.doc.pot,
      order: c.st.order, picks, summary: c.st.summary(), saved: new Date().toISOString() });
  }

  // an entry banked on a team already played: 'lost' or 'locked'
  function outOf(c, id) {
    const t = c.st.picks[id], s = c.book.settled;
    if (!t || !s) return '';
    const ts = t.pick.split('+');
    return ts.some(x => s.lost.includes(x)) ? 'lost' : ts.some(x => s.won.includes(x)) ? 'locked' : '';
  }

  // a bank target's label: the team, or the team and "one path"
  const label = (doc, key) => key.startsWith('t:') ? key.slice(2) : doc.cands[+key.slice(2)].pick + ' (one path)';

  /* ---- the contest page ---- */
  function renderContest(c) {
    const { doc, book, st } = c;
    const root = $('#t-contest').content.cloneNode(true);
    $('.cname', root).textContent = doc.name;
    // THE FOUR TILES: what the contest is, at a glance
    $('.tiles', root).innerHTML = [
      ['Pot', money(doc.pot)], ['Entries alive', still(doc).toLocaleString()],
      ['Ours alive', String(doc.ours)], ['Fair share per entry', money(fair(doc))]]
      .map(([k, v]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    const notes = (doc.notes || []).map(n => `<div class="note">${esc(n)}</div>`)
      .concat(c.stale.length ? [`<div class="note">Saved picks that no longer match this data and were dropped: ${esc(c.stale.join(', '))}. Re-bank them.</div>`] : []);
    $('.notes', root).innerHTML = notes.join('');
    $('.resbar', root).innerHTML = resBar(c);
    $('.bandgrid', root).innerHTML = bandGrid(c);
    $('#main').innerHTML = '';
    $('#main').appendChild(root);
    const sec = $('#main .contest');
    sec.querySelectorAll('[data-act]').forEach(b => b.onclick = () => act(c, b.dataset.act));
    resWire(c, sec);
    const ci = $('.chalkin', sec);
    ci.value = [...chalk()].join(' ');
    ci.onchange = () => {
      const ts = [...new Set(ci.value.toUpperCase().split(/[^A-Z]+/).filter(Boolean))];
      lsSet(chalkKey(), ts);
      ci.value = ts.join(' ');
      paint(c);
    };
    const si = $('.shortin', sec);
    const setShort = ts => {
      lsSet(shortKey(), ts);
      si.value = ts.join(' ');
      $('.bandgrid', sec).innerHTML = bandGrid(c);
      wireGrid();
      paint(c);
    };
    const wireGrid = () => sec.querySelectorAll('.bandgrid .bt').forEach(b => b.onclick = () => {
      const s = shortlist(), t = b.dataset.t;
      s.has(t) ? s.delete(t) : s.add(t);
      setShort([...s]);
    });
    si.value = [...shortlist()].join(' ');
    si.onchange = () => setShort([...new Set(si.value.toUpperCase().split(/[^A-Z]+/).filter(Boolean))]);
    const fi = $('.focusin', sec);
    fi.value = [...focus()].join(' ');
    fi.onchange = () => {
      const ts = [...new Set(fi.value.toUpperCase().split(/[^A-Z]+/).filter(Boolean))];
      lsSet(focusKey(), ts);
      fi.value = ts.join(' ');
      paint(c);
    };
    concLine($('.concline', sec));
    wireGrid();
    paint(c);
  }

  /* THE LEG-1 CONCENTRATION LINE (D381): across the small contests, the share
   * of our simulated equity whose pick this week is each team, off every
   * contest's joint solve; flagged at 60%, informational only. */
  const BIG = ['revival', 'turkey'];
  // every simulator file of the week, loaded once
  async function weekSims() {
    const rows = (app.sims || []).filter(r => weekKey(r) === app.week);
    app.simDocs = app.simDocs || {};
    const out = [];
    for (const r of rows) {
      let d = app.simDocs[r.file];
      if (!d) { try { d = app.simDocs[r.file] = await (await fetch('data/sim/' + r.file, { cache: 'no-cache' })).json(); } catch (e) { continue; } }
      out.push({ r, d });
    }
    return out;
  }
  // the share of the joint equity riding on each team this week, a doubles
  // pick's weight split over its two teams
  function concOf(sims) {
    const by = {};
    let tot = 0;
    sims.forEach(({ d }) => {
      const j = d.joint;
      if (!j || !j.paths || !j.paths.length) return;
      const each = j.pay / j.paths.length;
      j.paths.forEach(x => {
        const ts = String(x.path[String(d.week)] || '').split('+').filter(Boolean);
        ts.forEach(t => { by[t] = (by[t] || 0) + each / ts.length; });
        tot += each;
      });
    });
    return { top: Object.entries(by).sort((a, b) => b[1] - a[1]), tot };
  }
  function concText(c, what) {
    if (!c.tot) return '';
    const [t, v] = c.top[0], sh = v / c.tot;
    return `This week <span class="${sh >= 0.6 ? 'hi' : ''}">${Math.round(100 * sh)}% of ${what} rides on ${esc(t)}</span>${sh >= 0.6 ? ' (over 60%)' : ''} · ` +
      c.top.slice(1, 4).map(([x, y]) => esc(x) + ' ' + Math.round(100 * y / c.tot) + '%').join(' · ');
  }
  async function concLine(el) {
    if (!el) return;
    const sims = (await weekSims()).filter(x => !BIG.includes(x.r.slug));
    const c = concOf(sims);
    if (!c.tot || !el.isConnected) return;
    el.innerHTML = concText(c, "the small contests' equity") +
      ' <span class="muted">(each contest\'s joint solve, equity split evenly over its entries)</span>';
  }

  /* THE PORTFOLIO'S JOINT VIEW (D384): every contest's joint price, the
   * concentration for the small contests and for everything, and the Revival
   * pack and the Turkey groups at a glance. Layout only: nothing is priced
   * here that the simulator and the Turkey plan did not price. */
  async function portJoint(el) {
    const sims = await weekSims();
    if (!el || !el.isConnected) return;
    const rows = sims.filter(x => x.d.joint).map(({ r, d }) => {
      const j = d.joint;
      return `<tr><td><a href="#${app.week}/${esc(r.slug)}">${esc(d.name || r.slug)}</a></td><td class="num">${j.paths.length}</td><td class="num">${d.field_alive.toLocaleString()}</td>
        <td class="num">${money(j.pay)} <span class="se">±${money(j.se)}</span></td><td class="num">${pct(j.p_paid)}</td><td class="num">${pct(j.any_survive)}</td>
        <td class="small">${Object.entries(j.this_week).map(([t, n]) => esc(t) + (n > 1 ? '×' + n : '')).join(', ')}</td></tr>`;
    }).join('');
    const small = concOf(sims.filter(x => !BIG.includes(x.r.slug))), all = concOf(sims);
    const rev = sims.find(x => x.r.slug === 'revival');
    const revHtml = rev && rev.d.joint ? `<h2>Revival pack</h2><p class="small">${Object.entries(rev.d.joint.this_week_teams || {}).map(([t, n]) => esc(t) + ' ×' + n).join(' · ')}
      · ${rev.d.joint.clash_free === false ? '<span class="sdiff">two of ours on opposite sides of a game</span>' : 'no two of ours on opposite sides'}</p>
      <p class="small">${rev.d.joint.paths.map(x => esc(x.entry) + ' ' + esc(x.path[String(rev.d.week)])).join(' · ')}</p>` : '';
    let tkHtml = '';
    for (const r of turkeyRows()) {
      let d = app.turkeyDocs[r.file];
      if (!d) { try { d = app.turkeyDocs[r.file] = await (await fetch('data/turkey/' + r.file, { cache: 'no-cache' })).json(); } catch (e) { continue; } }
      const o = d.options, best = o && o.combos && o.combos[0];
      tkHtml += `<h2>${esc(d.name || r.slug)}</h2><p class="small">${(d.plan.lineages || []).map(x => `${esc(x.lineage)}: ${x.entries} on <b>${esc(x.pick)}</b>${x.used && x.used.length ? ' (used ' + esc(x.used.join(' ')) + ')' : ''}`).join(' · ')}</p>
        ${best ? `<p class="small">Options' best for the groups: <b>${esc(best.openers.join(' · '))}</b>, ${money(best.priced.greedy.payout)} against a greedy field, ${money(best.priced.optimal.payout)} against a perfect one. <a href="#${app.week}/turkey-${esc(r.slug)}">Open the Turkey tab</a></p>` : ''}`;
    }
    el.innerHTML = `<h2>Each contest, our entries priced together</h2>
      <div class="tablewrap"><table><thead><tr><th>Contest</th><th class="num">Ours</th><th class="num">Field</th><th class="num">Joint price</th><th class="num">Paid</th><th class="num">Any alive at 18</th><th>This week's split</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="muted">No simulator files this week.</td></tr>'}</tbody></table></div>
      <div class="small">${concText(small, "the small contests' equity") || ''}</div>
      <div class="small">${concText(all, 'all contests\' equity') || ''}</div>
      ${revHtml}${tkHtml}`;
  }

  /* the played games on the contest page: set once a week, the realised
   * share typed per contest, either one re-reads the books */
  function resBar(c) {
    const R = results(), bk = c.book, st8 = bk.settled, own = c.doc.own || {};
    const shares = R.lost.map(t => `<label>real share on ${esc(t)} here <input class="rsh" data-t="${esc(t)}" type="number" min="0" max="100" step="0.1" value="${(R.share[c.doc.slug] || {})[t] ?? ''}" style="width:4.5em">%</label>`
      + (own[t] !== undefined ? ` <span class="muted">model ${(+own[t]).toFixed(1)}%</span>` : '')).join(' · ');
    let read = '';
    if (st8) {
      const sc = Object.entries(st8.scale).map(([t, x]) => `${esc(t)}'s dead set to ${x.realised}% of the field (model ${x.projected.toFixed(1)}%)`).join('; ');
      const missing = st8.lost.concat(st8.won).filter(t => !st8.read.includes(t));
      read = st8.thin ? `<div class="note">Only ${st8.kept} simulated seasons went that way, too few to read; the book is shown unsettled.</div>`
        : `<div class="muted small">Read over the ${st8.kept.toLocaleString()} of ${st8.of.toLocaleString()} simulated seasons where it went that way${sc ? '; ' + sc : ''}.${missing.length ? ' No plan here picks ' + esc(missing.join(' ')) + ', so its result is off the menu but not read.' : ''}</div>`;
    }
    return `<div class="small">Played this week: lost <input class="rlost" type="text" autocapitalize="characters" spellcheck="false" value="${esc(R.lost.join(' '))}" placeholder="DAL" style="width:6em">
      won <input class="rwon" type="text" autocapitalize="characters" spellcheck="false" value="${esc(R.won.join(' '))}" placeholder="NYJ" style="width:6em">
      <button class="btn small rset">Set</button>${shares ? ' · ' + shares : ''}</div>${read}`;
  }

  /* THIS WEEK BY BANDS (D360): every favourite placed by its win chance
   * and by its projected share of the entries still alive, in bands about
   * as wide as what is known on the day, so the teams that are really the
   * same pick on paper sit together and the leverage between them shows */
  const WIN_BANDS = [[90, 101], [85, 90], [80, 85], [75, 80], [70, 75], [65, 70], [55, 65]];
  const OWN_BANDS = [[0, 5], [5, 15], [15, 25], [25, 35], [35, 45], [45, 101]];
  function bandGrid(c) {
    const doc = c.doc, bk = c.book, own = doc.own || {}, price = doc.price || {};
    if (!Object.keys(own).length) return '<p class="muted small">This export carries no projected ownership; the next book build will.</p>';
    const st8 = bk.settled, gone = st8 && !st8.thin ? st8.lost : [];
    const shareOf = t => {
      const sc = st8 && st8.scale && st8.scale[t];
      return sc ? sc.realised : +own[t] || 0;
    };
    const deadShare = gone.reduce((a, t) => a + shareOf(t), 0);
    const alive = Math.max(1, 100 * still(doc) / doc.field - deadShare);
    const cells = {}, sl = shortlist();
    Object.keys(price).forEach(t => {
      const p = 100 * price[t];
      if (p < 55 || bk.played.has(t)) return;
      const o = 100 * (+own[t] || 0) / alive;
      const wi = WIN_BANDS.findIndex(([a, b]) => p >= a && p < b), oi = OWN_BANDS.findIndex(([a, b]) => o >= a && o < b);
      if (wi < 0 || oi < 0) return;
      (cells[wi + ',' + oi] = cells[wi + ',' + oi] || []).push(`<span class="bt${sl.has(t) ? ' on' : ''}" data-t="${esc(t)}" title="${p.toFixed(0)}% to win, ${o.toFixed(1)}% of entries alive; tap to consider">${esc(t)} <span class="bo">${o < 1 ? '<1' : o.toFixed(0)}%</span></span>`);
    });
    const head = OWN_BANDS.map(([a, b]) => `<th>${b > 100 ? a + '%+' : a + '-' + b + '%'}</th>`).join('');
    const rows = WIN_BANDS.map(([a, b], wi) => `<tr><th>${b > 100 ? a + '%+' : a + '-' + b + '%'}</th>${OWN_BANDS.map((_, oi) => `<td class="cell">${(cells[wi + ',' + oi] || []).join('')}</td>`).join('')}</tr>`).join('');
    return `<p class="muted small">Down the side, the chance to win this week; across, the share of the entries still alive projected on the team${gone.length ? ' (after ' + esc(gone.join(' ')) + ')' : ''}. Teams in one row are close to the same pick on survival; across a row, the further left, the more a win separates you from the field. Ownership bands are about as wide as the projection is reliable: a 30% team has landed anywhere from 15% to 45%. The number beside each team is its projected share of the entries alive in this contest; tap a team to add it to the teams you are considering, or take it off.</p>
      <div class="tablewrap"><table><thead><tr><th>Win / owned</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function resWire(c, sec) {
    const teams = v => [...new Set(v.toUpperCase().split(/[^A-Z]+/).filter(Boolean))];
    const reread = all => {
      if (all) app.docs = {}; else delete app.docs[app.week + '/' + c.doc.slug];
      app.port = null; show(c.doc.slug);
    };
    const set = $('.rset', sec);
    if (set) set.onclick = () => {
      const R = results();
      lsSet(resKey(), { lost: teams($('.rlost', sec).value), won: teams($('.rwon', sec).value), share: R.share });
      reread(true);
    };
    sec.querySelectorAll('.rsh').forEach(i => i.onchange = () => {
      const R = results(), v = i.value === '' ? null : +i.value;
      const mine = Object.assign({}, R.share[c.doc.slug] || {});
      if (v === null || !(v >= 0 && v < 100)) delete mine[i.dataset.t]; else mine[i.dataset.t] = v;
      R.share[c.doc.slug] = mine;
      lsSet(resKey(), R);
      reread(false);
    });
  }

  function paint(c) {
    const { doc, book, st } = c;
    const sec = $('#main .contest');
    const rows = st.worthNow();
    const todo = $('.todo', sec), done = $('.done', sec);
    todo.innerHTML = rows.length ? rows.map(r => `
      <li data-id="${esc(r.entry.id)}"><div><div class="n">${esc(r.entry.name)}</div>
      <div class="b">burned ${esc(r.entry.burned.join(' '))}${doc.groups[r.entry.group].alt_flip ? ' · <b>leans on the pins</b>' : ''}</div></div></li>`).join('')
      : '<li class="empty">Every entry is banked.</li>';
    done.innerHTML = st.order.length ? st.order.map((id, i) => {
      const e = book.entries.find(x => x.id === id);
      const v = (c.vals || {})[id];
      return `<li data-id="${esc(id)}"><div><div class="n">${i + 1}. ${esc(e.name)}</div>
        <div class="b">burned ${esc(e.burned.join(' '))}</div></div>
        <div class="r"><div class="pick${outOf(c, id) === 'lost' ? ' out' : outOf(c, id) === 'locked' ? ' won' : ''}">${esc(label(doc, st.picks[id].key))}</div>${outOf(c, id) ? '<div class="b"><span class="tie">' + outOf(c, id) + '</span></div>' : ''}
        <div class="b">${v !== undefined && v !== null ? money(v) + ' when banked' : ''}</div></div></li>`;
    }).join('') : '<li class="empty">Nothing banked yet.</li>';
    sec.querySelectorAll('.elist li[data-id]').forEach(li => li.onclick = () => { app.sel[doc.slug] = li.dataset.id; paint(c); });
    let sel = app.sel[doc.slug];
    if (!sel || !book.entries.some(e => e.id === sel)) sel = rows[0] ? rows[0].entry.id : (st.order[0] || null);
    app.sel[doc.slug] = sel;
    sec.querySelectorAll('.elist li[data-id]').forEach(li => li.classList.toggle('sel', li.dataset.id === sel));
    detail(c, sel);
    simView(c, sel);
    tabs();
  }

  // THE NEXT SIX WEEKS, the stretch where an entry's options mostly agree;
  // past it the plans scatter and the colouring would only say so
  const NEAR = E.NEAR;
  // per later week from the stand to `upto`: each team's share of the paths
  function shares(doc, cands, upto) {
    const out = {};
    cands.forEach(c => Object.entries(doc.cands[c].path).forEach(([w, ts]) => {
      if (+w <= doc.week || +w > upto) return;
      out[w] = out[w] || {};
      ts.forEach(t => out[w][t] = (out[w][t] || 0) + 1);
    }));
    Object.values(out).forEach(o => Object.keys(o).forEach(t => o[t] /= cands.length));
    return out;
  }
  // the teams at least half of the options play that week
  function consensus(sh) {
    const out = {};
    Object.keys(sh).forEach(w => out[w] = new Set(Object.keys(sh[w]).filter(t => sh[w][t] >= 0.5)));
    return out;
  }
  // a week by week line: the teams the paths play, the share where it is not all of them
  function commonLine(sh, ch, all) {
    return Object.keys(sh).map(Number).sort((a, b) => a - b).map(w => `<b>${w}</b> ` +
      Object.entries(sh[w]).sort((a, b) => b[1] - a[1]).filter(([, v], i) => i === 0 || v >= 0.25).slice(0, 3)
        .map(([t, v]) => `<span class="${all ? (v >= 0.5 ? 'agree' : 'differ') : ''}${ch.has(t) ? ' chalk' : ''}">${esc(t)}</span>${v > 0.995 ? '' : ' ' + Math.round(100 * v) + '%'}`).join(', ')).join(' · ');
  }

  function pathText(doc, cand, cons, ch) {
    const p = doc.cands[cand].path;
    return Object.keys(p).map(Number).filter(w => w > doc.week).sort((a, b) => a - b)
      .map(w => `<b>${w}</b> ` + p[w].map(t => `<span class="${!cons[w] ? '' : cons[w].has(t) ? 'agree' : 'differ'}${ch.has(t) ? ' chalk' : ''}">${esc(t)}</span>`).join('+')).join(' · ');
  }

  function detail(c, id) {
    const { doc, book, st } = c;
    const box = $('#main .detail');
    if (!id) { box.innerHTML = ''; return; }
    const e = book.entries.find(x => x.id === id);
    const gone = outOf(c, id);
    if (gone) {
      const t = st.picks[id].pick;
      box.innerHTML = `<div class="box"><h2 style="margin-top:0">${esc(e.name)} <span class="muted small">burned ${esc(e.burned.join(' '))}</span></h2>
        <p>${gone === 'lost' ? 'Out: lost with <b>' + esc(t) + '</b> this week.' : 'Locked in: <b>' + esc(t) + '</b> has played and won.'}</p></div>`;
      return;
    }
    const opts = st.options(id, true);
    // THE HONEST RANGE (D360): how often each option is best when this
    // week's lines and every team's ownership are drawn from what is known
    // computed after the entry is shown, so clicking through stays quick;
    // kept per entry and book state, so a repaint does not draw again
    const sig = id + '|' + Object.keys(st.picks).sort().map(k => k + ':' + st.picks[k].key).join(',');
    c.drc = c.drc || {};
    const dr = c.drc[sig] || null;
    if (c.drc[sig] === undefined && c.drPending !== sig) {
      c.drPending = sig;
      setTimeout(() => {
        c.drc[sig] = st.draws(id, opts);
        c.drPending = null;
        if (app.cur === doc.slug && app.sel[doc.slug] === id) detail(c, id);
      }, 30);
    }
    const share = o => dr && dr[o.key] ? dr[o.key].best : null;
    const contender = o => dr ? share(o) >= 0.15 : null;
    const best = opts[0];
    const cur = st.picks[id] ? st.picks[id].key : null;
    const hasAlt = doc.cands.some(x => x.alt !== undefined && x.alt !== null);
    // one entry in the contest: Alone is always Worth now, so it is not shown
    const one = book.entries.length === 1;
    const H = book.H, H2 = book.H2;
    const allCands = opts.flatMap(o => o.cands);
    const sh = shares(doc, allCands, doc.week + NEAR);
    const cons = consensus(sh);
    const ch = chalk();
    const off = [...ch].filter(t => doc.price[t] === undefined);
    $('#main .chalknote').textContent = !ch.size ? 'type the week\'s chalk teams to see where a path spends them'
      : 'highlighted in the paths' + (off.length ? '; not playing this week: ' + off.join(' ') : '');
    const flip = doc.groups[book.groupOf[id]].alt_flip;
    // THE PORTFOLIO TIE-BREAK (D328): among the options within one standard
    // error of the best, a statistical tie, the one that leaves the whole
    // portfolio's worst tenth of seasons highest. Read off the other books
    // season by season, so it needs them on the same seasons (D327).
    const port = app.port && app.port.week === app.week ? app.port : null;
    if (!port && !app.portLoading) {
      app.portLoading = true;
      portfolioContext().then(() => { app.portLoading = false; if (app.cur === doc.slug) paint(c); })
        .catch(() => { app.portLoading = false; });
    }
    const tb = {};
    if (port && port.aligned && port.eq[doc.slug] && best) {
      const N = port.N, own = port.eq[doc.slug], other = new Float64Array(N);
      for (let n = 0; n < N; n++) other[n] = port.total[n] - own[n];
      opts.filter(o => o === best || (dr ? contender(o) : (best.mean - o.mean) < 2 * o.seBest)).forEach(o => {
        const e = st.equityIf(id, o.key), tot = new Float64Array(N);
        for (let n = 0; n < N; n++) tot[n] = other[n] + e[n];
        tb[o.key] = E.tail(tot, 0.1);
      });
      const keys = Object.keys(tb);
      if (keys.length > 1) tb._best = keys.reduce((a, b) => tb[a] >= tb[b] ? a : b);
    }
    const bankBtn = (key, val, text) => key === cur ? '<button class="btn small ghost" data-unbank="1">Unbank</button>'
      : `<button class="btn small" data-bank="${key}" data-val="${val}">${text}</button>`;
    const sl = shortlist();
    const shown = sl.size ? opts.filter(o => o.pick.split('+').some(t => sl.has(t)) || o.key === cur) : opts;
    const offList = [...sl].filter(t => doc.price[t] === undefined);
    $('#main .shortnote').textContent = !sl.size ? 'type or tap the teams you are weighing to show only those options'
      : 'showing ' + shown.length + ' of ' + opts.length + ' options' + (offList.length ? '; not playing this week: ' + offList.join(' ') : '');
    const hidden = best && !shown.includes(best)
      ? `<div class="note">Best overall: <b>${esc(best.pick)}</b>, ${money(best.mean)}, not on your list. The gaps below are to it.</div>` : '';
    const rows = shown.map(o => {
      const tie = best && o !== best && (dr ? contender(o) : (best.mean - o.mean) < 2 * o.seBest);
      const pc = dr ? ' ' + Math.round(100 * share(o)) + '%' : '';
      const bestTag = !dr || share(best) >= 2 / 3 ? 'best' : 'tie';
      const price = o.pick.split('+').map(t => doc.price[t] !== undefined ? (100 * doc.price[t]).toFixed(0) + '%' : '').join('<br>');
      const alts = o.cands.map(ci => doc.cands[ci].alt).filter(x => x !== null && x !== undefined);
      // the base-field check at the horizon (D318): the mix's worth alone
      // without the pins over its worth alone with them, the same reading
      const noPins = hasAlt && alts.length === o.cands.length && o.alone > 0
        ? ' · without the pins ×' + (alts.reduce((s, x) => s + x, 0) / alts.length / o.alone).toFixed(2) : '';
      const apart = o.paths.filter(p => p.apart).length;
      const paths = o.paths.map(p => `<div class="pth ${p.key === cur ? 'cur' : ''}">
          <div class="pv">${money(p.mean)} <span class="se">${(p.gap >= 0 ? '+' : '−') + gap(Math.abs(p.gap))} ±${gap(p.seGap)} vs the mix · to week 18 ${p.season > 0 ? money(p.season) : '—'}</span>
          ${p.apart ? '<span class="tie">stands apart</span>' : ''} ${bankBtn(p.key, p.mean, 'Bank this path')}</div>
          <div class="path" title="spine ${esc(doc.cands[p.cands[0]].spine)}">${pathText(doc, p.cands[0], cons, ch)}</div></div>`).join('');
      // ONE TIGHT ROW AN OPTION, so the numbers read down their columns; the
      // plans behind it, the typical line and the extras sit in one fold
      const worst = tb[o.key] !== undefined && tb._best
        ? `<div class="muted small">portfolio's worst 10% of seasons: ${money(tb[o.key])}</div>` : '';
      return `<div class="orow opt ${o.key === cur || (cur && cur.startsWith('p:') && o.cands.includes(+cur.slice(2))) ? 'cur' : ''}">
        <div class="pk"><span class="pick">${esc(o.pick).replace(/\+/g, '+<wbr>')}</span>
          <div class="se">${price.replace('<br>', '+')}${o === best ? ' <span class="tie">' + bestTag + pc + '</span>' : dr ? (tie ? ' <span class="tie">tie' + pc + '</span>' : '') : ' ' + tagHtml(best.mean - o.mean, o.seBest)}${tb._best === o.key ? ' <span class="tie">div</span>' : ''}</div>
          <div class="bk">${bankBtn(o.key, o.mean, 'Bank')}</div></div>
        <div class="num"${o === best ? '' : ` title="${gapTip(best.mean - o.mean, o.seBest)}"`}>${money(o.mean)}</div>
        <div class="num">${pct(o.reach)}</div>
        <div class="num">${o.strength.toFixed(2)}</div>
        <details class="then"><summary>plans${apart ? ' · <span class="tie">' + apart + ' stand' + (apart === 1 ? 's' : '') + ' apart</span>' : ''}</summary>
          <div class="path"><span class="muted">Typical</span> ${commonLine(shares(doc, o.cands, H2), ch, false)}</div>
          <div class="muted small foot">${one ? '' : 'alone ' + money(o.alone) + ' · '}${o.cands.length} path${o.cands.length === 1 ? '' : 's'}${noPins}${o === best ? '' : ' · gap ±' + gap(o.seBest)} · to week 18 ${o.season > 0 ? money(o.season) + ' ±' + gap(o.seasonSe) : '—'} · raw last survivor ${money(o.end)}${tb._best === o.key ? ' · diversifies the portfolio best' : ''}</div>
          ${worst}${paths}</details></div>`;
    }).join('');
    box.innerHTML = `<div class="box">
      <h2 style="margin-top:0">${esc(e.name)} <span class="muted small">burned ${esc(e.burned.join(' '))}</span></h2>
      ${flip ? `<div class="note">On the end-of-season reading, the base model's field without this week's pins makes <b>${esc(flip.to)}</b> the better option alone for this burned set, by ${money(flip.gain)} ± ${flip.se.toFixed(2)} over ${esc(flip.frm)}. The pick leans on the pins.</div>` : ''}
      <details class="howto"><summary>How to read this</summary><p class="muted small">Each option is this week's team, priced as an even mix of the futures the value map planned behind it, since the rest of the season is re-solved every week. Worth now is what it adds to the book at week ${H}: in every simulated season where the entry is alive going into week ${H}, it takes an equal cut of the pot with everyone else still alive, counted as more than one entry when its plans have better teams left. Teams left is that count: how much more often than the field its plans survive weeks ${H} to ${H2}. Under every option but the best, the gap to the best. On a single-pick week the tags come from 100 draws of what is not known on the day, this week's lines (about 3%) and every team's ownership (about 30% of its projected share, the size of the misses so far): the percentage is how often the option comes out best. Best needs two draws in three; every option best in at least 15% of them is a tie, and div marks the tie that diversifies the portfolio best. On a doubles week a tie is within two standard errors.${one ? '' : ' Alone, under plans, is the option with no other entry beside it.'} Reaches is the chance the entry is alive going into week ${H}. Reaches and Teams left are the two halves of Worth: how often the pick keeps the entry alive to week ${H}, and how much better than the field its plans are placed after it; when two options tie, they say which kind of tie it is. To week 18, under plans, is the same cut with the count read from what the paths have left all the way to the end (D324); it rests on few seasons, so the decision stays on Worth wk ${H}. A dash is a plan no simulated season carries alive to week 18, too few seasons to read, most often after a played game is settled. Raw under it is the old reading, the pot to whoever is alive at the end: it rests on a handful of seasons and swings by thousands. Worth, Alone aside, is what the option adds to the book as it stands, so it moves as you bank this contest's other entries; Reaches and Teams left never do. Every path can be banked on its own; one that stands apart beats the best team's own best path by more than three standard errors, best against best, so the luck of being the top of several cancels, a season plan worth following as it is. Under each option, plans opens the typical line, every path behind it, the gap's standard error, the raw last-survivor reading and the portfolio's worst tenth of seasons.</p>
      <p class="muted small">Common picks is the share of this entry's ${allCands.length} planned paths that play each team. In the paths, over the same ${NEAR} weeks, <span class="agree">this colour</span> is a team at least half of them play that week and <span class="differ">this colour</span> is a path going its own way.</p></details>
      <div class="common path"><span class="muted">Common picks, the next ${NEAR} weeks</span> ${commonLine(sh, ch, true)}</div>
      <div class="opts" style="--n:3"><div class="orow ohead"><div>Week ${doc.week}</div>
      <div class="num">Worth wk ${H}</div><div class="num">Reach wk ${H}</div><div class="num">Left ${H}–${H2}</div></div>
      ${hidden}${rows || '<p class="muted small">None of the teams you are considering is an option for this entry.</p>'}</div></div>`;
    wireBank(c, id, box);
  }
  function wireBank(c, id, box) {
    const { doc, st } = c;
    box.querySelectorAll('[data-bank]').forEach(b => b.onclick = () => {
      c.history.push({ id, prev: st.picks[id] ? st.picks[id].key : undefined });
      c.vals = c.vals || {}; c.vals[id] = b.dataset.val !== undefined ? +b.dataset.val : undefined;
      st.bank(id, b.dataset.bank);
      save(c);
      const next = st.worthNow()[0];
      app.sel[doc.slug] = next ? next.entry.id : id;
      paint(c);
    });
    box.querySelectorAll('[data-unbank]').forEach(b => b.onclick = () => {
      c.history.push({ id, prev: st.picks[id] ? st.picks[id].key : undefined });
      st.unbank(id); save(c); paint(c);
    });
  }

  /* THIS WEEK, ONE ROW A TEAM: every team the entry can still take this
   * week, its win chance and the field's share on it, then what it is worth
   * to the end of the season on the simulator's pricing and on the book's,
   * each with its rank, its chance to be alive at the end and its distance
   * from the fair share. Bank from here as from the book's rows. */
  const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  /* ONE LANGUAGE FOR A GAP: a gap to the best inside one standard error of
   * the difference is a TIE, inside two CLOSE, beyond two nothing; the raw
   * numbers ride in the tooltip, never on the row */
  const closeTag = (d, s) => { if (!(s > 0)) return ''; const z = Math.abs(d) / s; return z < 1 ? 'TIE' : z < 2 ? 'CLOSE' : ''; };
  const gapTip = (d, s) => `${d >= 0 ? '−' : '+'}${money(Math.abs(d))} ± ${money(s)} vs the best`;
  const tagHtml = (d, s) => { const t = closeTag(d, s); return t ? `<span class="tie" title="${gapTip(d, s)}">${t}</span>` : ''; };
  function weekChart(c, id, d, wk) {
    const { doc, st } = c;
    const box = $('#main .weekchart');
    if (!box) return;
    const se = d && d.entries.find(x => x.id === id);
    const gone = outOf(c, id);
    if (gone) {
      const t = st.picks[id].pick;
      box.innerHTML = `<div class="box"><p>${gone === 'lost' ? 'Out: lost with <b>' + esc(t) + '</b> this week.' : 'Locked in: <b>' + esc(t) + '</b> has played and won.'}</p></div>`;
      return;
    }
    // an entry the book does not carry (its file is older than the simulator's) prices on the simulator alone
    const opts = c.book.entries.some(e => e.id === id) ? st.options(id, true) : [];
    const cur = st.picks[id] ? st.picks[id].key : null;
    const book = {};
    opts.forEach(o => { book[pkey(o.pick)] = o; });
    const sim = {};
    Object.entries((se && se.by_team) || {}).forEach(([t, v]) => { sim[pkey(t)] = Object.assign({ t }, v); });
    const keys = new Set(Object.keys(sim).concat(Object.keys(book)));
    // every team the entry can still take this week, priced or not; a
    // doubles week lists the pairs either side priced
    const be = c.book.entries.find(e => e.id === id);
    const used = new Set((be && be.burned) || (se && se.burned) || []);
    const doubles = [...keys].some(k => k.includes('+'));
    if (!doubles && !(se && se.locked)) Object.keys(doc.price || {}).forEach(t => {
      if (!used.has(t) && !c.book.played.has(t)) keys.add(t);
    });
    const rank = (vals) => { const s = [...vals].sort((a, b) => b - a); return v => s.indexOf(v) + 1; };
    const sr = rank(Object.values(sim).map(v => v.pay)), br = rank(opts.map(o => o.mean));
    const F = fair(doc);
    const fo = (d && d.field_ownership && d.field_ownership[wk]) || {};
    const delta = v => `${v >= F ? '+' : '−'}$${Math.round(Math.abs(v - F)).toLocaleString()} vs fair`;
    const parts = k => k.split('+');
    const win = t => doc.price[t];
    const own = t => doc.own && doc.own[t] !== undefined ? +doc.own[t] : fo[t] !== undefined ? +fo[t] : 0;
    // the sort: a pair's win is both winning, its field the sum
    const by = {
      team: k => k,
      win: k => parts(k).reduce((p, t) => p * (win(t) ?? 0), 1),
      field: k => parts(k).reduce((p, t) => p + own(t), 0),
      sim: k => sim[k] ? sim[k].pay : -Infinity,
      book: k => book[k] ? book[k].mean : -Infinity,
    };
    const so = c.wkSort || (c.wkSort = { k: 'sim', dir: -1 });
    const val = by[so.k];
    const rows = [...keys].sort((a, b) => {
      const x = val(a), y = val(b);
      const o = so.k === 'team' ? String(x).localeCompare(y) : x - y;
      return so.dir * o || (by.sim(b) - by.sim(a)) || (by.book(b) - by.book(a)) || a.localeCompare(b);
    });
    // each column's gap to its own best: the simulator's chosen best path,
    // the book's best option, each with its paired standard error
    const sTop = se && se.options && se.options[0] ? sim[pkey(se.options[0].path[wk])] : null;
    const bTop = opts[0];
    const cell = (v, r, alive, d, s, tip) => v === undefined ? '<td class="num muted">—</td>'
      : `<td class="num"${tip ? ` title="${tip}"` : ''}><b>${money(v)}</b><div class="se">${ord(r)} ${d !== null ? tagHtml(d, s) : '<span class="tie">BEST</span>'} · ${pct(alive)} alive · ${delta(v)}</div></td>`;
    const sGap = x => !x || !sTop || x === sTop ? [null, 0, `±${money(x ? x.se : 0)}`] : [sTop.pay - x.pay, x.se_vs_best, `±${money(x.se)} · ${gapTip(sTop.pay - x.pay, x.se_vs_best)}`];
    const bGap = o => !o || o === bTop ? [null, 0, `±${money(o ? o.se || 0 : 0)}`] : [bTop.mean - o.mean, o.seBest, gapTip(bTop.mean - o.mean, o.seBest)];
    const body = rows.map(k => {
      const s = sim[k], o = book[k];
      const name = o ? o.pick : s ? s.t : k;
      const bkey = o ? o.key : 't:' + name;
      const v = o ? o.mean : s ? s.pay : undefined;
      const btn = !be ? '' : bkey === cur ? '<button class="btn small ghost" data-unbank="1">Unbank</button>'
        : `<button class="btn small" data-bank="${esc(bkey)}"${v !== undefined ? ` data-val="${v}"` : ''}>Bank</button>`;
      return `<tr class="${bkey === cur ? 'cur' : ''}"><td><span class="pick">${esc(name).replace(/\+/g, '+<wbr>')}</span>${btn ? '<div class="bk">' + btn + '</div>' : ''}</td>
        <td class="num">${parts(name).map(t => win(t) !== undefined ? Math.round(100 * win(t)) + '%' : (doc.done || {})[t] ? 'won' : '—').join('+')}</td>
        <td class="num">${parts(name).map(t => own(t).toFixed(1) + '%').join('+')}</td>
        ${cell(s && s.pay, s && sr(s.pay), s && s.survive, ...sGap(s))}${cell(o && o.mean, o && br(o.mean), o && o.reach, ...bGap(o))}</tr>`;
    }).join('');
    const th = (k, label, num) => `<th class="${num ? 'num ' : ''}sort${so.k === k ? ' on' : ''}" data-sort="${k}">${label}${so.k === k ? (so.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`;
    // UNSETTLED: the simulator chose its best on half the seasons and it is
    // not the top on the half it is priced on, so its tags read against a
    // weak best; said in words, not left to the tags
    const sTopPay = Object.values(sim).reduce((m, x) => Math.max(m, x.pay), -Infinity);
    const unsettled = sTop && sTop.pay < sTopPay - 1e-6
      ? `<div class="note"><b>Unsettled.</b> The simulator's chosen best, <b>${esc(sTop.t)}</b> (${money(sTop.pay)}), is not its top-priced pick this week: it was chosen on half the seasons and ranks ${ord(sr(sTop.pay))} on the other half. Read the simulator's tags for this entry with care, and lean on the picks both columns rank well.</div>` : '';
    box.innerHTML = `${unsettled}<div class="tablewrap"><table class="wkchart"><thead><tr>${th('team', 'Week ' + doc.week)}${th('win', 'Win %', 1)}${th('field', 'Field %', 1)}
      ${th('sim', 'Sim<div class="se">worth EOS</div>', 1)}${th('book', 'Book<div class="se">worth EOS</div>', 1)}</tr></thead>
      <tbody>${body || '<tr><td colspan="5" class="muted">No team left to take this week.</td></tr>'}</tbody></table></div>`;
    box.querySelectorAll('th[data-sort]').forEach(h => h.onclick = () => {
      const k = h.dataset.sort;
      c.wkSort = so.k === k ? { k, dir: -so.dir } : { k, dir: k === 'team' ? 1 : -1 };
      weekChart(c, id, d, wk);
    });
    wireBank(c, id, box);
  }

  /* THE SIMULATOR IS THE PRICE (D388). One screen per contest: a chip per
   * entry of ours, then the entry's path grid, weeks across and the teams it
   * has left down the side, locked a week at a time with the week 18
   * reading of every choice in the next column. The book's value-map prices
   * sit folded under it and speak up only where the two disagree by more
   * than the noise (bookFlag). Read off the banked simulator file; nothing
   * here re-prices anything. */
  const pkey = t => String(t).split('+').sort().join('+');
  async function simDoc(doc) {
    const row = (app.sims || []).find(r => r.season === doc.season && r.week === doc.week && r.slug === doc.slug);
    if (!row) return null;
    app.simDocs = app.simDocs || {};
    if (!app.simDocs[row.file]) {
      try { app.simDocs[row.file] = await (await fetch('data/sim/' + row.file, { cache: 'no-cache' })).json(); }
      catch (err) { return null; }
    }
    return app.simDocs[row.file];
  }
  // THE SEASONS BESIDE IT (D388), decoded once per contest; null where the
  // run wrote none, and the grid then reads the kept paths alone
  async function simWorlds(doc) {
    const row = (app.sims || []).find(r => r.season === doc.season && r.week === doc.week && r.slug === doc.slug);
    if (!row || !row.worlds || !window.SimEngine) return null;
    app.simWorlds = app.simWorlds || {};
    if (app.simWorlds[row.worlds] === undefined) {
      try {
        const buf = new Uint8Array(await (await fetch('data/sim/' + row.worlds, { cache: 'no-cache' })).arrayBuffer());
        const txt = buf[0] === 0x1f && buf[1] === 0x8b
          ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
          : new TextDecoder().decode(buf);
        app.simWorlds[row.worlds] = SimEngine.load(JSON.parse(txt));
      } catch (err) { app.simWorlds[row.worlds] = null; }
    }
    return app.simWorlds[row.worlds];
  }
  /* THE ONE ATTENTION FLAG: the book's pick this week (the banked one, else
   * its best option) is not the simulator's, AND the simulator's best path
   * beats the best path opening on the book's pick by more than two standard
   * errors of the paired difference (the same seasons, so their shared luck
   * cancels), AND by at least 3% of the best path's worth, so a gap that is
   * certain but trivially small stays quiet. Also raised where the
   * simulator kept no path opening on the book's pick at all. */
  function bookFlag(se, bookPick, wk) {
    if (!bookPick || !se || !se.options.length) return null;
    const top = se.options[0], sim = top.path[wk];
    if (pkey(sim) === pkey(bookPick)) return null;
    const bt = Object.entries(se.by_team || {}).find(([t]) => pkey(t) === pkey(bookPick));
    if (!bt) return { book: bookPick, sim, none: true };
    const g = top.pay - bt[1].pay, s = bt[1].se_vs_best;
    return g > 2 * s && g >= 0.03 * top.pay ? { book: bookPick, sim, gap: g, se: s } : null;
  }
  function bookPickOf(c, id, rows) {
    const p = c.st.picks[id];
    if (p) return { pick: label(c.doc, p.key).replace(' (one path)', ''), banked: true };
    const r = rows.find(x => x.entry.id === id);
    return r && r.best ? { pick: r.best.pick, banked: false } : null;
  }
  function flagText(f, bp) {
    const who = bp && bp.banked ? 'Banked in the book' : 'The book says';
    return f.none
      ? `${who} <b>${esc(f.book)}</b>, the simulator says <b>${esc(f.sim)}</b>; it kept no path opening on ${esc(f.book)}.`
      : `${who} <b>${esc(f.book)}</b>, the simulator says <b>${esc(f.sim)}</b>: <span title="${gapTip(f.gap, f.se)}">the book's pick is behind on the simulator's pricing, by more than two standard errors</span>.`;
  }

  async function simView(c, sel) {
    const { doc, book, st } = c;
    const view = $('#main .simview');
    if (!view) return;
    const d = await simDoc(doc);
    if (!view.isConnected || app.cur !== doc.slug) return;
    if (!d) {
      weekChart(c, sel, null, String(doc.week));
      view.innerHTML = '<div class="note">No simulator file for this contest this week; the book\'s prices are open below.</div>';
      $('#main .bookfold').open = true;
      return;
    }
    const wk = String(doc.week);
    const rows = st.worthNow();
    const ents = d.entries.filter(x => x.options && x.options.length);
    if (!ents.some(x => x.id === sel)) sel = ents[0] ? ents[0].id : sel;
    app.simSel = app.simSel || {};
    if (app.simSel[doc.slug] && ents.some(x => x.id === app.simSel[doc.slug]) && !book.entries.some(e => e.id === sel)) sel = app.simSel[doc.slug];
    const se = ents.find(x => x.id === sel);
    if (!se) { view.innerHTML = '<div class="note">No entry of ours has a path in the simulator.</div>'; return; }
    const bp = bookPickOf(c, se.id, rows);
    const f = outOf(c, se.id) ? null : bookFlag(se, bp && bp.pick, wk);
    weekChart(c, se.id, d, wk);
    view.innerHTML = `${f ? `<div class="flag">${flagText(f, bp)} <a href="#" class="openbook">Open the book</a></div>` : ''}
      <div class="pgrid"></div>
      <details class="sfold"><summary>Alternative paths</summary>${simAlts(d, se)}</details>
      ${d.joint && d.joint.paths && d.joint.paths.length > 1 ? `<details class="sfold"><summary>Our ${d.joint.paths.length} entries priced together</summary>${simJoint(d, se, ftOf())}</details>` : ''}
      <details class="sfold"><summary>How to read this</summary>${simHow(d)}</details>`;
    const ob = $('.openbook', view);
    if (ob) ob.onclick = ev => { ev.preventDefault(); const bf = $('#main .bookfold'); bf.open = true; bf.scrollIntoView(); };
    const W = await simWorlds(doc);
    if (!view.isConnected) return;
    pathGrid($('.pgrid', view), c, d, se, W);
  }
  const ftOf = () => { const FO = focus(); return t => String(t).split('+').map(x => FO.has(x) ? `<span class="focus">${esc(x)}</span>` : esc(x)).join('+'); };

  function simAlts(d, se) {
    const top = se.options[0], ft = ftOf();
    const weeks = Object.keys(top.path).map(Number).sort((a, b) => a - b);
    const rows = se.options.map((o, i) => `<tr><td>${i ? 'alt ' + i : 'best'}</td>
      <td class="path">${weeks.map(w => (o.diverges !== null && w >= o.diverges && i ? '<b>' : '') + ft(o.path[w]) + (o.diverges !== null && w >= o.diverges && i ? '</b>' : '')).join(' ')}</td>
      <td class="num" title="±${money(o.se)}${i ? ' · ' + gapTip(top.pay - o.pay, o.se_vs_best) : ''}">${money(o.pay)}${i ? '<div class="se">' + (tagHtml(top.pay - o.pay, o.se_vs_best) || 'behind') + '</div>' : ''}</td>
      <td class="num">${pct(o.survive)}</td><td class="num">${pct(o.alone)}</td><td class="num">${pct(o.split)}</td></tr>`).join('');
    const one = d.joint && d.joint.paths && d.joint.paths.length === 1 ? simJoint(d, se, ft) : '';
    return `<div class="tablewrap"><table><thead><tr><th></th><th>Path to week 18</th><th class="num">Expected</th><th class="num">To 18</th><th class="num">Alone</th><th class="num">Splits</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${one}${simFocus(se, top, focus())}`;
  }
  function simHow(d) {
    return `<p class="muted small">Every number here is the per-entry simulator's. The field alive at the stand (${d.field_alive.toLocaleString()} entries, ours apart) picks entry by entry by the pick model on the board's own seasons; each path is paid the share of the pot it ends with, split evenly among the last ones standing, chosen on half of the ${d.worlds.toLocaleString()} seasons and priced on the other half. Built ${esc((d.built || '').replace('T', ' ').slice(0, 16))} UTC.</p>
      <p class="muted small">The grid: weeks across, down the side only the teams this entry has not used. Each cell is the team's chance to win that week, or the share of the field the simulator has taking it (the toggle). Under 42% to win is greyed: the simulator never plays it. The column marked <b>pick</b> is the next week to lock: each team in it shows what the entry is worth if it takes that team then, with the best completion of the weeks after, and its chance to be alive after week 18. Tap one to lock it, or tap any week's cell to lock that team in that week, in any order: a locked team comes off every other week, and the pick column moves to the earliest week still open. Tap a locked cell or its chip to free it. Under each team, its average chance to win over the remaining weeks (byes left out) and how many of them it is 70% or better; tap the column's header to sort on it. The strip on top is the locked weeks, the best completion around them and its numbers.</p>
      <p class="muted small">Where the simulator wrote its seasons beside its file, the page re-solves the pick column itself after every lock: each team the entry can take that week at 42% or better, with the best completion of the weeks after it found the way the simulator finds it (the paths most likely to survive, the best of them chosen on half the seasons and priced on the other half). Each cell is that completion's expected payout, its chance to be alive after week 18, and how many of the field are alive with it then, in the seasons it is. The strip carries the top of the column as sorted. Before it re-solves anything the page checks that it finds the simulator's own best path at its price to the cent; where it cannot, or where no seasons were written, the column reads the ${d.entries[0] && d.entries[0].builder ? d.entries[0].builder.length : 200} best paths the simulator kept per entry, and a dash is a team none of them plays after your locks, unpriced rather than bad.</p>
      <p class="muted small"><b>TIE</b> and <b>CLOSE</b>: every gap to the best is read against the standard error of that difference, the two priced on the same seasons. Inside one standard error it is a TIE, between one and two CLOSE, and past two it carries no tag (or reads <b>behind</b>). The simulator's tags are against its own best and the book's against its own. Hold a finger or the pointer on a value to see the raw gap and its standard error.</p>
      <p class="muted small">The book's value-map prices are folded under all this. They show here only as the flag, when the book's pick is not the simulator's and the simulator's best beats it by more than two standard errors and by at least 3% of the best's worth.</p>`;
  }

  /* THE PATH GRID. Locks live in this tab only, per entry. With the
   * run's seasons (W) the pick column is the simulator re-solved after the
   * locks, every team the entry can take priced on its own best completion;
   * without them, or where the page cannot reproduce the run's best path
   * (the check below), it reads the kept paths alone and says so. */
  function pathGrid(el, c, d, se, W) {
    const k0 = c.doc.slug + '|' + se.id;
    app.locks = app.locks || {};
    app.cols = app.cols || {};
    // THE LOCKS (D391), by week: lock[i] the teams week i must hold, set in
    // any order; a locked team comes off every other week
    const lock = app.locks[k0] = app.locks[k0] || {};
    const top = se.options[0];
    const weeks = Object.keys(top.path).map(Number).sort((a, b) => a - b);
    const kwAt = i => W ? W.doc.kw[i] : String(top.path[String(weeks[i])] || '').split('+').length;
    const lk = i => lock[i] || [];
    const full = i => lk(i).length >= kwAt(i);
    const lockKey = () => weeks.map((w, i) => lk(i).slice().sort().join('+')).join(',');
    const fixed = () => weeks.map((w, i) => lk(i).slice());
    const firstOpen = () => { let i = 0; while (i < weeks.length && full(i)) i++; return i; };
    const anyLock = () => weeks.some((w, i) => lk(i).length);
    const wp = d.winprob || {}, own = d.field_ownership || {}, floor = d.floor || 0;
    const ft = ftOf();
    const used = new Set(se.used || []);
    // the page's own check: the unlocked solve must find the run's best path at its price
    let live = !!W;
    if (W) {
      const ck = 'check|' + k0;
      if (app.cols[ck] === undefined) app.cols[ck] = SimEngine.check(W, se).ok;
      live = app.cols[ck];
    }
    // the next column and the best completion, after the locks
    const readout = () => {
      const kk = firstOpen();
      if (live) {
        const key = k0 + '|' + lockKey();
        const col = app.cols[key];
        if (!col) return null;
        const teams = {};
        Object.entries(col.teams).forEach(([t, x]) => { teams[t] = { g: x.p[kk], p: x.p, v: x.pay, se: x.se, s: x.s, f: x.with }; });
        const b = col.best;
        return { teams, best: kk < weeks.length ? null : b ? { p: b.p, v: b.pay, se: b.se, s: b.s, f: b.with } : null };
      }
      const fit = (se.builder || []).filter(x => weeks.every((w, i) => lk(i).every(t => x.p[i].split('+').includes(t))));
      const teams = {};
      if (kk < weeks.length) fit.forEach(x => x.p[kk].split('+').forEach(t => { if (!teams[t] && !lk(kk).includes(t)) teams[t] = { g: x.p[kk], p: x.p, v: x.v, s: x.s, f: null }; }));
      return { teams, best: fit[0] ? { p: fit[0].p, v: fit[0].v, s: fit[0].s, f: null } : null };
    };
    const draw = () => {
      // a pick already in this week stays locked (D395)
      const held = se.locked || [];
      if (held.length) lock[0] = held.concat(lk(0).filter(t => !held.includes(t))).slice(0, kwAt(0));
      const bar = $('.top');
      if (bar) document.documentElement.style.setProperty('--toph', bar.offsetHeight + 'px');
      const mode = app.gridMode || (d.winprob ? 'wp' : 'own');
      const metric = app.gridMetric || 'v';
      const kk = firstOpen(), lw = weeks[kk];
      const ro = readout();
      if (!ro) {
        // solve after the paint, so the tap answers at once
        const want = lockKey(), key = k0 + '|' + want, fx = fixed();
        setTimeout(() => {
          const t0 = performance.now();
          app.cols[key] = SimEngine.column(W, used, fx);
          app.lastSolveMs = Math.round(performance.now() - t0);
          if (el.isConnected && lockKey() === want) draw();
        }, 20);
      }
      const R = ro || { teams: {}, best: null };
      const lockedAt = {};
      weeks.forEach((w, i) => lk(i).forEach(t => { lockedAt[t] = w; }));
      // each team's average win % over the remaining weeks, byes left out,
      // and how many of them it is 70% or better (D391)
      const fwd = {};
      const fwdOf = t => {
        if (fwd[t] === undefined) {
          const ps = weeks.map(w => (wp[w] || {})[t]).filter(x => x !== undefined);
          fwd[t] = ps.length ? { a: ps.reduce((x, y) => x + y, 0) / ps.length, n: ps.filter(x => x >= 0.7).length } : null;
        }
        return fwd[t];
      };
      const all = new Set();
      weeks.forEach(w => { Object.keys(wp[w] || {}).forEach(t => all.add(t)); Object.keys(own[w] || {}).forEach(t => all.add(t)); });
      (se.builder || []).forEach(x => x.p.forEach(g => g.split('+').forEach(t => all.add(t))));
      const mv = x => metric === 's' ? x.s : metric === 'f' ? -(x.f === null ? 1e9 : x.f) : x.v;
      const pool = [...all].filter(t => !used.has(t));
      // THE ROW ORDER IS FROZEN: only a sort tap (a week header, the pick
      // header or a $ / To 18 / Field left button) reorders the rows; a lock,
      // a solve or the Win % / Field % toggle keeps them where they are
      app.sorts = app.sorts || {};
      const so = app.sorts[k0] = app.sorts[k0] || { by: 'm', dir: 1, order: null };
      const sval = (by, t) => {
        if (by === 'm') { const x = R.teams[t]; return x ? mv(x) : null; }
        if (by === 'a') { const f = fwdOf(t); return f ? f.a : null; }
        const w = +by.slice(1);
        if (lockedAt[t] !== undefined && w !== lockedAt[t]) return null;
        if (lockedAt[t] === w) return Infinity;
        if (mode === 'wp') { const p = (wp[w] || {})[t]; return p === undefined ? null : p; }
        return (own[w] || {})[t] || 0;
      };
      const fallback = pool.slice().sort((a, b) => ((wp[lw] || {})[b] || 0) - ((wp[lw] || {})[a] || 0) || a.localeCompare(b));
      if (!so.order && (so.by !== 'm' || ro)) {
        const from = so.prev || fallback;
        so.order = from.slice().sort((a, b) => {
          const va = sval(so.by, a), vb = sval(so.by, b);
          if (va === null || vb === null) return va === null ? (vb === null ? 0 : 1) : -1;
          return so.dir * (vb - va);
        });
      }
      const shown = so.order || fallback;
      const teams = shown.filter(t => pool.includes(t)).concat(pool.filter(t => !shown.includes(t)));
      const tapSort = by => {
        so.dir = so.by === by && so.order ? -so.dir : 1;
        so.by = by; so.prev = teams; so.order = null;
        draw();
      };
      const arrow = by => so.by === by ? (so.dir === 1 ? ' ▼' : ' ▲') : '';
      const base = (w, t) => {
        if (mode === 'wp') {
          const p = (wp[w] || {})[t];
          const won = ((d.done || {})[w] || {})[t];
          return won !== undefined ? [won ? 'won' : 'lost', 'bye'] : p === undefined ? ['bye', 'bye'] : [Math.round(100 * p), p < floor ? 'lo' : ''];
        }
        const v = (own[w] || {})[t];
        return [v === undefined ? '0' : v >= 10 ? v.toFixed(0) : v.toFixed(1), !v ? 'lo' : ''];
      };
      // the opponent under the number (D390): '@CHI' on the road, 'vs CHI' at home
      const opl = (w, t) => { const o = ((d.opp || {})[w] || {})[t]; return o ? `<span class="op">${o[0] === '@' ? esc(o) : 'vs ' + esc(o)}</span>` : ''; };
      const fnum = f => f === null || f === undefined ? '' : f.toFixed(f >= 10 ? 0 : 1);
      const cell = (w, t, i) => {
        if (lockedAt[t] === w) return `<td class="lk" data-unlock="${i}|${esc(t)}">${base(w, t)[0]}${opl(w, t)}</td>`;
        if (lockedAt[t] !== undefined) return '<td class="gone">·</td>';
        const [v, cls] = base(w, t);
        if (i === kk) {
          const x = R.teams[t];
          if (!ro) return `<td class="live busy"><span class="lv">…</span><span class="lb">${v}</span></td>`;
          if (!x) return `<td class="live none"><span class="lv">—</span><span class="lb">${v}</span></td>`;
          const pair = x.g.includes('+') ? '<span class="lb">+' + esc(x.g.split('+').filter(y => y !== t).join('')) + '</span>' : '';
          const main = metric === 's' ? pct(x.s) : metric === 'f' ? fnum(x.f) + ' left' : money(x.v);
          const sub = [metric === 'v' ? '' : money(x.v), metric === 's' ? '' : pct(x.s), metric === 'f' || x.f === null ? '' : fnum(x.f) + ' left'].filter(Boolean).join(' · ');
          return `<td class="live has" data-g="${esc(x.g)}"><span class="lv">${main}</span><span class="lb">${sub}</span>${pair}</td>`;
        }
        return plain(w, t, i, v, cls);
      };
      // a plain week cell; one the entry could take there is a lock tap (D391)
      const canLock = (w, t, i) => (wp[w] || {})[t] >= floor && (!full(i) || kwAt(i) === 1);
      const plain = (w, t, i, v, cls) => canLock(w, t, i)
        ? `<td class="${cls} tap${full(i) ? ' past' : ''}" data-lock="${i}|${esc(t)}">${v}${opl(w, t)}</td>`
        : `<td class="${cls}${full(i) ? ' past' : ''}">${v}${opl(w, t)}</td>`;
      // the pick week's own win % or field %, beside the money
      const side = (w, t) => {
        if (lockedAt[t] !== undefined) return '<td class="gone">·</td>';
        const [v, cls] = base(w, t);
        return plain(w, t, kk, v, cls);
      };
      // the strip carries the top of the pick column by its metric
      const lead = Object.keys(R.teams).sort((a, b) => mv(R.teams[b]) - mv(R.teams[a]))[0];
      const best = lead && R.teams[lead].p ? R.teams[lead] : R.best;
      const locked = weeks.map((w, i) => i).filter(i => lk(i).length);
      const strip = `<div class="strip">
        <div class="slock">${locked.length ? locked.map(i => `<button class="lchip" data-unweek="${i}">wk ${weeks[i]} <b>${ft(lk(i).join('+'))}</b></button>`).join('<span class="arr">·</span>') : '<span class="muted small">Nothing locked. Tap a team in the <b>pick</b> column, or any week\'s cell.</span>'}</div>
        ${best ? `<div class="sbest"><span class="muted small">${locked.length ? 'Best completion' : 'Best path'}</span> <span class="path">${best.p.map((g, i) => full(i) ? ft(g) : '<b>' + ft(g) + '</b>').join(' ')}</span></div>
          <div class="snum"><span${best.se ? ` title="±$${gap(best.se)}"` : ''}><b>${money(best.v)}</b> expected</span><span><b>${pct(best.s)}</b> alive after week 18</span>${best.f !== null ? `<span><b>${fnum(best.f)}</b> of the field alive with you</span>` : ''}</div>` : !ro ? '<div class="muted small">Pricing every team after these locks…</div>' : '<div class="muted small"><b>No path goes through these locks.</b> Tap a locked cell or chip to free it.</div>'}
        ${vsBest(best, locked)}
        <div class="sbtn">${locked.length ? '<button class="btn small ghost gback">Back a week</button> <button class="btn small ghost gclear">Clear</button>' : ''} ${bankHtml(full(0) ? lk(0).join('+') : '')}</div></div>`;
      const nLive = Object.keys(R.teams).length;
      const open = kk < weeks.length ? pool.filter(t => lockedAt[t] === undefined && (wp[lw] || {})[t] >= floor).length : 0;
      const foot = kk >= weeks.length ? 'Every week is locked.'
        : live ? `Week ${lw}: every team the entry can take at 42% or better is priced on its own best completion, re-solved here on the simulator's ${W.n.toLocaleString()} seasons${app.lastSolveMs ? ' (' + app.lastSolveMs + ' ms)' : ''}.`
        : `Week ${lw}: ${nLive} team${nLive === 1 ? '' : 's'} priced by the simulator's kept paths${open > nLive ? `; ${open - nLive} other${open - nLive === 1 ? '' : 's'} at 42% or better show a dash, unpriced after these locks` : ''}.${W && !live ? ' <b>The page could not reproduce the simulator\'s best path for this entry, so it is not re-solving it.</b>' : ''}`;
      el.innerHTML = strip + `
        <div class="gctl"><span class="seg">${d.winprob ? `<button data-mode="wp" class="${mode === 'wp' ? 'on' : ''}">Win %</button>` : ''}<button data-mode="own" class="${mode === 'own' ? 'on' : ''}">Field %</button></span>
          <span class="seg"><span class="muted small">sort pick by</span><button data-metric="v" class="${metric === 'v' ? 'on' : ''}">$</button><button data-metric="s" class="${metric === 's' ? 'on' : ''}">To 18</button>${live ? `<button data-metric="f" class="${metric === 'f' ? 'on' : ''}">Field left</button>` : ''}</span></div>
        <div class="gwrap"><table class="pg"><thead><tr><th class="${so.by === 'a' ? 'sorted' : ''}" data-sort="a">avg<br>win${arrow('a')}</th>${weeks.map((w, i) => i === kk
          ? `<th class="live${so.by === 'm' ? ' sorted' : ''}" data-sort="m">pick<br>wk ${w}${arrow('m')}</th><th class="${so.by === 'w' + w ? 'sorted' : ''}" data-sort="w${w}">wk ${w}${arrow('w' + w)}</th>`
          : `<th class="${so.by === 'w' + w ? 'sorted' : ''}" data-sort="w${w}">wk ${w}${arrow('w' + w)}</th>`).join('')}</tr></thead>
        <tbody>${teams.map(t => { const f = fwdOf(t);
          return `<tr><th>${ft(t)}${f ? `<span class="op">${Math.round(100 * f.a)}${f.n ? ' · ' + f.n + '×70' : ''}</span>` : ''}</th>${weeks.map((w, i) => (i === kk ? cell(w, t, i) + side(w, t) : cell(w, t, i))).join('')}</tr>`; }).join('')}</tbody></table></div>
        <div class="muted small">${foot}</div>`;
      el.querySelectorAll('.seg [data-mode]').forEach(b => b.onclick = () => { app.gridMode = b.dataset.mode; draw(); });
      el.querySelectorAll('.seg [data-metric]').forEach(b => b.onclick = () => { if (b.dataset.metric !== metric) so.by = ''; app.gridMetric = b.dataset.metric; tapSort('m'); });
      el.querySelectorAll('thead [data-sort]').forEach(b => b.onclick = () => tapSort(b.dataset.sort));
      el.querySelectorAll('td.live.has').forEach(td => td.onclick = () => { lock[kk] = td.dataset.g.split('+'); draw(); });
      el.querySelectorAll('td[data-lock]').forEach(td => td.onclick = () => {
        const [i, t] = td.dataset.lock.split('|');
        lock[i] = full(+i) ? [t] : lk(+i).concat(t);
        draw();
      });
      el.querySelectorAll('td[data-unlock]').forEach(td => td.onclick = () => {
        const [i, t] = td.dataset.unlock.split('|');
        lock[i] = lk(+i).filter(x => x !== t); if (!lock[i].length) delete lock[i];
        draw();
      });
      el.querySelectorAll('[data-unweek]').forEach(b => b.onclick = () => { delete lock[b.dataset.unweek]; draw(); });
      const gb = $('.gback', el); if (gb) gb.onclick = () => { delete lock[Math.max(...locked)]; draw(); };
      const gc = $('.gclear', el); if (gc) gc.onclick = () => { Object.keys(lock).forEach(i => delete lock[i]); draw(); };
      const bb = $('.gbank', el);
      if (bb) bb.onclick = () => { const b = bookBtn(lk(0).join('+')); if (b) b.click(); };
    };
    // THE LOCKED PATH AGAINST THE UNLOCKED BEST (D392), on every season with
    // the paired standard error; a gap under two of them is a coin flip
    const vsBest = (b, locked) => {
      if (!live || !locked.length || !b || !b.p || b.p.length !== weeks.length) return '';
      const ub = weeks.map(w => top.path[String(w)]);
      if (b.p.every((g, i) => pkey(g) === pkey(ub[i]))) return '<div class="vsb muted small">vs best: the same path</div>';
      const key = 'vs|' + k0 + '|' + b.p.join(',');
      const r = app.cols[key] = app.cols[key] || SimEngine.paired(W, b.p, ub);
      const z = r.se > 0 ? r.d / r.se : 0;
      const word = z >= 2 ? 'better' : z <= -2 ? 'behind' : Math.abs(z) < 1 ? 'TIE' : 'CLOSE';
      return `<div class="vsb small" title="${r.d >= 0 ? '+' : '−'}${money(Math.abs(r.d))} ± ${money(r.se)}">vs best: <b>${word}</b> <span class="muted">on all ${W.n.toLocaleString()} seasons</span></div>`;
    };
    // the book's own bank button for this week's pick, rendered in the fold
    const bookBtn = g => g ? [...document.querySelectorAll('#main .detail [data-bank^="t:"]')]
      .find(b => pkey(b.dataset.bank.slice(2)) === pkey(g)) : null;
    const bankHtml = g => {
      if (!g || outOf(c, se.id)) return '';
      const cur = c.st.picks[se.id];
      if (cur && pkey(label(c.doc, cur.key)) === pkey(g)) return `<span class="muted small">${esc(g)} is banked for week ${weeks[0]}.</span>`;
      return bookBtn(g) ? `<button class="btn small gbank">Bank ${esc(g)} for week ${weeks[0]}</button>`
        : `<span class="muted small">${esc(g)} is not one of the book's options for this entry, so it cannot be banked here.</span>`;
    };
    draw();
  }

  /* OUR ENTRIES PRICED TOGETHER (D381): the contest's joint solve, our whole
   * book as one unit on the same seasons, the headline; this entry's path in
   * it beside its best alone. */
  function simJoint(d, e, ft) {
    const j = d.joint;
    if (!j || !j.paths || !j.paths.length) return '';
    const me = j.paths.find(x => x.id === e.id);
    const wk = String(d.week);
    if (j.paths.length === 1)
      return `<div class="joint small">Our only entry here: priced together is the same as alone, <span title="±${money(j.se)}">${money(j.pay)}</span>; survives to week 18 in ${pct(me ? me.survive : j.any_survive)} of seasons.</div>`;
    const split = Object.entries(j.this_week).map(([t, n]) => ft(t) + (n > 1 ? '×' + n : '')).join(', ');
    return `<div class="joint"><b title="±${money(j.se)}">Our ${j.paths.length} entries priced together: ${money(j.pay)}</b>, paid in ${pct(j.p_paid)} of seasons, any of them alive at week 18 in ${pct(j.any_survive)}.
      <div class="small">One at a time they sum to ${money(j.sum_alone)}, which counts the pot we would split with ourselves; the same picks priced together are ${money(j.alone_pay)}, and the joint split <span title="${j.gain >= 0 ? '+' : '−'}${money(Math.abs(j.gain))} ± ${money(j.gain_se)}">${closeTag(j.gain, j.gain_se) === 'TIE' || !(Math.abs(j.gain) > 0) ? 'is a TIE with them' : (j.gain >= 0 ? 'adds ' : 'loses ') + money(Math.abs(j.gain))}</span>. This week's split: ${split}.</div>
      ${me ? `<div class="small">This entry in it: <span class="path">${Object.values(me.path).map(ft).join(' ')}</span> · survives to 18 in ${pct(me.survive)}${me.same_as_alone ? ' (its own best path)' : ' (<b>moved from its own best</b> so our entries do not all ride the same teams)'}</div>` : ''}
      ${j.paths.length >= 3 ? simPack(d, j, ft, wk) : ''}</div>`;
  }

  /* THE PACK (D382): every one of our entries in the contest, its pick this
   * week in the joint split, its chance to reach week 18, what it is worth
   * on its own best path and how many teams it has spent; the teams our
   * entries take this week, with no cap, and whether any two of ours are on
   * opposite sides of a game (never). */
  function simPack(d, j, ft, wk) {
    const by = {};
    d.entries.forEach(x => { by[x.id] = x; });
    const rows = j.paths.map(x => {
      const e = by[x.id] || {};
      const own = e.options && e.options[0] ? e.options[0].pay : null;
      return `<tr><td>${esc(x.entry || '')}</td><td>${ft(x.path[wk])}</td><td class="num">${pct(x.survive)}</td>
        <td class="num">${own !== null ? money(own) : '—'}</td><td class="num">${(e.used || []).length}</td></tr>`;
    }).join('');
    const tm = Object.entries(j.this_week_teams || {}).map(([t, n]) => ft(t) + ' ×' + n).join(' · ');
    return `<div class="small" style="margin-top:6px"><b>This week across our ${j.paths.length}:</b> ${tm}${j.clash_free === false ? ' · <span class="sdiff">two of ours are on opposite sides of a game</span>' : ' · no two of ours on opposite sides of a game'}</div>
      <div class="tablewrap"><table><thead><tr><th>Entry</th><th>Week ${esc(wk)} in the split</th><th class="num">To 18</th><th class="num">Own best alone</th><th class="num">Teams spent</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted small">Own best alone is what the entry's inventory is worth on its own best path, the higher the more it has left to protect. The split is solved for the whole pack; no cap on how many share a team.</p>`;
  }

  /* FOCUS TEAMS (D381): never a filter. Where a focus team opens a path, its
   * cost against the best; where a team outside the focus is within a
   * standard error of the best, a marker. */
  function simFocus(se, top, FO) {
    if (!FO.size) return '';
    const bt = Object.entries(se.by_team || {});
    const has = t => bt.filter(([k]) => k.split('+').includes(t));
    const f = [...FO].map(t => {
      const r = has(t).sort((a, b) => b[1].pay - a[1].pay)[0];
      return r ? `<span class="focus">${esc(t)}</span> ${r[1].pay >= top.pay - 1e-6 ? 'is the best' : '<span title="' + gapTip(top.pay - r[1].pay, r[1].se_vs_best) + '">' + (closeTag(top.pay - r[1].pay, r[1].se_vs_best) || 'behind') + '</span>'}`
        : `<span class="focus">${esc(t)}</span> opens no path here`;
    }).join(' · ');
    const like = bt.filter(([k, v]) => !k.split('+').some(x => FO.has(x)) && top.pay - v.pay <= Math.max(v.se_vs_best, 1e-6))
      .sort((a, b) => b[1].pay - a[1].pay).slice(0, 3).map(([k]) => esc(k));
    return `<div class="small">Focus: ${f}${like.length ? ` · <span class="likethis">numbers like this</span> outside your focus: ${like.join(', ')}` : ''}</div>`;
  }

  function act(c, what) {
    const { st, doc } = c;
    const sec = $('#main .contest');
    if (what === 'autofill') {
      const before = new Set(st.order);
      for (;;) {
        const r = st.worthNow()[0];
        if (!r || !r.best) break;
        c.vals = c.vals || {}; c.vals[r.entry.id] = r.best.mean;
        st.bank(r.entry.id, r.best.key);
      }
      c.history.push({ autofill: st.order.filter(x => !before.has(x)) });
      save(c); paint(c);
    } else if (what === 'undo') {
      const h = c.history.pop();
      if (!h) return;
      if (h.autofill) h.autofill.forEach(id => st.unbank(id));
      else if (h.prev === undefined) st.unbank(h.id);
      else st.bank(h.id, h.prev);
      save(c); paint(c);
    } else if (what === 'reset') {
      if (!confirm('Clear every pick in ' + doc.name + '?')) return;
      [...st.order].forEach(id => st.unbank(id));
      c.history = []; c.vals = {};
      save(c); paint(c);
    } else if (what === 'check') {
      const out = $('.checkout', sec);
      const sw = st.check(2);
      out.innerHTML = `<div class="sugg"><b>Check my book:</b> ${sw.length ? '' : 'no single swap improves the book by more than two standard errors.'}
        ${sw.map((s, i) => { const e = c.book.entries.find(x => x.id === s.entry);
          return `<div>${esc(e.name)}: ${esc(label(doc, s.from))} → <b>${esc(label(doc, s.to))}</b>
            adds ${money(s.gain)} ± ${gap(s.se)} <button class="btn small" data-sw="${i}">Apply</button></div>`; }).join('')}</div>`;
      out.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => {
        const s = sw[+b.dataset.sw];
        c.history.push({ id: s.entry, prev: s.from });
        c.vals = c.vals || {}; c.vals[s.entry] = (c.vals[s.entry] || 0) + s.gain;
        st.bank(s.entry, s.to); save(c); out.innerHTML = ''; paint(c);
      });
    }
  }

  /* ---- THE PORTFOLIO ACROSS CONTESTS (D328) ----
   * Every contest of the week loaded with its saved picks, and where their
   * worlds are the same NFL seasons (the same game_seed, D327) the books
   * added world by world: what the whole portfolio is worth in each
   * simulated season, not only on average. A book on 12,800 worlds and one
   * on 25,600 share their first 12,800 (each world carries its own seed off
   * the game seed, so the smaller set is the larger one's first half), and
   * the books are added over the worlds they share. */
  async function portfolioContext() {
    if (app.port && app.port.week === app.week) return app.port;
    const rows = weekRows(), list = [];
    for (const r of rows) {
      const key = app.week + '/' + r.slug;
      if (!app.docs[key]) {
        try {
          const doc = await (await fetch('data/' + r.file, { cache: 'no-cache' })).json();
          const book = new E.Book(doc, resFor(doc));
          app.docs[key] = { doc, book, st: new E.State(book), history: [], stale: [] };
          restore(app.docs[key]);
        } catch (e) { continue; }
      }
      list.push({ r, c: app.docs[key] });
    }
    const seeds = new Set(list.map(x => x.c.doc.game_seed));
    const aligned = list.length > 0 && seeds.size === 1 && !seeds.has(undefined) && !seeds.has(null);
    const port = { week: app.week, list, aligned, eq: {} };
    if (aligned) {
      const N = Math.min(...list.map(x => x.c.book.N)), total = new Float64Array(N);
      list.forEach(({ r, c }) => { const e = c.st.equity(); port.eq[r.slug] = e; for (let n = 0; n < N; n++) total[n] += e[n]; });
      port.total = total; port.N = N;
    }
    app.port = port;
    return port;
  }

  const guardKey = () => 'sb:guard';

  /* ---- WHAT SPREADING OUT COSTS (D340) ----
   * For each cap on the share of the portfolio's expected dollars one team
   * may carry, the cheapest moves that bring every team under it: while a
   * team is over, the entry on it whose best option on a team still under
   * the cap costs least in its own book moves there. The moves are made on
   * the live books, the whole portfolio is read again season by season, and
   * the books are put back as they were; only Use this keeps them. The
   * order of the moves is read off each entry's options the first time it
   * is looked at; the cost and the worst tenth are the portfolio's own. */
  const CAPS = [60, 50, 40, 30];
  function capTable(port) {
    const box = $('#captable');
    const N = port.N, list = port.list.map(x => x.c);
    const avg = T => { let s = 0; for (let n = 0; n < N; n++) s += T[n]; return s / N; };
    const totalNow = () => {
      const T = new Float64Array(N);
      list.forEach(c => { const e = c.st.equity(); for (let n = 0; n < N; n++) T[n] += e[n]; });
      return T;
    };
    // per contest, its book's mean and its mean without each team it holds;
    // a move re-reads only the contest it was made in
    const read = new Map();
    const refresh = c => {
      const ts = new Set();
      Object.values(c.st.picks).forEach(t => t.pick.split('+').forEach(x => ts.add(x)));
      const without = {};
      ts.forEach(t => without[t] = avg(c.st.equityWithout(t)));
      read.set(c, { mean: avg(c.st.equity()), without });
    };
    list.forEach(refresh);
    const carries = () => {
      let mean = 0; const d = {};
      read.forEach(r => { mean += r.mean; Object.entries(r.without).forEach(([t, w]) => d[t] = (d[t] || 0) + r.mean - w); });
      return Object.entries(d).map(([t, x]) => [t, mean > 0 ? 100 * x / mean : 0]).sort((a, b) => b[1] - a[1]);
    };
    // the books as they stand, to put back
    const keep = list.map(c => ({ c, picks: Object.fromEntries(Object.entries(c.st.picks).map(([id, t]) => [id, t.key])),
      order: c.st.order.slice() }));
    const T0 = totalNow(), mean0 = avg(T0), tail0 = E.tail(T0, 0.1);
    // an entry's options, shared by every entry of its burned set on the same pick
    const opts = new Map();
    const optionsOf = (c, id) => {
      const k = c.doc.slug + '/' + c.book.groupOf[id] + '/' + c.st.picks[id].key;
      if (!opts.has(k)) opts.set(k, c.st.options(id));
      return opts.get(k);
    };
    const moved = new Map(), rows = [];
    let car = carries();
    const top0 = car[0];
    for (const cap of CAPS) {
      for (;;) {
        const over = car.filter(([, x]) => x > cap);
        if (!over.length) break;
        const full = new Set(car.filter(([, x]) => x >= cap).map(([t]) => t));
        let best = null;
        over.forEach(([t]) => list.forEach(c => Object.keys(c.st.picks).forEach(id => {
          const cur = c.st.picks[id];
          // each entry moves once, and only off a team, never off a path
          if (moved.has(c.doc.slug + '/' + id) || !cur.key.startsWith('t:') || !cur.pick.split('+').includes(t)) return;
          const os = optionsOf(c, id), now = os.find(o => o.key === cur.key);
          const alt = os.find(o => o.key !== cur.key && !o.pick.split('+').some(x => full.has(x)));
          if (!now || !alt) return;
          const cost = now.mean - alt.mean;
          if (!best || cost < best.cost) best = { c, id, from: cur.pick, to: alt.pick, key: alt.key, val: alt.mean, cost };
        })));
        if (!best) break;
        best.c.st.bank(best.id, best.key);
        moved.set(best.c.doc.slug + '/' + best.id, best);
        refresh(best.c);
        car = carries();
      }
      const T = totalNow(), top = car[0];
      rows.push({ cap, moves: [...moved.values()], cost: mean0 - avg(T), tail: E.tail(T, 0.1),
        top: top ? top[0] + ' ' + top[1].toFixed(0) + '%' : '', ok: !top || top[1] <= cap + 0.5 });
    }
    // put every book back as it was
    keep.forEach(({ c, picks, order }) => {
      Object.entries(picks).forEach(([id, key]) => { if (c.st.picks[id].key !== key) c.st.bank(id, key); });
      c.st.order = order;
    });
    const name = (c, id) => (c.book.entries.find(e => e.id === id) || {}).name || id;
    box.innerHTML = `<p class="muted small">Each row caps the share of the portfolio's expected dollars any one team may carry and makes the cheapest moves that get every team under it, each entry moved to its best option on a team still under the cap. Cost is what the portfolio gives up on average, the worst tenth what it keeps in its worst 10% of seasons. Read down to where the cost stops being worth what it buys.</p>
      <div class="tablewrap"><table><thead><tr><th>Cap</th><th class="num">Entries moved</th><th class="num">Costs</th><th class="num">Worst 10%</th><th>Most on one team</th><th></th></tr></thead><tbody>
      <tr><td>as banked</td><td class="num">0</td><td class="num">—</td><td class="num">${money(tail0)}</td><td>${top0 ? esc(top0[0]) + ' ' + top0[1].toFixed(0) + '%' : ''}</td><td></td></tr>
      ${rows.map((r, i) => (r.n = r.moves.length, `<tr><td>${r.cap}%</td><td class="num">${r.n}</td>
        <td class="num">${r.n ? (r.cost >= 0 ? money(r.cost) : 'gains ' + money(-r.cost)) : '—'}</td>
        <td class="num">${money(r.tail)}</td><td>${esc(r.top)}${r.ok ? '' : ' <span class="muted">(as low as moves go)</span>'}</td>
        <td>${r.n ? `<button class="btn small" data-cap="${i}">Use this</button>` : ''}</td></tr>
        ${r.n ? `<tr><td colspan="6" class="small"><details><summary class="muted">the ${r.n} entr${r.n === 1 ? 'y' : 'ies'} moved</summary>${r.moves.map(m => `${esc(m.c.doc.name)} · ${esc(name(m.c, m.id))}: ${esc(m.from)} → <b>${esc(m.to)}</b>`).join('<br>')}</details></td></tr>` : ''}`)).join('')}
      </tbody></table></div>`;
    box.querySelectorAll('[data-cap]').forEach(b => b.onclick = () => {
      const r = rows[+b.dataset.cap], touched = new Set();
      r.moves.forEach(m => {
        m.c.history.push({ id: m.id, prev: m.c.st.picks[m.id] ? m.c.st.picks[m.id].key : undefined });
        m.c.vals = m.c.vals || {}; m.c.vals[m.id] = m.val;
        m.c.st.bank(m.id, m.key); touched.add(m.c);
      });
      touched.forEach(c => save(c));
      renderPortfolio();
    });
  }

  /* ---- CHECK THE PORTFOLIO (D359) ----
   * Every single pick change across every contest, each read season by
   * season on the whole portfolio: the change in its expected dollars, the
   * standard error of that change (paired over the same seasons, so the
   * luck both picks share cancels), and its worst 10% of seasons. A change
   * is listed only where it raises the expected dollars by more than two
   * standard errors and does not lower the worst tenth; the best first.
   * Entries of one burned set on the same pick price alike, so each such
   * change is tried once and offered on one entry. Reads the books, moves
   * nothing; Apply makes the one change and the page reads everything again. */
  const PCHECK_ALTS = 4;     // the best few options of each entry are tried
  function portfolioCheck(port) {
    const box = $('#pcheck');
    if (!box) return;
    const N = port.N, list = port.list.map(x => x.c);
    const eq = new Map(list.map(c => [c, c.st.equity()]));
    const T0 = new Float64Array(N);
    eq.forEach(e => { for (let n = 0; n < N; n++) T0[n] += e[n]; });
    const tail0 = E.tail(T0, 0.1);
    const seen = new Set(), found = [];
    const T = new Float64Array(N);
    list.forEach(c => Object.keys(c.st.picks).forEach(id => {
      const cur = c.st.picks[id];
      const opts = c.st.options(id).filter(o => o.key !== cur.key).slice(0, PCHECK_ALTS);
      opts.forEach(o => {
        const k = c.doc.slug + '/' + c.book.groupOf[id] + '/' + cur.key + '>' + o.key;
        if (seen.has(k)) return;
        seen.add(k);
        const e0 = eq.get(c), e1 = c.st.equityIf(id, o.key);
        let s = 0, ss = 0;
        for (let n = 0; n < N; n++) { const d = e1[n] - e0[n]; s += d; ss += d * d; T[n] = T0[n] + d; }
        const gain = s / N, se = Math.sqrt(Math.max(0, ss / N - gain * gain) / N);
        if (!(gain > 2 * se) || gain <= 0) return;
        const tail = E.tail(T, 0.1);
        if (tail < tail0) return;
        found.push({ c, id, from: cur.pick, to: o.pick, key: o.key, val: o.mean, gain, se, tail });
      });
    }));
    found.sort((a, b) => b.gain - a.gain);
    const name = (c, id) => (c.book.entries.find(e => e.id === id) || {}).name || id;
    const top = found.slice(0, 10);
    box.innerHTML = `<p class="muted small">Every single pick change across every contest, read season by season on the whole portfolio. Listed only where it raises the expected dollars by more than two standard errors and keeps the worst 10% of seasons at least where it is (${money(tail0)} now), best first. Apply one and the list is worked out again.</p>` +
      (top.length ? `<div class="tablewrap"><table><thead><tr><th>Entry</th><th>Change</th><th class="num">Adds</th><th class="num">Worst 10%</th><th></th></tr></thead><tbody>
        ${top.map((m, i) => `<tr><td>${esc(m.c.doc.name)} · ${esc(name(m.c, m.id))}</td><td>${esc(m.from)} → <b>${esc(m.to)}</b></td>
          <td class="num">${money(m.gain)} ± ${gap(m.se)}</td><td class="num">${money(m.tail)}</td>
          <td><button class="btn small" data-pc="${i}">Apply</button></td></tr>`).join('')}</tbody></table></div>`
        : `<p class="small">No single change raises the portfolio's expected dollars by more than two standard errors without lowering its worst 10% of seasons. The book is where it should be.</p>`);
    box.querySelectorAll('[data-pc]').forEach(b => b.onclick = () => {
      const m = top[+b.dataset.pc];
      m.c.history.push({ id: m.id, prev: m.c.st.picks[m.id] ? m.c.st.picks[m.id].key : undefined });
      m.c.vals = m.c.vals || {}; m.c.vals[m.id] = m.val;
      m.c.st.bank(m.id, m.key); save(m.c);
      renderPortfolio();
    });
  }

  /* ---- the portfolio page and the cheat sheet ---- */
  /* THE UPSET LEANS (D362): every matchup of the week, each side with the
   * categories it leans toward losing by, in words. Context, not a signal:
   * the line already prices them; they matter when late news hits one. */
  /* ---- the planner (D370): one entry left, the rest of its season mapped by hand ----
   * Every team the entry can still pick, every remaining week, our win
   * probability or our projected share of entries in each cell. A click puts
   * the team in that week's slot; it greys out everywhere else. The plan is
   * kept in this browser, one per contest and stand. */
  const planKey = r => 'sb:plan:' + r.season + '-' + r.week + '-' + r.slug;
  async function renderPlan(slug) {
    const row = planRows().find(r => r.slug === slug);
    let d = app.planDocs[row.file];
    if (!d) {
      $('#main').innerHTML = '<p class="muted pad">Loading the planner…</p>';
      try { d = app.planDocs[row.file] = await (await fetch('data/plan/' + row.file, { cache: 'no-cache' })).json(); }
      catch (e) { $('#main').innerHTML = '<p class="pad">The planner did not load.</p>'; return; }
      if (app.cur !== 'plan-' + slug) return;
    }
    const saved = lsGet(planKey(row)) || {};
    const picks = {};
    for (const w of d.weeks) picks[w] = (saved.picks && saved.picks[w] || []).filter(t => d.cells[w][t]);
    const usedIn = t => d.weeks.find(w => picks[w].includes(t));
    const save = () => lsSet(planKey(row), { picks });
    const mode = app.planMode;
    // the cell's shade: win odds green from a coin flip up, the share of entries red
    const shade = c => mode === 'p'
      ? `rgba(26,160,60,${Math.max(0, Math.min(1, (c.p - 0.5) / 0.4)).toFixed(2)})`
      : `rgba(220,60,60,${Math.max(0, Math.min(1, c.own / 40)).toFixed(2)})`;
    const val = c => mode === 'p' ? Math.round(100 * c.p) + '%' : (c.own < 1 && c.own > 0 ? '<1' : Math.round(c.own)) + '%';
    const opp = c => (c.at ? '@' : '') + c.opp;
    // survive the week on its picks; survive the season through it while every week so far is filled
    let run = 1, open = false;
    const surv = d.weeks.map(w => {
      const ps = picks[w].map(t => d.cells[w][t].p);
      const wk = ps.length === d.k[w] ? ps.reduce((a, b) => a * b, 1) : null;
      if (wk === null) open = true; else if (!open) run *= wk;
      return { wk, season: wk === null || open ? null : run };
    });
    const head = d.weeks.map(w => `<th class="num">${w}${d.k[w] > 1 ? ' <span class="muted">×' + d.k[w] + '</span>' : ''}</th>`).join('');
    // THE SORT: a week's header sorts the teams on that week by the number the
    // toggle shows, highest first, and again to flip it; byes always last. The
    // order is held on the number it was sorted by, so switching the toggle
    // keeps the rows where they are until a header is clicked again
    const so = app.planSort || { w: String(d.weeks[0]), desc: true, by: 'p' };
    const key = c => (c ? (so.by === 'p' ? c.p : c.own) : null);
    const teams = d.teams.slice().sort((a, b) => {
      if (so.w === 'team') return so.desc ? b.localeCompare(a) : a.localeCompare(b);
      const ka = key(d.cells[so.w] && d.cells[so.w][a]), kb = key(d.cells[so.w] && d.cells[so.w][b]);
      if (ka === null || kb === null) return (ka === null) - (kb === null) || a.localeCompare(b);
      return (so.desc ? kb - ka : ka - kb) || a.localeCompare(b);
    });
    const arrow = w => (so.w === w ? (so.desc ? ' ▼' : ' ▲')
      + (w !== 'team' && so.by !== mode ? `<span class="muted small"> ${so.by === 'p' ? 'win' : 'own'}</span>` : '') : '');
    const ghead = `<th class="srt" data-sort="team" title="Sort by team">Team${arrow('team')}</th>` + d.weeks.map(w =>
      `<th class="num srt" data-sort="${w}" title="Sort by week ${w} ${mode === 'p' ? 'win odds' : 'projected ownership'}">${w}${d.k[w] > 1 ? ' <span class="muted">×' + d.k[w] + '</span>' : ''}${arrow(String(w))}</th>`).join('');
    const body = teams.map(t => `<tr><th>${esc(t)}</th>` + d.weeks.map(w => {
      const c = d.cells[w][t];
      if (!c) return '<td class="pc bye">bye</td>';
      const on = picks[w].includes(t), u = usedIn(t);
      const cls = on ? 'pc on' : (u !== undefined ? 'pc used' : 'pc');
      return `<td class="${cls}" data-w="${w}" data-t="${t}" style="${on || u !== undefined ? '' : 'background:' + shade(c)}"`
        + ` title="${esc(t)} ${esc(opp(c))}, week ${w}: win ${Math.round(100 * c.p)}%, projected ${c.own.toFixed(1)}% of entries${u !== undefined && !on ? ', planned for week ' + u : ''}">`
        + `<b>${val(c)}</b><span>${esc(opp(c))}</span></td>`;
    }).join('') + '</tr>').join('');
    $('#main').innerHTML = `<section class="contest plan">
      <h1>${esc(d.name)} planner</h1>
      <div class="meta muted">${esc(d.entry)}, the one entry left · used ${esc(d.burned.join(' ')) || 'nothing yet'} · weeks ${d.weeks[0]} to ${d.weeks[d.weeks.length - 1]} off the board the book is priced on</div>
      <div class="tablewrap"><table class="ptop"><thead><tr><th></th>${head}</tr></thead><tbody>
        <tr><th>Pick</th>${d.weeks.map(w => `<td class="num">${picks[w].length ? picks[w].map(t => `<b class="pk" data-w="${w}" data-t="${t}" title="Remove">${esc(t)}</b>`).join(' ') : '<span class="muted">—</span>'}</td>`).join('')}</tr>
        <tr><th>Survive week</th>${surv.map(s => `<td class="num">${s.wk === null ? '' : pct(s.wk)}</td>`).join('')}</tr>
        <tr><th>Survive season</th>${surv.map(s => `<td class="num">${s.season === null ? '' : pct(s.season)}</td>`).join('')}</tr>
      </tbody></table></div>
      <div class="pbar"><button class="btn ${mode === 'p' ? '' : 'ghost'}" data-mode="p">Win odds</button>
        <button class="btn ${mode === 'own' ? '' : 'ghost'}" data-mode="own">Projected ownership</button>
        <button class="btn ghost" data-act="clear">Clear all picks</button>
        <span class="muted small">Click a week to sort by it, again to flip it. Click a cell to plan that team for that week; click it again, or the pick above, to take it back.</span></div>
      <div class="tablewrap"><table class="pgrid"><thead><tr>${ghead}</tr></thead><tbody>${body}</tbody></table></div>
    </section>`;
    const sec = $('#main .plan');
    sec.onclick = ev => {
      const m = ev.target.closest('[data-mode]');
      if (m) { app.planMode = m.dataset.mode; return renderPlan(slug); }
      const sh = ev.target.closest('[data-sort]');
      if (sh) {
        const w = sh.dataset.sort;
        const same = so.w === w && (w === 'team' || so.by === mode);
        app.planSort = { w, desc: same ? !so.desc : w !== 'team', by: mode };
        return renderPlan(slug);
      }
      if (ev.target.closest('[data-act="clear"]')) { for (const w of d.weeks) picks[w] = []; save(); return renderPlan(slug); }
      const cell = ev.target.closest('[data-w]');
      if (!cell) return;
      const w = cell.dataset.w, t = cell.dataset.t, u = usedIn(t);
      if (picks[w].includes(t)) picks[w] = picks[w].filter(x => x !== t);
      else if (u !== undefined) return;
      else if (picks[w].length < d.k[w]) picks[w].push(t);
      else if (d.k[w] === 1) picks[w] = [t];
      else return;
      save();
      renderPlan(slug);
    };
  }

  /* THE TURKEY PLAN (D375): the lineages, each one's pick this week and when
   * it locks, the provisional path behind it, what the plan is worth against
   * a field that plays the playoffs greedily and one that plays them
   * perfectly, every structure that was priced, and the saved-set curve */
  async function renderTurkey(slug) {
    const row = turkeyRows().find(r => r.slug === slug);
    if (!row) { $('#main').innerHTML = '<p class="muted pad">No Turkey plan for this week.</p>'; return; }
    let d = app.turkeyDocs[row.file];
    if (!d) {
      $('#main').innerHTML = '<p class="muted pad">Loading the Turkey plan…</p>';
      try { d = app.turkeyDocs[row.file] = await (await fetch('data/turkey/' + row.file, { cache: 'no-cache' })).json(); }
      catch (e) { $('#main').innerHTML = '<p class="pad">The Turkey plan did not load.</p>'; return; }
      if (app.cur !== 'turkey-' + slug) return;
    }
    const pl = d.plan, pr = pl.priced;
    const usd = v => '$' + Math.round(v).toLocaleString();
    const named = pl.lineages.some(r => r.members && r.members.length);
    const lin = pl.lineages.map(r => `<tr><td><b>${esc(r.lineage)}</b>${r.split ? ' <span class="tie">split</span>' : ''}</td><td class="num">${r.entries}${r.members && r.members.length ? `<div class="muted small">${esc(r.members.join(', '))}</div>` : ''}${r.used && r.used.length ? `<div class="muted small">used ${esc(r.used.join(' '))}</div>` : ''}</td>
      <td><b>${esc(r.pick)}</b><div class="muted small">${esc(r.game || '')}</div></td>
      <td>${r.early ? '<span class="tie">early</span> ' : ''}${esc(r.locks)}</td>
      <td class="path">${Object.entries(r.path).map(([w, t]) => `<span class="muted">${esc(w)}</span> ${esc(t)}`).join(' · ')}</td>
      <td class="num">${r.rs_survive !== undefined ? (100 * r.rs_survive).toFixed(1) + '%' : '—'}</td>
      <td class="num">${r.playoff_value !== undefined ? (100 * r.playoff_value).toFixed(1) + '%' : '—'}</td>
      <td class="num">${r.win_all !== undefined ? (100 * r.win_all).toFixed(2) + '%' : '—'}</td></tr>`).join('');
    const ds = (d.dont_spend || []).map(r => `<tr><td><b>${esc(r.team)}</b></td><td class="num">${(100 * r.tax).toFixed(2)} pts</td>
      <td class="num">${Math.round(100 * r.share)}%</td><td class="num">${r.wins_now ? Math.round(100 * r.wins_now) + '%' : 'bye'}</td></tr>`).join('');
    const early = pl.lineages.filter(r => r.early);
    const cands = d.candidates.map(c => `<tr${c.structure === pl.structure && c.openers.join() === pl.lineages.map(r => r.pick).join() ? ' class="cur"' : ''}>
      <td>${esc(c.structure)}</td><td>${esc(c.built_on)}</td><td>${esc(c.openers.join(' '))}</td>
      <td class="num">${usd(c.priced.greedy.payout)} <span class="se">±${usd(c.priced.greedy.se)}</span></td>
      <td class="num">${usd(c.priced.optimal.payout)} <span class="se">±${usd(c.priced.optimal.se)}</span></td>
      <td class="num">${usd(c.worst_regret)}</td></tr>`).join('');
    const curve = (d.curve || []).map(c => `<tr><td class="num">${c.size}</td><td class="num">${(100 * c.value).toFixed(1)}%</td>
      <td class="num">${c.gain !== undefined ? '+' + (100 * c.gain).toFixed(1) : ''}</td><td>${esc(c.teams.join(' '))}</td></tr>`).join('');
    const fp = d.field.picks[String(d.week)] || {};
    const pct = v => (100 * v).toFixed(1) + '%';
    const locksNote = d.locks ? `<div class="note"><b>Locks:</b> ${d.locks.map(r => `${esc(r.game)} ${esc(r.day.slice(0, 3))} ${esc(r.et)} ET`).join(' · ')} · every other pick before the Sunday 1pm ET window.</div>` : '';
    const op = d.options;
    const optHtml = op ? `<h3>Week ${d.week} options</h3>
      <div class="tablewrap"><table><thead><tr><th>Openers</th><th>Locks</th><th class="num">Greedy field</th><th class="num">Perfect field</th><th class="num">Any paid (greedy / perfect)</th><th class="num">Gap to best</th></tr></thead><tbody>${op.combos.map((c, i) => `<tr${i === 0 ? ' class="cur"' : ''}>
        <td><b>${esc(c.openers.join(' · '))}</b></td><td class="small">${esc(c.locks.join(', '))}</td>
        <td class="num">${usd(c.priced.greedy.payout)} <span class="se">±${usd(c.priced.greedy.se)}</span></td>
        <td class="num">${usd(c.priced.optimal.payout)} <span class="se">±${usd(c.priced.optimal.se)}</span></td>
        <td class="num">${pct(c.priced.greedy.p_paid)} / ${pct(c.priced.optimal.p_paid)}</td>
        <td class="num">${c.gap.worst ? usd(c.gap.worst) : 'best'}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">The best ${op.combos.length} of ${op.combos_priced} combinations of week ${d.week} picks for ${op.groups.length} groups of ${[...new Set(op.groups.map(g => g.entries))].join(', ')}, each pick with the best path behind it. Every one is priced on ${d.priced_on.toLocaleString()} seasons its paths were not chosen on, against a field that plays the playoffs greedily and one that plays them perfectly. The gap is the most either falls short of the best combination.</p>
      ${op.alternatives.map(a => `<h4>Group ${a.group}: ${a.entries} entries${a.members.length ? ' (' + esc(a.members.join(', ')) + ')' : ''}${a.used.length ? ', used ' + esc(a.used.join(' ')) : ''}, the others held on ${esc(a.holding.join(' · '))}</h4>
      <div class="tablewrap"><table><thead><tr><th>Week ${d.week} pick</th><th>Locks</th><th class="num">Wins</th><th class="num">Field takes</th><th class="num">Greedy field</th><th class="num">Perfect field</th><th class="num">Gap</th><th class="num">Playoff cost</th><th>Weeks ${d.week + 1}–18</th></tr></thead><tbody>${a.rows.map(r => `<tr>
        <td><b>${esc(r.team)}</b>${r.split ? ' <span class="tie">split ' + esc(r.split) + '</span>' : ''}<div class="muted small">${esc(r.game || '')}</div></td>
        <td>${r.early ? '<span class="tie">early</span> ' : ''}${esc(r.lock)}</td>
        <td class="num">${r.win !== null && r.win !== undefined ? Math.round(100 * r.win) + '%' : '—'}</td><td class="num">${r.field_own !== null && r.field_own !== undefined ? pct(r.field_own) : '—'}</td>
        <td class="num">${usd(r.priced.greedy.payout)}</td><td class="num">${usd(r.priced.optimal.payout)}</td>
        <td class="num">${r.gap.worst ? usd(r.gap.worst) : 'best'}</td><td class="num">${(100 * r.tax).toFixed(2)} pts</td>
        <td class="path">${Object.entries(r.path).map(([w, t]) => `<span class="muted">${esc(w)}</span> ${esc(t)}`).join(' · ')}</td></tr>`).join('')}</tbody></table></div>`).join('')}
      <p class="muted small">Each group's best ${op.alternatives[0] ? op.alternatives[0].rows.length : ''} picks with the other groups held on the best combination: what it wins this week, the share of the field projected to take it, the whole book's value against each field, the gap to the best combination, what spending it costs the playoffs, and its provisional path.</p>` : '';
    $('#main').innerHTML = `<section class="contest pad">
      <h2 style="margin-top:0">${esc(d.name || slug)} <span class="muted small">week ${d.week} plan · built ${esc((d.built || '').replace('T', ' ').slice(0, 16))} UTC</span></h2>
      ${locksNote}
      ${optHtml}
      ${op && ds ? `<h3>Do not spend</h3>
      <div class="tablewrap"><table><thead><tr><th>Team</th><th class="num">Playoff cost</th><th class="num">Of the most</th><th class="num">Wins wk ${d.week}</th></tr></thead><tbody>${ds}</tbody></table></div>
      <p class="muted small">What spending the team in the regular season costs the playoffs: how much the chance an entry keeping every other team survives all four rounds falls, in points and as a share of the most an entry can have.</p>` : ''}
      ${op ? '<h3>The plan</h3>' : ''}
      <div class="cards">
        <div class="card"><div class="k">Structure</div><div class="v">${esc(pl.structure)}</div><div class="k">${d.ours} entries${named ? ' alive' : ''}, lineages of ${[...new Set(pl.lineages.map(r => r.entries))].join(', ')}</div></div>
        <div class="card"><div class="k">Expected, greedy field</div><div class="v">${usd(pr.greedy.payout)}</div><div class="k">±${usd(pr.greedy.se)} · paid in ${(100 * pr.greedy.p_paid).toFixed(1)}% of seasons</div></div>
        <div class="card"><div class="k">Expected, perfect field</div><div class="v">${usd(pr.optimal.payout)}</div><div class="k">±${usd(pr.optimal.se)} · paid in ${(100 * pr.optimal.p_paid).toFixed(1)}%</div></div>
        <div class="card"><div class="k">Fair share</div><div class="v">${usd(d.fair_share)}</div><div class="k">pot × ours ÷ every entry</div></div>
      </div>
      ${early.length ? `<div class="note">Lock before the early kickoffs: ${early.map(r => `lineage ${esc(r.lineage)}'s ${r.entries} entries on <b>${esc(r.pick)}</b>, ${esc(r.locks)}`).join('; ')}.</div>` : '<div class="note">No lineage takes a team playing before Sunday this week.</div>'}
      <div class="tablewrap"><table><thead><tr><th>Lineage</th><th class="num">Entries</th><th>Week ${d.week}</th><th>Locks</th><th>Provisional path</th><th class="num">Survives wks ${d.week}–18</th><th class="num">Saved set survives the playoffs</th><th class="num">Survives it all</th></tr></thead><tbody>${lin}</tbody></table></div>
      <p class="muted small">Entries in a lineage pick the same team every week until the playoffs, where they split their Wild Card picks to cover. ${named ? 'Each lineage is the entries named in it, which share their used teams; a lineage splits only where the split prices better on seasons it was not chosen on, and never merges with another.' : 'Any of our entries can go in any lineage.'} The path after this week is re-solved every week. The saved set's playoff value is the chance one entry keeping the teams its path leaves survives all four playoff rounds, in the seasons the path gets there; ${d.every_team_kept !== undefined ? (100 * d.every_team_kept).toFixed(1) + '% is the most, every team kept' : ''}.</p>
      ${ds && !op ? `<h3>Do not spend</h3>
      <div class="tablewrap"><table><thead><tr><th>Team</th><th class="num">Playoff cost</th><th class="num">Of the most</th><th class="num">Wins wk ${d.week}</th></tr></thead><tbody>${ds}</tbody></table></div>
      <p class="muted small">What spending the team in the regular season costs the playoffs: how much the chance an entry keeping every other team survives all four rounds falls, in points and as a share of the most an entry can have.</p>` : ''}
      <h3>Every structure priced</h3>
      <div class="tablewrap"><table><thead><tr><th>Structure</th><th>Built against</th><th>Openers</th><th class="num">Greedy field</th><th class="num">Perfect field</th><th class="num">Worst regret</th></tr></thead><tbody>${cands}</tbody></table></div>
      <p class="muted small">Each plan is priced on ${d.priced_on.toLocaleString()} seasons it was not chosen on, ${d.draws} playoff draws each, the same results for us and the field. The written plan is the one whose worst shortfall against the best plan for either kind of field is smallest.</p>
      <h3>The saved-set curve</h3>
      <div class="tablewrap"><table><thead><tr><th class="num">Teams kept</th><th class="num">Survive the playoffs</th><th class="num">Added</th><th>The best set of that size</th></tr></thead><tbody>${curve}</tbody></table></div>
      <p class="muted small">The chance an entry carrying those teams into the Wild Card round survives all four rounds, picking each round after seeing who is left. Keeping every team gives the most an entry can have.</p>
      <h3>The field</h3>
      <p class="small">${esc(d.field.source)}. About ${Math.round(d.field.alive_into_playoffs).toLocaleString()} reach the playoffs and ${d.field.after_super_bowl.greedy} (greedy) to ${d.field.after_super_bowl.optimal} (perfect) survive the Super Bowl on average. This week: ${Object.entries(fp).map(([t, v]) => esc(t) + ' ' + v + '%').join(', ')}.</p>
      <h3>Caveats</h3><ul class="small">${d.caveats.map(c => '<li>' + esc(c) + '</li>').join('')}</ul></section>`;
  }

  async function renderLeans() {
    const row = leansRow();
    if (!row) { $('#main').innerHTML = '<p class="muted pad">No upset leans for this week yet: <code>leans WEEK</code> writes them on Tuesday.</p>'; return; }
    let d = app.leansDocs[row.file];
    if (!d) {
      $('#main').innerHTML = '<p class="muted pad">Loading the upset leans…</p>';
      try { d = app.leansDocs[row.file] = await (await fetch('data/leans/' + row.file, { cache: 'no-cache' })).json(); }
      catch (e) { $('#main').innerHTML = '<p class="pad">The upset leans did not load.</p>'; return; }
      if (app.cur !== 'leans') return;
    }
    const tag = t => `<span class="ltag${t === 'reliable' ? ' rel' : ''}">${esc(t)}</span>`;
    const side = s => `<div class="lside"><h3>Ways ${esc(s.team)} could lose</h3>` + (s.leans.length
      ? '<ul>' + s.leans.map(x => `<li><b>${esc(x.name)}</b> ${tag(x.tag)}<div class="muted small">${esc(s.team)} had it in ${x.team_had} of ${x.team_games} games (${x.team_had_last} of ${x.team_games_last} ${esc(x.team_hist || 'last season')}); ${esc(s.opp)} did it to opponents in ${x.opp_did} of ${x.opp_games} (${x.opp_did_last} of ${x.opp_games_last} ${esc(x.opp_hist || 'last season')})</div></li>`).join('') + '</ul>'
      : '<p class="muted small">Nothing points this way.</p>') + (s.history ? `<p class="muted small">History: ${esc(s.history)}.</p>` : '') + '</div>';
    $('#main').innerHTML = `<section class="contest leans">
      <h1>Week ${d.week} upset leans</h1>
      <p class="muted small">Context, not a signal: the line already prices these. They matter most when late news hits one, a tackle ruled out on a team that leans toward a protection breakdown. A lean is listed where the team suffers the category and its opponent inflicts it at least 1.3 times as often as a normal matchup: this season's games, weighed with last season's as six more, so early in a season last season carries most of it. Where the starting quarterback and head coach are the same this season and the three before, the history is the average of those three seasons.</p>
      <details class="howto"><summary>The eight categories</summary><ul class="small">${d.categories.map(c => `<li><b>${esc(c.name)}</b> ${tag(c.tag)} ${esc(c.what)}; when it happens a 70–80% favourite still wins about ${c.fav_wins}%.</li>`).join('')}</ul></details>
      ${d.games.map(g => `<div class="lgame"><h2>${esc(g.away)} at ${esc(g.home)} <span class="muted small">${esc(g.kickoff)}</span></h2><div class="lsides">${g.sides.map(side).join('')}</div></div>`).join('')}
    </section>`;
  }

  async function renderPortfolio() {
    $('#main').innerHTML = '<p class="muted pad">Loading every contest of the week…</p>';
    const port = await portfolioContext();
    const rows = weekRows();
    const saved = rows.map(r => ({ r, s: lsGet('sb:' + r.season + '-' + r.week + '-' + r.slug) }));
    let total = 0, banked = 0, entries = 0;
    const exp = {};
    const all = [];
    saved.forEach(({ r, s }) => {
      entries += r.entries;
      if (!s) return;
      total += s.summary ? s.summary.dollars : 0;
      banked += s.summary ? s.summary.banked : 0;
      Object.entries(s.summary ? s.summary.exposure : {}).forEach(([t, n]) => exp[t] = (exp[t] || 0) + n);
      (s.order || []).forEach(id => { const p = s.picks[id]; all.push({ contest: r.name, slug: r.slug, name: p.name, pick: p.pick, value: p.value }); });
    });
    const sheet = saved.filter(x => x.s && x.s.order && x.s.order.length).map(({ r, s }) => {
      // by entry number, Entry 7 before Entry 16, the order the site lists them in
      const lines = s.order.map(id => s.picks[id]).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        .map(p => `  ${p.name.padEnd(24)} ${p.pick}`);
      return `${r.name.toUpperCase()}  (${s.order.length} of ${r.entries}, book ${money(s.summary.dollars)})\n${lines.join('\n')}`;
    }).join('\n\n');
    const byWorth = all.sort((a, b) => (b.value || 0) - (a.value || 0))
      .map(p => `  ${(p.contest + ' · ' + p.name).padEnd(36)} ${p.pick}`).join('\n');
    // a loss is shared across contests: the same team losing takes entries
    // in every book that holds it, and the books' dollars fall together
    const hit = {};
    let unsaved = 0;
    saved.forEach(({ r, s }) => {
      if (!s || !s.summary) return;
      if (s.summary.banked && !s.summary.ifLoses) { unsaved++; return; }
      Object.entries(s.summary.ifLoses || {}).forEach(([t, x]) => {
        const h = hit[t] = hit[t] || { entries: 0, drop: 0, chance: x.chance, where: [] };
        h.entries += x.entries;
        h.drop += s.summary.dollars - x.dollars;
        h.where.push(r.slug + ' ' + x.entries);
      });
    });
    const hitRows = Object.entries(hit).sort((a, b) => b[1].drop - a[1].drop).map(([t, h]) =>
      `<tr><td class="pick">${esc(t)}</td><td class="num">${pct(h.chance)}</td><td class="num">${h.entries}</td>
       <td class="num">${money(total - h.drop)}</td><td class="num">${h.drop > 0 ? '−' : '+'}${money(Math.abs(h.drop))}</td><td>${esc(h.where.join(' · '))}</td></tr>`).join('');
    const hitHtml = hitRows ? `<h2>If a team loses this week</h2>
      <p class="muted small">The entries a loss takes across every contest, and the books read over only the worlds where that team lost. A loss that takes a lot of the field can leave the books higher: our other entries face fewer rivals. The loss chance is the first contest's board.${unsaved ? ' ' + unsaved + ' contest(s) saved before this table existed: open each once to include it.' : ''}</p>
      <div class="tablewrap"><table><thead><tr><th>Team</th><th class="num">Loses</th><th class="num">Our entries</th>
      <th class="num">All books if it loses</th><th class="num">Change</th><th>Where</th></tr></thead><tbody>${hitRows}</tbody></table></div>` : '';
    const expHtml = Object.entries(exp).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<span class="chip">${esc(t)} ${n}</span>`).join('') || '<span class="muted small">nothing banked</span>';
    // ---- THE WHOLE PORTFOLIO, WORLD BY WORLD (D328) ----
    let portHtml = '';
    const guard = lsGet(guardKey()) || {};
    if (!port.aligned) {
      portHtml = `<h2>The whole portfolio</h2><p class="muted small">The books of this week were not built on the same simulated seasons (they need the same game seed, D327: rebuild them together with <code>book ${esc(app.week.split('-')[1])} --all</code>), so they can only be added on average, not season by season.</p>`;
    } else {
      const T = port.total, N = port.N, mean = T.reduce((a, b) => a + b, 0) / N;
      const stand = +app.week.split('-')[1];
      const under = f => T.filter(v => v <= f * mean).length / N;
      const deadRows = [];
      const H = port.list[0].c.book.H;
      for (let w = stand + 1; w <= H; w++) {
        const all = new Float64Array(N).fill(1);
        port.list.forEach(({ c }) => { const d = c.st.deadBy(w); for (let n = 0; n < N; n++) all[n] *= d[n]; });
        deadRows.push([w, all.reduce((a, b) => a + b, 0) / N]);
      }
      const endAll = new Float64Array(N).fill(1);
      port.list.forEach(({ c }) => { const d = c.st.deadBy(c.doc.end); for (let n = 0; n < N; n++) endAll[n] *= d[n]; });
      const pAny = 1 - endAll.reduce((a, b) => a + b, 0) / N;
      // dollars each team carries this week: the portfolio less the same
      // portfolio without the entries banked on it, world by world
      const teams = new Set();
      port.list.forEach(({ c }) => Object.values(c.st.picks).forEach(t => t.pick.split('+').forEach(x => teams.add(x))));
      const carry = [...teams].map(t => {
        let d = 0;
        port.list.forEach(({ r, c }) => { const w = c.st.equityWithout(t), e = port.eq[r.slug]; for (let n = 0; n < N; n++) d += e[n] - w[n]; });
        return [t, d / N];
      }).sort((a, b) => b[1] - a[1]);
      const X = guard.x, Y = guard.y;
      const breach = [];
      if (X) carry.forEach(([t, d]) => { if (mean > 0 && 100 * d / mean > X) breach.push(`<b>${esc(t)}</b> carries ${(100 * d / mean).toFixed(0)}% of the portfolio's expected dollars, over your ${X}% limit`); });
      const p75 = under(0.25);
      if (Y && 100 * p75 > Y) breach.push(`the chance of keeping a quarter or less of the expected dollars at week ${H} is ${(100 * p75).toFixed(1)}%, over your ${Y}% limit`);
      // the cheapest moves off an over-limit team: each entry on it, its best
      // option without that team, and what the move costs in this book
      let swaps = '';
      if (X) {
        const over = carry.filter(([, d]) => mean > 0 && 100 * d / mean > X).map(([t]) => t);
        const moves = [];
        over.forEach(t => port.list.forEach(({ r, c }) => Object.keys(c.st.picks).forEach(id => {
          if (!c.st.picks[id].pick.split('+').includes(t)) return;
          const opts = c.st.options(id);
          const cur = opts.find(o => o.key === c.st.picks[id].key);
          const alt = opts.find(o => !o.pick.split('+').includes(t));
          if (cur && alt) moves.push({ r, id, t, from: cur.pick, to: alt.pick, cost: cur.mean - alt.mean,
            name: (c.book.entries.find(e => e.id === id) || {}).name || id });
        })));
        moves.sort((a, b) => a.cost - b.cost);
        if (moves.length) swaps = '<p class="small">The cheapest moves off it, in expected dollars of the entry\'s own book: ' +
          moves.slice(0, 6).map(m => `${esc(m.r.name)} · ${esc(m.name)}: ${esc(m.from)} → <b>${esc(m.to)}</b> ${m.cost < 0 ? 'gains ' + money(-m.cost) : 'costs ' + money(m.cost)}`).join('; ') + '.</p>';
      }
      portHtml = `<h2>The whole portfolio, season by season</h2>
        <p class="muted small">Every contest's book priced on the same ${N.toLocaleString()} simulated seasons (D327), so the books add up season by season: the spread of what the whole portfolio is worth at week ${H}, and how often everything we hold is out. Over the entries banked so far.</p>
        <div class="cards">
          <div class="card"><div class="k">Expected, all books</div><div class="v">${money(mean)}</div></div>
          <div class="card"><div class="k">Middle of the spread</div><div class="v">${money(E.quantile(T, 0.5))}</div><div class="k">1 in 10 under ${money(E.quantile(T, 0.1))}</div></div>
          <div class="card"><div class="k">Worst 10% of seasons, average</div><div class="v">${money(E.tail(T, 0.1))}</div></div>
          <div class="card"><div class="k">Keep half or less</div><div class="v">${pct(under(0.5))}</div><div class="k">a quarter or less ${pct(p75)}</div></div>
          <div class="card"><div class="k">At least one entry alive at the end</div><div class="v">${pct(pAny)}</div></div></div>
        <div class="tablewrap"><table><thead><tr><th>Everything out before week</th>${deadRows.map(([w]) => `<th class="num">${w}</th>`).join('')}</tr></thead>
          <tbody><tr><td>chance</td>${deadRows.map(([, p]) => `<td class="num">${pct(p)}</td>`).join('')}</tr></tbody></table></div>
        <h3>What each team carries this week, in dollars</h3>
        <div class="chips">${carry.map(([t, d]) => `<span class="chip">${esc(t)} ${money(d)}${mean > 0 ? ' · ' + (100 * d / mean).toFixed(0) + '%' : ''}</span>`).join('') || '<span class="muted small">nothing banked</span>'}</div>
        <h3>What spreading out costs</h3>
        <div id="captable"><p class="muted small">Working out the moves…</p></div>
        <h3>Check the portfolio</h3>
        <div id="pcheck"><p class="muted small">Trying every single change…</p></div>
        <h3>Guardrails</h3>
        <p class="small">Most a team may carry, % of expected dollars <input id="gx" type="number" min="1" max="100" value="${X || ''}" style="width:4em">
          · most the chance of keeping a quarter or less may be, % <input id="gy" type="number" min="0" max="100" value="${Y || ''}" style="width:4em">
          <button class="btn small" id="gsave">Set</button> <span class="muted">blank is off</span></p>
        ${breach.length ? '<div class="note">' + breach.join('<br>') + '</div>' + swaps : (X || Y ? '<p class="small muted">Inside both limits.</p>' : '')}`;
    }
    $('#main').innerHTML = `<section class="sheet">
      <div class="head"><div><h1>Portfolio, ${esc(app.week.replace('-', ' week '))}</h1>
      <div class="muted">Contests never share a pot, so their dollars add. Where the books stand on the same simulated seasons they are also added season by season, and the guardrails read that.</div></div>
      <div class="actions"><button class="btn" id="copy">Copy cheat sheet</button>
      <button class="btn ghost" id="exp">Export picks</button><label class="btn ghost">Import<input id="imp" type="file" accept=".json" hidden></label></div></div>
      <div class="cards">
        <div class="card"><div class="k">All books, expected</div><div class="v">${money(total)}</div></div>
        <div class="card"><div class="k">Banked</div><div class="v">${banked} / ${entries}</div></div>
        <div class="card"><div class="k">Entries per team, every contest</div><div class="chips">${expHtml}</div></div></div>
      <div id="pjoint"></div>
      ${portHtml}
      <div class="tablewrap"><table><thead><tr><th>Contest</th><th class="num">Pot</th><th class="num">Banked</th><th class="num">Book</th><th class="num">Ours alive at the horizon, expected</th></tr></thead><tbody>
      ${saved.map(({ r, s }) => `<tr><td><a href="#${app.week}/${r.slug}">${esc(r.name)}</a></td><td class="num">${money(r.pot)}</td>
        <td class="num">${s && s.summary ? s.summary.banked : 0} / ${r.entries}</td><td class="num">${s && s.summary ? money(s.summary.dollars) : '—'}</td>
        <td class="num">${s && s.summary && s.summary.alive !== undefined ? s.summary.alive.toFixed(2) + ' into wk ' + s.summary.horizon : '—'}</td></tr>`).join('')}</tbody></table></div>
      ${hitHtml}
      <h2>Cheat sheet, by contest (by entry number)</h2><pre id="sheet">${esc(sheet || 'Nothing banked yet.')}</pre>
      <h2>Every pick, most valuable first</h2><pre>${esc(byWorth || 'Nothing banked yet.')}</pre></section>`;
    portJoint($('#pjoint'));
    if (port.aligned && $('#captable')) setTimeout(() => capTable(port), 30);
    if (port.aligned && $('#pcheck')) setTimeout(() => portfolioCheck(port), 60);
    if ($('#gsave')) $('#gsave').onclick = () => {
      const x = +$('#gx').value || null, y = +$('#gy').value || null;
      lsSet(guardKey(), { x, y }); renderPortfolio();
    };
    $('#copy').onclick = () => navigator.clipboard && navigator.clipboard.writeText(sheet).then(() => { $('#copy').textContent = 'Copied'; });
    $('#exp').onclick = () => {
      const out = {}; saved.forEach(({ r, s }) => { if (s) out[r.slug] = s; });
      const blob = new Blob([JSON.stringify({ week: app.week, exported: new Date().toISOString(), contests: out }, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'picks_' + app.week + '.json'; a.click();
    };
    $('#imp').onchange = async ev => {
      const f = ev.target.files[0]; if (!f) return;
      const d = JSON.parse(await f.text());
      Object.entries(d.contests || {}).forEach(([slug, s]) => {
        const r = rows.find(x => x.slug === slug);
        if (r) { lsSet('sb:' + r.season + '-' + r.week + '-' + slug, s); delete app.docs[app.week + '/' + slug]; }
      });
      renderPortfolio(); tabs();
    };
  }

  /* ---- every device, one book: a private gist, as br_rankings does it ----
   * Everything the page keeps under `sb:` (the picks of every contest and week,
   * the chalk, the guardrails) is mirrored into one file of a private gist. A
   * token with the gist scope is all a device needs; one already saved on this
   * site for br_rankings is used as it is. Each key carries the time it last
   * changed and the newer side wins: an edit goes up a couple of seconds after
   * it is made, and opening or returning to the page brings down whatever
   * another device saved since. The token never leaves this browser except to
   * api.github.com. */
  const GH = 'https://api.github.com', GIST_FILE = 'survivor_book.json', GIST_DESC = 'survivor book picks';
  const SK = { token: 'sbsync:token', gist: 'sbsync:gist', mod: 'sbsync:mod', device: 'sbsync:device' };
  const sync = { timer: null, busy: false, msg: '', open: false };
  function rawGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function rawSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private window */ } }
  const token = () => rawGet(SK.token) || rawGet('brr:gh:token');
  function device() {
    let d = rawGet(SK.device);
    if (!d) {
      const u = navigator.userAgent;
      d = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android'
        : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'a browser';
      rawSet(SK.device, d);
    }
    return d;
  }
  function markLocal(k) {
    const mods = rawGet(SK.mod) || {};
    mods[k] = new Date().toISOString();
    rawSet(SK.mod, mods);
    scheduleSync(2000);
  }
  function scheduleSync(ms) {
    if (!token()) return;
    clearTimeout(sync.timer);
    sync.timer = setTimeout(autoSync, ms);
  }
  async function gh(path, opts) {
    opts = opts || {};
    const headers = { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28' };
    if (opts.body) headers['Content-Type'] = 'application/json';
    let r;
    try { r = await fetch(GH + path, { method: opts.method || 'GET', headers, body: opts.body, cache: 'no-store' }); }
    catch (e) { throw new Error('could not reach GitHub; the page still works on this device'); }
    if (r.status === 401 || r.status === 403) throw new Error('GitHub refused the token; it needs the gist scope');
    if (!r.ok) throw new Error('GitHub returned HTTP ' + r.status);
    return r.json();
  }
  async function readGist() {
    let id = rawGet(SK.gist);
    if (!id) {
      const list = await gh('/gists?per_page=100');
      const g = list.find(x => x.files && x.files[GIST_FILE]);
      if (g) { id = g.id; rawSet(SK.gist, id); }
    }
    if (!id) return { id: null, keys: {} };
    const g = await gh('/gists/' + id);
    const f = (g.files || {})[GIST_FILE];
    let doc = null;
    try { doc = f && JSON.parse(f.content); } catch (e) { doc = null; }
    return { id, keys: (doc && doc.keys) || {} };
  }
  async function writeGist(id, keys) {
    const body = { description: GIST_DESC, files: { [GIST_FILE]: { content: JSON.stringify({ version: 1, keys }) } } };
    if (id) return gh('/gists/' + id, { method: 'PATCH', body: JSON.stringify(body) });
    body.public = false;
    const g = await gh('/gists', { method: 'POST', body: JSON.stringify(body) });
    rawSet(SK.gist, g.id);
    return g;
  }
  async function autoSync() {
    clearTimeout(sync.timer); sync.timer = null;
    if (!token()) return paintSync();
    if (sync.busy) { scheduleSync(1500); return; }
    sync.busy = true;
    try {
      const cur = await readGist();
      const mods = rawGet(SK.mod) || {};
      const local = new Set();
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('sb:')) local.add(k); }
      const out = Object.assign({}, cur.keys), took = [];
      let pushed = 0;
      for (const k of new Set([...Object.keys(cur.keys), ...local])) {
        const r = cur.keys[k];
        const lv = local.has(k) ? rawGet(k) : null;
        // the time of this device's last real edit; picks never edited since
        // sync came in carry none, so another device's save wins over them
        const lm = local.has(k) ? (mods[k] || '') : '';
        if (r && (!local.has(k) || r.saved_at > lm)) {
          if (stripSaved(JSON.stringify(r.value)) !== stripSaved(localStorage.getItem(k))) { rawSet(k, r.value); took.push(k); }
          mods[k] = r.saved_at;
        } else if (local.has(k) && (!r || lm > r.saved_at)) {
          out[k] = { value: lv, saved_at: lm || new Date().toISOString(), device: device() };
          mods[k] = out[k].saved_at;
          pushed++;
        }
      }
      rawSet(SK.mod, mods);
      if (pushed) await writeGist(cur.id, out);
      const when = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      sync.msg = 'Synced ' + when + (took.length ? ', brought in ' + took.length + ' change(s) from another device' : '')
        + (pushed ? ', sent ' + pushed : '');
      if (took.length) {
        app.docs = {}; app.port = null;
        if (app.cur) show(app.cur);
      }
    } catch (e) {
      sync.msg = 'Sync: ' + e.message;
    } finally {
      sync.busy = false;
      paintSync();
    }
  }
  function paintSync() {
    const b = $('#syncBtn'), p = $('#syncPanel');
    if (!b || !p) return;
    const on = !!token();
    b.textContent = on ? 'Synced' : 'Sync';
    b.title = on ? (sync.msg || 'Syncing every device through a private gist') : 'Keep picks the same on every device';
    p.hidden = !sync.open;
    $('#syncStatus').textContent = on
      ? (sync.msg || 'Checking the gist…') + '. Picks, chalk and guardrails follow you to every device holding the token. This device is ' + device() + '.'
      : 'Not connected. Paste a GitHub token with the gist scope (the one br_rankings uses works) and every device with it sees the same picks.';
    $('#syncConnectRow').hidden = on;
    $('#syncForget').hidden = !on;
  }
  $('#syncBtn').onclick = () => { sync.open = !sync.open; paintSync(); };
  $('#syncConnect').onclick = async () => {
    const t = $('#syncToken').value.trim();
    if (!t) return;
    rawSet(SK.token, t);
    $('#syncToken').value = '';
    sync.msg = 'Checking the token…'; paintSync();
    await autoSync();
    if (/refused|reach/.test(sync.msg)) { try { localStorage.removeItem(SK.token); } catch (e) { /* ignore */ } paintSync(); }
  };
  $('#syncForget').onclick = () => {
    try { localStorage.removeItem(SK.token); localStorage.removeItem(SK.gist); } catch (e) { /* ignore */ }
    sync.msg = ''; paintSync();
  };
  // coming back to the page pulls; leaving it sends anything still waiting
  document.addEventListener('visibilitychange', () => {
    if (!token()) return;
    if (document.visibilityState === 'visible' || sync.timer) autoSync();
  });

  init();
})();
