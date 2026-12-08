// Öffentliche Ansichten: Live, Turnierbaum, Tabelle & Highlights, Halle
import { esc } from './db.js';
import { roundName, OUT_LABEL } from './rules.js';
import { watchTournament } from './data.js';

const fmt = v => v ? v.toFixed(1).replace('.', ',') : '–';
const noData = '<div class="empty pd"><h2>Noch kein Turnier</h2><p class="muted">Sobald die Turnierleitung ein Turnier anlegt, erscheint es hier live.</p></div>';
const offline = '<p class="pd">Keine Verbindung. Die Seite versucht es automatisch weiter.</p>';

function mount(main, render) {
  main.innerHTML = '<p class="muted pd">Lade Turnier …</p>';
  return watchTournament(d => { main.innerHTML = d ? render(d) : noData; }, () => { if (!main.innerHTML.includes('wrap')) main.innerHTML = offline; });
}

// ---------- Board-Kachel (Live + Halle) ----------
function boardTile(d, b, big) {
  const m = d.matches.find(x => x.board === b && ['live', 'review'].includes(x.status));
  if (!m) return `<article class="bd free"><div class="bd-no">${b}</div><p class="muted">Frei</p></article>`;
  const st = m.st;
  const call = !m.vis.length && st.needBull && st.leg === 1;
  const side = i => `<div class="bd-p ${st.turn === i ? 'on' : ''}"><span class="n">${esc(d.pname(i ? m.player_b : m.player_a))}</span>
    <span class="l">${st.legs[i]}</span><span class="r">${st.finished ? '' : st.rem[i]}</span></div>`;
  const tag = m.status === 'review' ? '<span class="tag gold">Ende</span>'
    : call ? `<span class="tag gold">${big ? 'Bitte ans Board' : 'Aufruf'}</span>`
    : st.needBull ? '<span class="tag">Ausbullen</span>' : '<span class="tag live">Live</span>';
  return `<article class="bd ${call ? 'call' : ''}"><div class="bd-h"><span class="bd-no">${b}</span>
    <span class="muted">${esc(roundName(d.t, m))} · Bo${m.cfg.bo}</span>${tag}</div>${side(0)}${side(1)}</article>`;
}

function queue(d, n) {
  const ready = d.matches.filter(m => m.status === 'ready').sort((a, b) => a.round - b.round || (a.kind > b.kind ? 1 : -1) || a.idx - b.idx);
  if (!ready.length) return '<p class="muted">Keine wartenden Spiele.</p>';
  return `<ol class="list">${ready.slice(0, n).map(m =>
    `<li><span>${esc(d.pname(m.player_a))} <i>vs</i> ${esc(d.pname(m.player_b))}</span><span class="muted">${esc(roundName(d.t, m))}</span></li>`).join('')}</ol>`;
}

function recent(d, n) {
  const done = d.matches.filter(m => m.status === 'done').sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, n);
  if (!done.length) return '';
  return `<ol class="list">${done.map(m =>
    `<li><span>${esc(d.pname(m.player_a))} <b>${m.legs_a}:${m.legs_b}</b> ${esc(d.pname(m.player_b))}</span><span class="muted">${esc(roundName(d.t, m))}</span></li>`).join('')}</ol>`;
}

const npanel = d => d.matches && d.matches.some(m => m.kind === 'sc') ? 3 : 2;
function champ(d) {
  const top = d.stats.filter(p => p.place && p.place <= 3).sort((a, b) => a.place - b.place);
  const sw = d.stats.find(p => p.silver === 'win');
  if (!top.length && !sw) return '';
  return `<div class="podium">${top.map(p => `<div class="pod p${p.place}"><span>${p.place}.</span><b>${esc(p.name)}</b></div>`).join('')}${sw ? `<div class="pod psc"><span>Silver Cup</span><b>${esc(sw.name)}</b></div>` : ''}</div>`;
}

// ---------- Liga (Mannschaftsduell) ----------
export function leagueScore(d, big) {
  const L = d.league;
  const sub = L.winner !== null
    ? `<b>${esc(L.teams[L.winner])}</b> hat gewonnen${L.played < L.total ? ` · noch ${L.total - L.played} Spiele` : ''}`
    : L.played === L.total ? 'Spieltag beendet' : `${L.played} von ${L.total} Spielen · ${L.need} Punkte zum Sieg`;
  return `<div class="lg-score ${big ? 'big' : ''}"><div class="lg-t ${L.winner === 0 ? 'win' : ''}">${esc(L.teams[0])}</div>
    <div class="lg-n"><b>${L.sc[0]}</b><span>:</span><b>${L.sc[1]}</b></div><div class="lg-t r ${L.winner === 1 ? 'win' : ''}">${esc(L.teams[1])}</div>
    <p class="lg-sub">${sub}</p></div>`;
}

export function leagueReport(d, compact) {
  const L = d.league;
  return L.blocks.map((b, bi) => {
    const ms = L.games.filter(m => m.round === bi);
    return `<section class="lg-block"><h3>${b.t === 'd' ? 'Doppel' : 'Einzel'}<span>${ms.filter(m => ['done', 'wo'].includes(m.status)).length}/${ms.length}</span></h3>
      <ol class="lg-games">${ms.map(m => {
        const fin = ['done', 'wo'].includes(m.status), wA = fin && m.winner && m.winner === m.player_a, wB = fin && m.winner && m.winner === m.player_b;
        const res = m.status === 'done' ? `${m.legs_a}:${m.legs_b}` : m.status === 'wo' ? 'w.o.'
          : m.st ? `<span class="live-r">${m.st.legs[0]}:${m.st.legs[1]}</span>` : '–';
        const nm = id => id ? esc(d.pname(id)) : '<span class="muted">offen</span>';
        return `<li class="${m.status}"><span class="no">${m.idx + 1}</span><span class="a ${wA ? 'w' : ''}">${nm(m.player_a)}</span>
          <span class="res">${res}</span><span class="b ${wB ? 'w' : ''}">${nm(m.player_b)}</span>
          ${!compact && ['live', 'review'].includes(m.status) ? `<span class="tag live">Board ${m.board}</span>` : ''}</li>`;
      }).join('')}</ol></section>`;
  }).join('');
}

// ---------- Live ----------
export function live(main) {
  return mount(main, d => {
    const boards = []; for (let b = 1; b <= d.t.boards; b++) boards.push(boardTile(d, b, false));
    const r = recent(d, 6);
    return `<div class="wrap"><div class="adm-head"><h1 class="tt">${esc(d.t.name)}${d.t.is_test ? ' <span class="tag gold">Test</span>' : ''}</h1><a class="btn sm" href="#halle">Hallen-Anzeige</a></div>${champ(d)}${d.league ? leagueScore(d) : ''}
      <h2 class="sec">Boards</h2><div class="boards">${boards.join('')}</div>
      <h2 class="sec">Als Nächstes</h2>${queue(d, 8)}
      ${r ? `<h2 class="sec">Zuletzt beendet</h2>${r}` : ''}</div>`;
  });
}

// ---------- Turnierbaum (mit Verbindungslinien) ----------
export function bracketHtml(d, kind = 'ko') {
  const { t } = d;
  const R = kind === 'sc' ? Math.round(Math.log2(t.size / 2)) : d.R, size = kind === 'sc' ? t.size / 2 : t.size;
  const W = 210, H = 76, X = 46, U = H + 14, TOP = 34;
  const cy = (r, i) => TOP + U * Math.pow(2, r) * (i + 0.5);
  const cx = r => r * (W + X);
  const card = (m, x, y) => {
    const st = m.st;
    const row = i => {
      const id = i ? m.player_b : m.player_a, bye = i ? m.bye_b : m.bye_a;
      const p = d.stats.find(z => z.id === id);
      if (!id) return `<div class="row ${bye ? 'bye' : 'tbd'}"><span class="seed"></span><span class="nm">${bye ? 'Freilos' : ''}</span><span class="lg"></span></div>`;
      const fin = ['done', 'wo', 'bye'].includes(m.status);
      const win = fin && m.winner === id, lose = fin && m.winner && m.winner !== id;
      const legs = m.status === 'done' ? (i ? m.legs_b : m.legs_a) : st ? st.legs[i] : m.status === 'wo' && lose ? 'w.o.' : '';
      return `<div class="row ${win ? 'w' : ''} ${lose ? 'l' : ''}"><span class="seed">${p ? p.seed : ''}</span>
        <span class="nm">${esc(d.pname(id))}${p && p.withdrawn ? ' <small>(zg.)</small>' : ''}</span><span class="lg">${legs}</span></div>`;
    };
    const badge = ['live', 'review'].includes(m.status) ? `<span class="mbadge">B${m.board}</span>` : '';
    return `<div class="match bk-m ${m.status}" style="left:${x}px;top:${y}px;width:${W}px;height:${H}px">${badge}${row(0)}${row(1)}</div>`;
  };
  let cards = '', heads = '', lines = '';
  for (let r = 0; r < R; r++) {
    const ms = d.matches.filter(m => m.kind === kind && m.round === r);
    if (!ms.length) continue;
    const c = ms[0].cfg;
    heads += `<div class="bk-h" style="left:${cx(r)}px;width:${W}px">${esc(roundName(t, ms[0]).replace('Silver Cup · ', ''))}<span>Bo${c.bo} · ${c.start}</span></div>`;
    for (const m of ms) {
      cards += card(m, cx(r), cy(r, m.idx) - H / 2);
      if (r < R - 1) {
        const x1 = cx(r) + W, xm = x1 + X / 2, y1 = cy(r, m.idx), y2 = cy(r + 1, m.idx >> 1);
        const on = ['done', 'wo', 'bye'].includes(m.status) && m.winner;
        lines += `<path class="${on ? 'on' : ''}" d="M${x1} ${y1}H${xm}V${y2}H${cx(r + 1)}"/>`;
      }
    }
  }
  let height = TOP + U * (size / 2);
  const p3 = kind === 'ko' && d.matches.find(m => m.kind === 'p3');
  if (p3) {
    const y = cy(R - 1, 0) + H / 2 + 56;
    heads += `<div class="bk-h" style="left:${cx(R - 1)}px;top:${y - 26}px;width:${W}px">Spiel um Platz 3</div>`;
    cards += card(p3, cx(R - 1), y);
    height = Math.max(height, y + H + 10);
  }
  const width = R * W + (R - 1) * X;
  return `<div class="bk" style="width:${width}px;height:${height}px"><svg class="bk-l" width="${width}" height="${height}" aria-hidden="true">${lines}</svg>${heads}${cards}</div>`;
}

export function baum(main) {
  return mount(main, d => d.league ? `<div class="wrap"><h1 class="tt">${esc(d.t.name)}</h1>${leagueScore(d)}
    <h2 class="sec">Spielbericht</h2><div class="lg-report">${leagueReport(d)}</div></div>`
    : d.t.mode === 'swiss' ? swissBaum(d) : `<div class="wrap"><h1 class="tt">${esc(d.t.name)}</h1>${champ(d)}
    <div class="bracket-scroll">${bracketHtml(d)}</div>
    ${d.matches.some(m => m.kind === 'sc') ? `<h2 class="sec silver-h">Silver Cup <span class="muted small">Verlierer der 1. Runde</span></h2><div class="bracket-scroll">${bracketHtml(d, 'sc')}</div>` : ''}
    <p class="muted small">Auf dem Handy waagerecht wischen.</p></div>`);
}

// ---------- Schweizer System ----------
function swCard(d, m) {
  const row = i => {
    const id = i ? m.player_b : m.player_a;
    if (!id) return `<div class="row bye"><span class="seed"></span><span class="nm">Freilos</span><span class="lg"></span></div>`;
    const fin = ['done', 'wo', 'bye'].includes(m.status);
    const win = fin && m.winner === id, lose = fin && m.winner && m.winner !== id;
    const legs = m.status === 'done' ? (i ? m.legs_b : m.legs_a) : m.st ? m.st.legs[i] : m.status === 'wo' && lose ? 'w.o.' : '';
    return `<div class="row ${win ? 'w' : ''} ${lose ? 'l' : ''}"><span class="seed"></span><span class="nm">${esc(d.pname(id))}</span><span class="lg">${legs}</span></div>`;
  };
  const badge = ['live', 'review'].includes(m.status) ? `<span class="mbadge">● Board ${m.board}</span>` : '';
  return `<div class="match ${m.status}">${badge}${row(0)}${row(1)}</div>`;
}

function swissBaum(d) {
  const sw = d.matches.filter(m => m.kind === 'sw');
  const total = d.t.swiss.rounds;
  let cols = '';
  for (let r = 0; r < total; r++) {
    const ms = sw.filter(m => m.round === r).sort((a, b) => a.idx - b.idx);
    cols += `<section class="sw-col"><h3>Runde ${r + 1}<span>${ms.length ? `${ms.filter(m => ['done', 'wo', 'bye'].includes(m.status)).length}/${ms.length}` : 'offen'}</span></h3>
      ${ms.length ? ms.map(m => swCard(d, m)).join('') : '<p class="muted small">Noch nicht ausgelost.</p>'}</section>`;
  }
  const hasFinal = d.matches.some(m => m.kind === 'ko');
  return `<div class="wrap"><h1 class="tt">${esc(d.t.name)}</h1>${champ(d)}
    <h2 class="sec">Schweizer System · ${d.swiss.rounds} von ${total} Runden</h2><div class="sw-rounds">${cols}</div>
    ${hasFinal ? `<h2 class="sec">KO-Finale</h2><div class="bracket-scroll">${bracketHtml(d)}</div>` : ''}
    <p class="muted small">Auf dem Handy waagerecht wischen.</p></div>`;
}

function swissTable(d, limit) {
  const list = d.swiss.list.slice(0, limit || 999);
  const st = new Map(d.stats.map(p => [p.id, p]));
  return `<div class="tbl-scroll"><table class="tbl"><thead><tr><th>#</th><th>Spieler</th><th>Pkt</th><th>Buchholz</th><th>Sp</th><th>S</th><th>N</th><th>Legs</th><th>+/−</th><th>Ø</th>
    ${limit ? '' : `<th>HF</th>${BUCKETS.map(b => `<th>${b === 180 ? '180' : b + '+'}</th>`).join('')}`}</tr></thead><tbody>
    ${list.map(p => { const df = p.lf - p.la, x = st.get(p.id) || { sc: {}, hf: 0 }; return `<tr><td class="pos">${p.rank}</td>
      <td><a class="pl" href="#spieler/${p.id}">${esc(p.name)}</a>${p.withdrawn ? ' <span class="st">Zurückgezogen</span>' : ''}${p.start ? ` <span class="muted small">(+${p.start} Start)</span>` : ''}</td>
      <td class="num pts">${p.pts}</td><td class="num">${p.buch}</td><td class="num">${p.sp}</td><td class="num">${p.s}</td><td class="num">${p.n}</td>
      <td class="num">${p.lf}:${p.la}</td><td class="num">${df > 0 ? '+' : df < 0 ? '−' : ''}${Math.abs(df)}</td><td class="num">${fmt(p.avg)}</td>
      ${limit ? '' : `<td class="num">${x.hf || '–'}</td>${BUCKETS.map(b => `<td class="num ${b === 180 && x.sc[b] ? 'hot' : ''}">${x.sc[b] || '–'}</td>`).join('')}`}</tr>`; }).join('')}
    </tbody></table></div>`;
}

// ---------- Tabelle & Highlights ----------
export const BUCKETS = [80, 100, 120, 140, 160, 180];
export function tabelle(main) {
  return mount(main, d => {
    const list = d.stats;
    const board = (title, items, empty) => `<section class="hl"><h3>${title}</h3>${items.length
      ? `<div class="hl-top"><span class="v">${items[0].v}</span><span class="who">${esc(items[0].name)}</span></div><ol>${items.slice(1, 5)
        .map((x, i) => `<li><span>${i + 2}. ${esc(x.name)}</span><span class="v">${x.v}</span></li>`).join('')}</ol>`
      : `<p class="muted small">${empty}</p>`}</section>`;
    const hfs = list.flatMap(p => p.hfs.map(v => ({ name: p.name, v }))).sort((a, b) => b.v - a.v);
    const by = (key, f, asc) => list.filter(p => p[key]).sort((a, b) => asc ? a[key] - b[key] : b[key] - a[key]).map(p => ({ name: p.name, v: f(p[key]) }));
    const status = p => d.league ? `<span class="st">${esc(d.league.teams[p.team - 1] || '')}</span>` : p.place ? `<span class="st ${p.place === 1 ? 'champ-st' : ''}">${p.place}. Platz</span>`
      : p.silver === 'win' ? '<span class="st champ-st silver-st">Silver-Cup-Sieger</span>'
      : p.withdrawn ? '<span class="st">Zurückgezogen</span>'
      : p.silver === 'in' ? '<span class="st in">Im Silver Cup</span>'
      : p.out !== null ? `<span class="st">Aus · ${esc(roundName(d.t, { kind: 'ko', round: p.out }))}</span>`
      : `<span class="st in">Im ${esc(roundName(d.t, { kind: 'ko', round: p.reach }))}</span>`;
    return `<div class="wrap"><h1 class="tt">${esc(d.t.name)}</h1>
      <h2 class="sec">Highlights</h2><div class="hls">
      ${board('High Finishes (101–170)', hfs.map(x => ({ name: x.name, v: x.v })), 'Noch kein Highfinish.')}
      ${board('Bester Average (Spiel)', by('bestAvg', fmt), 'Noch kein Spiel beendet.')}
      ${board('180er', by('t180', v => v + '×'), 'Noch keine 180.')}
      ${board('Kürzestes Leg', by('best', v => v + ' Darts', true), 'Noch kein Leg beendet.')}
      </div>
      ${d.t.mode === 'swiss' ? `<h2 class="sec">Tabelle · Schweizer System</h2>${swissTable(d)}
      <p class="muted small">Sieg 1 Punkt (auch Freilos und kampflos). Bei Gleichstand zählen Buchholz (Punkte aller Gegner), Leg-Differenz und Average. HF = höchstes Finish ab 101.</p></div>` : ''}
      ${d.t.mode === 'swiss' ? '' : `<h2 class="sec">Tabelle</h2>
      <div class="tbl-scroll"><table class="tbl"><thead><tr><th>#</th><th>Spieler</th><th>${d.league ? 'Team' : 'Status'}</th><th>Sp</th><th>S</th><th>N</th><th>Legs</th><th>+/−</th><th>Ø</th><th>HF</th>
      ${BUCKETS.map(b => `<th>${b === 180 ? '180' : b + '+'}</th>`).join('')}</tr></thead><tbody>
      ${list.map((p, i) => { const df = p.lf - p.la; return `<tr><td class="pos">${i + 1}</td><td><a class="pl" href="#spieler/${p.id}">${esc(p.name)}</a></td><td>${status(p)}</td>
        <td class="num">${p.sp}</td><td class="num">${p.s}</td><td class="num">${p.n}</td><td class="num">${p.lf}:${p.la}</td>
        <td class="num">${df > 0 ? '+' : df < 0 ? '−' : ''}${Math.abs(df)}</td><td class="num">${fmt(p.avg)}</td><td class="num">${p.hf || '–'}</td>
        ${BUCKETS.map(b => `<td class="num ${b === 180 && p.sc[b] ? 'hot' : ''}">${p.sc[b] || '–'}</td>`).join('')}</tr>`; }).join('')}
      </tbody></table></div>
      ${d.league ? '<p class="muted small">Liga: Statistik nur aus den Einzeln, Doppel zählen fürs Team.</p>' : ''}<p class="muted small">Ø über alle Aufnahmen im Turnier. HF = höchstes Finish ab 101. 80+ zählt 80–99, 100+ zählt 100–119 usw. Alles entsteht automatisch aus dem Scorer.</p></div>`}`;
  });
}

// ---------- Halle (Großbild für Monitor/Beamer) ----------
// Oben immer die Boards, unten wechseln alle 20 Sekunden: Infos ↔ Turnierbaum
export function halle(main) {
  document.body.classList.add('hall');
  let data = null, panel = 0;
  const draw = () => {
    if (!data) { main.innerHTML = noData; return; }
    const d = data;
    const boards = []; for (let b = 1; b <= d.t.boards; b++) boards.push(boardTile(d, b, true));
    const hfs = d.stats.flatMap(p => p.hfs.map(v => ({ name: p.name, v }))).sort((a, b) => b.v - a.v).slice(0, 3);
    const t180 = d.stats.filter(p => p.t180).sort((a, b) => b.t180 - a.t180).slice(0, 3);
    const now = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    const info = `<div class="hall-row">
        <section><h2 class="sec">Als Nächstes</h2>${queue(d, 5)}</section>
        <section><h2 class="sec">Zuletzt beendet</h2>${recent(d, 5) || '<p class="muted">Noch kein Ergebnis.</p>'}</section>
        <section><h2 class="sec">Highlights</h2><ol class="list">
          ${hfs.map(x => `<li><span>High Finish · ${esc(x.name)}</span><b>${x.v}</b></li>`).join('')}
          ${t180.map(p => `<li><span>180er · ${esc(p.name)}</span><b>${p.t180}×</b></li>`).join('')}
          ${!hfs.length && !t180.length ? '<li class="muted">Noch keine Highlights.</li>' : ''}</ol></section>
        <section class="hall-qr"><img src="img/qr-live.png" alt="QR-Code zur Live-Ansicht"><div><b>Live auf dem Handy</b><span class="muted">vynen26.de</span></div></section></div>`;
    main.innerHTML = `<div class="hall-wrap">
      <header class="hall-h"><img class="v-logo hall-logo" src="img/vynen26.png" alt="Vynen 26"><img class="bf-logo hall-logo" src="img/bigfish.png" alt="Big Fish VyMa"><h1>${esc(d.t.name)}</h1><span class="clock">${now}</span>
        <button class="btn sm" data-fs type="button">Vollbild</button><a class="btn sm" href="#live">Schließen</a></header>
      ${champ(d)}${d.league ? leagueScore(d, true) : ''}
      <div class="hall-boards b${Math.min(d.t.boards, 8)}">${boards.join('')}</div>
      <div class="hall-panel">${panel === 0 ? info
        : d.league ? `<h2 class="sec">Spielbericht</h2><div class="lg-report hall-lg">${leagueReport(d, true)}</div>`
        : d.t.mode === 'swiss' && !d.matches.some(m => m.kind === 'ko')
          ? `<h2 class="sec">Tabelle · Runde ${d.swiss.rounds} von ${d.t.swiss.rounds}</h2><div class="hall-tbl">${swissTable(d, 12)}</div>`
          : panel === 2 ? `<h2 class="sec">Silver Cup</h2><div class="hall-bk">${bracketHtml(d, 'sc')}</div>`
          : `<h2 class="sec">${d.t.mode === 'swiss' ? 'KO-Finale' : 'Turnierbaum'}</h2><div class="hall-bk">${bracketHtml(d)}</div>`}</div>
      <div class="hall-dots">${Array.from({ length: npanel(d) }, (_, k) => `<span class="${panel === k ? 'on' : ''}"></span>`).join('')}</div></div>`;
    fit(); fitPage();
  };
  const fit = () => requestAnimationFrame(() => {
    const box = main.querySelector('.hall-bk'), bk = box && box.querySelector('.bk');
    if (!bk) return;
    const sc = Math.min(1.6, box.clientWidth / bk.offsetWidth, (window.innerHeight - box.getBoundingClientRect().top - 40) / bk.offsetHeight);
    bk.style.transform = `scale(${Math.max(0.3, sc)})`; bk.style.transformOrigin = 'top left';
    box.style.height = bk.offsetHeight * Math.max(0.3, sc) + 'px';
  });
  // Ganze Hallenansicht auf einen Bildschirm (Fernseher) einpassen: verkleinern statt scrollen
  const fitPage = () => requestAnimationFrame(() => {
    const w = main.querySelector('.hall-wrap'); if (!w) return;
    w.style.transform = ''; w.style.width = ''; let s = 1;
    for (let i = 0; i < 4; i++) {
      w.style.width = Math.round(window.innerWidth / s) + 'px';
      const ns = Math.min(1, window.innerHeight / w.scrollHeight);
      if (Math.abs(ns - s) < 0.005) { s = ns; break; } s = ns;
    }
    w.style.width = Math.round(window.innerWidth / s) + 'px';
    w.style.transformOrigin = 'top left'; w.style.transform = s < 1 ? `scale(${s})` : '';
  });
  const stop = watchTournament(d => { data = d; draw(); }, () => {});
  const rot = setInterval(() => { panel = (panel + 1) % (data ? npanel(data) : 2); draw(); }, 20000);
  const tick = setInterval(() => { const c = main.querySelector('.clock'); if (c) c.textContent = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }, 15000);
  const onClick = e => { if (e.target.closest('[data-fs]')) { const el = document.documentElement; if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); } };
  main.addEventListener('click', onClick);
  const onRs = () => { fit(); fitPage(); };
  window.addEventListener('resize', onRs);
  main.innerHTML = '<p class="muted pd">Lade Turnier …</p>';
  return () => { stop(); clearInterval(rot); clearInterval(tick); main.removeEventListener('click', onClick); window.removeEventListener('resize', onRs); document.body.classList.remove('hall'); };
}
