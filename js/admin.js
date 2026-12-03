// Turnierleitung: Login, Turnier anlegen, Spiele auf Boards legen und PINs vergeben.
import { sb, rpc, latestTournament, loadTournament, loadVisits, esc, store } from './db.js';
import { swissStandings, swissPairing, suggestRounds } from './swiss.js';
import { setTheme, currentTheme } from './theme.js';
import { roundCfg, roundName, OUT_LABEL } from './rules.js';

const ERR = {
  not_admin: 'Dieses Konto ist nicht als Turnierleitung freigeschaltet.',
  not_ready: 'Das Spiel ist nicht spielbereit.',
  board_busy: 'Auf diesem Board läuft bereits ein Spiel.',
  bad_board: 'Dieses Board gibt es nicht.',
  already_started: 'Auf diesem Spiel wurde schon geworfen. Freigeben geht nicht mehr.',
  next_started: 'Das Folgespiel läuft schon oder ist beendet. Erst dieses zurücksetzen.',
  bad_result: 'Ungültiges Ergebnis: Ein Spieler braucht genau die nötigen Legs, der andere weniger.',
  match_running: 'Der Spieler steht gerade in einem laufenden Spiel. Erst das Ergebnis eintragen oder das Spiel zurücksetzen.',
  no_free_slot: 'Kein Freilos mehr frei, in das nachgemeldet werden kann (oder das Folgespiel läuft schon).',
  empty_name: 'Bitte einen Namen eingeben.',
  round_open: 'Es laufen noch Spiele dieser Runde.',
  rematch: 'Diese Paarung gab es schon.',
  stale_round: 'Die Runde wurde inzwischen schon ausgelost. Seite neu geladen.',
  all_rounds_done: 'Alle Runden sind gespielt.',
  bad_pairs: 'Die Auslosung passt nicht zu den aktiven Spielern. Bitte neu auslosen.',
  rounds_open: 'Erst alle Schweizer Runden fertig spielen.',
  final_started: 'Das KO-Finale läuft schon. Nachmelden ist nicht mehr möglich.',
  bad_rounds: 'Rundenzahl zwischen 1 und 20 wählen.',
  min_2_players: 'Mindestens zwei Spieler eintragen.',
  max_128_players: 'Maximal 128 Spieler.',
  duplicate: 'Dieser Name ist schon angemeldet.',
  not_test: 'Nur Testturniere können gelöscht werden.',
  need_2_teams: 'Bitte beide Teamnamen eintragen.',
  already_started: 'Das Spiel läuft schon. Erst unter „Korrekturen“ zurücksetzen.',
  name_too_long: 'Name zu lang (max. 40 Zeichen).',
};
const errText = e => ERR[(e && (e.message || '').trim())] || (e && e.message) || 'Unbekannter Fehler.';

export async function startAdmin(main) {
  let alive = true, ch = null, tab = 'boards', msg = '', pins = {}, data = null, timer = null, preview = null, regs = [], regInfo = null, takeOver = null, editReg = null, bpins = [], costs = null, costTimer = null, log = [], seenAt = null, prevSeen = null, logOpen = false, me = null;

  const { data: { session } } = await sb.auth.getSession();
  if (session && store.get('vynen-recovery', false)) return newPwView();
  if (!session) return loginView();
  const isAdmin = await rpc('am_admin', {}).catch(() => false);
  if (!isAdmin) return claimView();
  me = session.user.id;
  await loadAll();
  draw();
  ch = sb.channel('admin')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, () => soon())
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'audit_log' }, ev => {
      const e = ev.new; if (!e || log.some(x => x.id === e.id)) return;
      log.unshift(e); log = log.slice(0, 150);
      if (e.user_id !== me) toast(e);
      updateLog();
    })
    .subscribe();
  return () => { alive = false; clearTimeout(timer); if (ch) sb.removeChannel(ch); };

  // ---------- Benachrichtigungen (Änderungsprotokoll) ----------
  function unread() { return log.filter(e => e.user_id !== me && (!seenAt || e.at > seenAt)).length; }
  function bellHtml() { const n = unread(); return `🔔 Änderungen${n ? ` <span class="cnt">${n > 99 ? '99+' : n}</span>` : ''}`; }
  function when(at) {
    const d = new Date(at), diff = (Date.now() - d) / 60000;
    if (diff < 1) return 'gerade eben';
    if (diff < 60) return `vor ${Math.round(diff)} Min`;
    const today = d.toDateString() === new Date().toDateString();
    return (today ? '' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ') + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }
  function whoTxt(e) { return e.user_id === me ? 'Du' : esc(e.who || 'unbekannt'); }
  function logHtml() {
    const items = log.slice(0, 100);
    return `<section class="card logp"><div class="logp-h"><h2 class="sec">Änderungen</h2><span class="muted small">Neue Änderungen anderer sind markiert</span></div>
      <ol class="logl">${items.map(e => `<li class="${e.user_id !== me && (!prevSeen || e.at > prevSeen) ? 'new' : ''} ${e.user_id === me ? 'mine' : ''}">
        <span class="lw">${when(e.at)}</span><span class="la"><b>${whoTxt(e)}</b> · ${esc(e.action)}</span></li>`).join('') || '<li class="muted">Noch keine Änderungen.</li>'}</ol></section>`;
  }
  function updateLog() {
    const b = main.querySelector('#bell'); if (b) { b.innerHTML = bellHtml(); b.classList.toggle('on', logOpen); b.setAttribute('aria-expanded', logOpen); }
    const box = main.querySelector('#logbox'); if (box) box.innerHTML = logOpen ? logHtml() : '';
  }
  function toast(e) {
    let host = document.querySelector('.ntoasts');
    if (!host) { host = document.createElement('div'); host.className = 'ntoasts'; host.setAttribute('role', 'status'); document.body.appendChild(host); }
    const t = document.createElement('div'); t.className = 'ntoast';
    t.innerHTML = `<b>${esc(e.who || 'Jemand')}</b><span>${esc(e.action)}</span>`;
    t.onclick = () => { logOpen = true; prevSeen = seenAt; seenAt = new Date().toISOString(); rpc('admin_seen', {}).catch(() => {}); updateLog(); t.remove(); };
    host.appendChild(t);
    setTimeout(() => t.classList.add('out'), 6000); setTimeout(() => t.remove(), 6600);
  }

  // ---------- Login ----------
  function loginView(note = '') {
    main.innerHTML = `<div class="adm-box"><h2>Turnierleitung</h2>
      <form id="lf" class="form">
        <label for="em">E-Mail</label><input id="em" type="email" autocomplete="username" required>
        <label for="pw">Passwort</label><input id="pw" type="password" autocomplete="current-password" minlength="8" required>
        ${note ? `<p class="note" role="alert">${esc(note)}</p>` : ''}
        <button class="btn pri" type="submit">Anmelden</button>
        <button class="btn" type="button" id="su">Konto anlegen</button>
        <button class="btn ghost" type="button" id="fp">Passwort vergessen?</button>
      </form><p class="muted small">Konto anlegen nur beim ersten Mal. Danach mit dem Einrichtungscode freischalten.</p></div>`;
    const f = main.querySelector('#lf');
    f.onsubmit = async e => {
      e.preventDefault();
      const { error } = await sb.auth.signInWithPassword({ email: f.em.value.trim(), password: f.pw.value });
      if (error) return loginView(error.message.includes('Email not confirmed') ? 'Bitte zuerst den Link in der Bestätigungs-Mail öffnen.' : 'Anmeldung fehlgeschlagen. E-Mail oder Passwort falsch.');
      store.del('vynen-recovery'); reload();
    };
    // Passwort vergessen: Mail mit Link; geändert wird erst, wenn im Link ein neues Passwort gesetzt wird
    main.querySelector('#fp').onclick = async () => {
      const em = f.em.value.trim();
      if (!em || !f.em.checkValidity()) return loginView('Bitte oben zuerst deine E-Mail eintragen, dann „Passwort vergessen?“ tippen.');
      const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname + '?reset=1' });
      loginView(error ? 'Mail konnte nicht gesendet werden: ' + error.message : 'Mail ist unterwegs. Link darin öffnen und ein neues Passwort festlegen. Bis dahin bleibt das alte gültig.');
    };
    main.querySelector('#su').onclick = async () => {
      if (!f.reportValidity()) return;
      const { data: d, error } = await sb.auth.signUp({ email: f.em.value.trim(), password: f.pw.value,
        options: { emailRedirectTo: location.origin + location.pathname + '#admin' } });
      if (error) return loginView('Konto konnte nicht angelegt werden: ' + error.message);
      if (!d.session) return loginView('Konto angelegt. Bitte den Link in der Bestätigungs-Mail öffnen und dich dann anmelden.');
      reload();
    };
    return () => {};
  }

  // Neues Passwort nach Klick auf den Link aus der Mail
  function newPwView(note = '') {
    main.innerHTML = `<div class="adm-box"><h2>Neues Passwort</h2>
      <form id="np" class="form"><label for="p1">Neues Passwort (mind. 8 Zeichen)</label><input id="p1" type="password" autocomplete="new-password" minlength="8" required>
        <label for="p2">Nochmal eingeben</label><input id="p2" type="password" autocomplete="new-password" minlength="8" required>
        ${note ? `<p class="note" role="alert">${esc(note)}</p>` : ''}
        <button class="btn pri" type="submit">Passwort speichern</button><button class="btn ghost" type="button" id="npx">Abbrechen</button></form></div>`;
    const f = main.querySelector('#np');
    f.onsubmit = async e => {
      e.preventDefault();
      if (f.p1.value !== f.p2.value) return newPwView('Die beiden Passwörter sind nicht gleich.');
      const { error } = await sb.auth.updateUser({ password: f.p1.value });
      if (error) return newPwView('Speichern fehlgeschlagen: ' + error.message);
      store.del('vynen-recovery'); reload();
    };
    main.querySelector('#npx').onclick = async () => { store.del('vynen-recovery'); await sb.auth.signOut(); reload(); };
    return () => {};
  }

  function claimView(note = '') {
    main.innerHTML = `<div class="adm-box"><h2>Freischalten</h2>
      <p class="muted">Gib den Einrichtungscode ein, um dieses Konto zur Turnierleitung zu machen. Er gilt nur einmal.</p>
      <form id="cf" class="form"><label for="code">Einrichtungscode</label><input id="code" autocomplete="off" required>
      ${note ? `<p class="note" role="alert">${esc(note)}</p>` : ''}
      <button class="btn pri" type="submit">Freischalten</button><button class="btn" type="button" id="lo">Abmelden</button></form></div>`;
    const f = main.querySelector('#cf');
    f.onsubmit = async e => {
      e.preventDefault();
      const ok = await rpc('claim_admin', { p_code: f.code.value.trim().toUpperCase() }).catch(() => false);
      if (!ok) return claimView('Code ungültig.');
      reload();
    };
    main.querySelector('#lo').onclick = async () => { await sb.auth.signOut(); reload(); };
    return () => {};
  }

  function reload() { window.dispatchEvent(new HashChangeEvent('hashchange')); }

  // ---------- Daten ----------
  async function loadRegs() {
    const [r, s] = await Promise.all([
      sb.from('registrations').select('*').order('created_at'),
      sb.from('reg_settings').select('*').eq('id', 1).single(),
    ]);
    regs = r.data || []; regInfo = s.data || { open: true, deadline: null, fee: 10 };
    const c = await sb.from('admin_prefs').select('costs, seen_at').maybeSingle(); // nur die eigene Zeile (RLS)
    costs = c.data ? c.data.costs : null;
    seenAt = c.data ? c.data.seen_at : null;
    const l = await sb.from('audit_log').select('*').order('id', { ascending: false }).limit(150);
    log = l.data || [];
  }
  async function loadAll() {
    await loadRegs().catch(() => {});
    const t = await latestTournament();
    if (!t) { data = null; tab = 'new'; return; }
    data = await loadTournament(t.id);
    if (t.mode === 'swiss') {
      data.visits = await loadVisits(data.matches.filter(m => m.kind === 'sw').map(m => m.id));
      data.sw = swissStandings(data.players, data.matches, data.visits);
    }
    const bp = await sb.from('board_pins').select('*').order('board'); bpins = bp.data || [];
    const ids = data.matches.filter(m => ['live', 'review'].includes(m.status)).map(m => m.id);
    pins = {};
    if (ids.length) {
      const { data: p } = await sb.from('match_pins').select('match_id,pin,active').in('match_id', ids);
      for (const x of p || []) if (x.active) pins[x.match_id] = x.pin;
    }
  }
  function soon() { clearTimeout(timer); timer = setTimeout(async () => { if (!alive) return; await loadAll(); if (tab === 'boards' && !leagueDirty()) draw(); }, 300); }

  // ---------- Ansicht ----------
  function draw() {
    const TABS = [['boards', 'Boards', !data], ['fix', 'Korrekturen', !data], ['reg', `Anmeldungen (${regs.length})`, false], ['new', 'Neues Turnier', false]];
    const tabs = `<label class="adm-tabsel"><span class="flabel">Bereich</span><select id="tabsel" aria-label="Bereich der Turnierleitung">${TABS.map(([k, l, dis]) =>
      `<option value="${k}" ${tab === k ? 'selected' : ''} ${dis ? 'disabled' : ''}>${l}</option>`).join('')}</select></label>`;
    main.innerHTML = `<div class="wrap adm"><div class="adm-head"><h1 class="tt">Turnierleitung</h1><div class="bbtns adm-actions"><button class="btn sm bell ${logOpen ? 'on' : ''}" id="bell" aria-expanded="${logOpen}">${bellHtml()}</button>
        <div class="adm-menu"><button class="btn sm" id="amb" aria-haspopup="true" aria-expanded="false" aria-controls="amm">☰ Menü ▾</button>
          <div class="adm-menu-list" id="amm" hidden>
            <button class="theme-btn" id="th" ${data ? '' : 'disabled'}>${currentTheme() === 'bigfish' ? 'Design: Vynen 26' : 'Design: Big Fish VyMa'}</button>
            <a href="#halle">Hallen-Anzeige</a>${data ? '<a href="#druck">Notfall-Paket</a>' : ''}
            <button id="lo">Abmelden</button></div></div></div></div>
      <div id="logbox">${logOpen ? logHtml() : ''}</div>
      ${tabs}${data && data.t.is_test ? `<div class="note testbar"><span><b>Testturnier</b> · Generalprobe. Wenn ihr fertig seid, hier löschen. Danach ist wieder das echte Turnier aktiv.</span>
        <button class="btn sm warn" id="deltest">Testturnier löschen</button></div>` : ''}${msg ? `<p class="note" role="alert">${esc(msg)}</p>` : ''}<div id="body"></div></div>`;
    main.querySelector('#lo').onclick = async () => { await sb.auth.signOut(); reload(); };
    const amb = main.querySelector('#amb'), amm = main.querySelector('#amm');
    const closeM = () => { amm.hidden = true; amb.setAttribute('aria-expanded', 'false'); };
    amb.onclick = e => { e.stopPropagation(); amm.hidden = !amm.hidden; amb.setAttribute('aria-expanded', String(!amm.hidden)); };
    main.addEventListener('click', e => { if (!e.target.closest('.adm-menu')) closeM(); });
    main.querySelector('#bell').onclick = async () => {
      logOpen = !logOpen;
      if (logOpen) { prevSeen = seenAt; seenAt = new Date().toISOString(); rpc('admin_seen', {}).catch(() => {}); }
      updateLog();
    };
    main.querySelector('#th').onclick = async () => {
      const next = currentTheme() === 'bigfish' ? 'vynen' : 'bigfish';
      try { await rpc('admin_set_theme', { p_tournament: data.t.id, p_theme: next }); setTheme(next);
        msg = next === 'bigfish' ? 'Big Fish VyMa Design ist für alle aktiv.' : 'Vynen Design ist für alle aktiv.'; }
      catch (err) { msg = errText(err); }
      draw();
    };
    main.querySelector('#tabsel').onchange = async e => { tab = e.target.value; msg = ''; if (tab === 'reg') await loadRegs().catch(() => {}); draw(); };
    const dt = main.querySelector('#deltest');
    if (dt) dt.onclick = async () => {
      if (!dt.dataset.sure) { dt.dataset.sure = '1'; dt.textContent = 'Wirklich alles vom Test löschen?'; return; }
      try { await rpc('admin_delete_test', { p_tournament: data.t.id }); msg = 'Testturnier gelöscht.'; tab = 'boards'; await loadAll(); }
      catch (err) { msg = errText(err); }
      draw();
    };
    const body = main.querySelector('#body');
    if (tab === 'new') newForm(body); else if (tab === 'reg') regTab(body); else if (tab === 'fix') { fixes(body); dangerZone(body); } else boards(body);
  }

  function boards(body) {
    const { t, players, matches } = data;
    const nm = id => esc((players.find(p => p.id === id) || {}).name || 'offen');
    const ready = matches.filter(m => m.status === 'ready').sort((a, b) => a.round - b.round || (a.kind > b.kind ? 1 : -1) || a.idx - b.idx);
    const busy = new Set(matches.filter(m => ['live', 'review'].includes(m.status)).map(m => m.board));
    const free = []; for (let b = 1; b <= t.boards; b++) if (!busy.has(b)) free.push(b);
    let h = checklist() + `<h2 class="sec">${esc(t.name)} · Boards</h2><div class="boards">`;
    for (let b = 1; b <= t.boards; b++) {
      const m = matches.find(x => x.board === b && ['live', 'review'].includes(x.status));
      if (!m) { h += `<article class="bd free"><div class="bd-no">${b}</div><p class="muted">Frei</p></article>`; continue; }
      h += `<article class="bd"><div class="bd-h"><span class="bd-no">${b}</span><span class="muted">${esc(roundName(t, m))}</span>
        ${m.status === 'review' ? '<span class="tag gold">Prüfen</span>' : '<span class="tag live">Live</span>'}</div>
        <div class="bd-p"><span class="n">${nm(m.player_a)}</span><span class="l">${m.legs_a}</span><span></span></div>
        <div class="bd-p"><span class="n">${nm(m.player_b)}</span><span class="l">${m.legs_b}</span><span></span></div>
        <div class="pinline"><span class="muted">PIN</span><b>${esc(pins[m.id] || '––––')}</b>
        <button class="btn sm" data-un="${m.id}">Freigeben</button></div></article>`;
    }
    h += `</div>`;
    const now = new Date();
    h += `<h2 class="sec">Tablet-PINs (Board-PIN, 24 h)</h2><p class="muted small">Einmal pro Tablet eingeben (Schiri → Board-PIN). Die 24 Stunden laufen ab der ersten Eingabe. Danach öffnet jedes Spiel auf dem Board automatisch, ohne Spiel-PIN. „Neu“ meldet das Tablet ab.</p><div class="bpins">`;
    for (let b = 1; b <= t.boards; b++) {
      const x = bpins.find(p => p.board === b);
      const st = !x ? 'Noch keiner' : !x.expires_at ? 'Noch nicht benutzt'
        : new Date(x.expires_at) < now ? '<span class="warn-t">Abgelaufen</span>'
        : 'Aktiv bis ' + new Date(x.expires_at).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
      h += `<div class="bpin"><div class="h"><span class="bd-no">${b}</span><button class="btn sm ${x ? '' : 'pri'}" data-bpin="${b}">${x ? 'Neu' : 'Erzeugen'}</button></div>
        ${x ? `<b class="pv">${esc(x.pin)}</b>` : ''}<span class="muted small">${st}</span></div>`;
    }
    h += `</div>`;
    if (t.mode === 'swiss') h += swissPanel();
    if (t.mode === 'league') h += leaguePanel();
    h += `<h2 class="sec">Spielbereit</h2>`;
    if (!ready.length) h += '<p class="muted">Kein Spiel wartet gerade.</p>';
    else h += `<ol class="list adm-q">${ready.map(m => {
      const cfg = roundCfg(t, m);
      return `<li><div><b>${nm(m.player_a)}</b> <i>vs</i> <b>${nm(m.player_b)}</b><div class="muted small">${esc(roundName(t, m))} · Best of ${cfg.bo} Legs · ${cfg.start} ${OUT_LABEL[cfg.out]}</div></div>
        <div class="bbtns">${free.length ? free.map(b => `<button class="btn sm pri" data-as="${m.id}" data-b="${b}">Board ${b}</button>`).join('') : '<span class="muted small">alle Boards belegt</span>'}</div></li>`;
    }).join('')}</ol>`;
    body.innerHTML = h;
    const chk = body.querySelector('#chkl');
    if (chk) {
      chk.ontoggle = () => store.set('vynen-check-open-' + data.t.id, chk.open);
      chk.onchange = e => { const c = e.target.closest('[data-chk]'); if (!c) return;
        const k = 'vynen-check-' + data.t.id, v = store.get(k, {}); v[c.dataset.chk] = c.checked; store.set(k, v); c.closest('li').classList.toggle('ok', c.checked);
        const n = chk.querySelectorAll('li.ok').length, all = chk.querySelectorAll('li').length, cnt = chk.querySelector('.cnt'); cnt.textContent = `${n}/${all}`; cnt.classList.toggle('ok', n === all); };
    }
    body.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.as) {
          b.disabled = true;
          const pin = await rpc('admin_assign_board', { p_match: b.dataset.as, p_board: Number(b.dataset.b) });
          msg = `Board ${b.dataset.b} gestartet · PIN ${pin}`;
        }
        if (b.dataset.bpin) {
          const ex = bpins.find(p => p.board === Number(b.dataset.bpin));
          if (ex && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tablet abmelden?'; b.classList.add('warn'); return; }
          const pin = await rpc('admin_board_pin', { p_board: Number(b.dataset.bpin) });
          msg = `Board-PIN für Board ${b.dataset.bpin}: ${pin}`;
        }
        if (b.dataset.un) { await rpc('admin_unassign', { p_match: b.dataset.un }); msg = 'Board freigegeben.'; }
        if (b.dataset.lgb !== undefined) {
          b.disabled = true; let n = 0;
          for (const row of body.querySelectorAll(`.lg-row[data-block="${b.dataset.lgb}"]`)) {
            const [ia, ib] = row.querySelectorAll('input');
            if (!ia || (ia.value.trim() === ia.dataset.orig && ib.value.trim() === ib.dataset.orig)) continue;
            await rpc('admin_league_set', { p_match: row.dataset.m, p_a: ia.value, p_b: ib.value }); n++;
          }
          msg = n ? `${n} Spiel${n > 1 ? 'e' : ''} gespeichert.` : 'Nichts geändert.';
        }
        if (b.dataset.sw === 'preview') { preview = swissPairing(data.sw); if (!preview) msg = 'Keine gültige Auslosung möglich.'; draw(); return; }
        if (b.dataset.sw === 'cancel') { preview = null; draw(); return; }
        if (b.dataset.sw === 'go' && preview) {
          await rpc('admin_swiss_pair', { p_tournament: t.id, p_round: data.sw.rounds + 1, p_pairs: preview.pairs,
            p_bye: preview.bye, p_allow_rematch: preview.rematch });
          msg = `Runde ${data.sw.rounds + 1} ausgelost.`; preview = null;
        }
        if (b.dataset.sw === 'final') {
          const top = data.sw.list.filter(p => !p.withdrawn).map(p => p.id);
          await rpc('admin_swiss_final', { p_tournament: t.id, p_players: top.slice(0, t.size) });
          msg = `KO-Finale der Top ${t.size} gestartet.`;
        }
        await loadAll(); draw();
      } catch (err) { preview = null; msg = errText(err); await loadAll().catch(() => {}); draw(); }
    };
    const af = body.querySelector('#swadd');
    if (af) af.onsubmit = async e => {
      e.preventDefault();
      try { await rpc('admin_swiss_add', { p_tournament: t.id, p_name: af.querySelector('input').value });
        msg = 'Spieler nachgemeldet. Er wird ab der nächsten Auslosung berücksichtigt.'; preview = null; await loadAll(); draw(); }
      catch (err) { msg = errText(err); draw(); }
    };
  }

  // ---------- Turniertag-Checkliste (vieles hakt sich selbst ab) ----------
  function checklist() {
    const t = data.t, man = store.get('vynen-check-' + t.id, {});
    const deadlinePassed = regInfo && regInfo.deadline && new Date(regInfo.deadline + 'T23:59:59') < new Date();
    const pinsAll = Array.from({ length: t.boards }, (_, i) => bpins.find(p => p.board === i + 1));
    const items = [
      ['reg', 'Online-Anmeldung geschlossen', regInfo && (!regInfo.open || deadlinePassed), 'Anmeldungen'],
      ['paid', 'Alle Spieler haben bezahlt', regs.length > 0 && regs.every(r => r.paid), 'Anmeldungen'],
      ['real', 'Echtes Turnier angelegt (kein Testturnier)', !t.is_test, null],
      ['pins', 'Board-PINs für alle Boards erzeugt', pinsAll.every(Boolean), null],
      ['tabs', 'Alle Tablets mit Board-PIN angemeldet', pinsAll.every(p => p && p.expires_at), null],
      ['cost', 'Kosten für Getränke & Currywurst eingetragen', costs !== null && costs !== undefined, 'Anmeldungen'],
      ['print', 'Notfall-Paket gedruckt', !!man.print, 'manual'],
      ['hall', 'Hallen-Anzeige läuft auf dem Bildschirm', !!man.hall, 'manual'],
      ['test', 'Generalprobe gemacht', !!man.test, 'manual'],
    ];
    const done = items.filter(i => i[2]).length;
    const openState = store.get('vynen-check-open-' + t.id, done < items.length);
    return `<details class="card chk-list" id="chkl" ${openState ? 'open' : ''}><summary><b>Turniertag-Checkliste</b> <span class="cnt ${done === items.length ? 'ok' : ''}">${done}/${items.length}</span></summary>
      <ul>${items.map(([k, l, ok, how]) => `<li class="${ok ? 'ok' : ''}">${how === 'manual'
        ? `<label><input type="checkbox" data-chk="${k}" ${ok ? 'checked' : ''}> ${l}</label>`
        : `<span class="ic" aria-hidden="true">${ok ? '✓' : '○'}</span> ${l}${!ok && how ? ` <span class="muted small">→ ${how}</span>` : ''}${ok ? '' : ''}`}</li>`).join('')}</ul>
      <p class="muted small">Häkchen ohne Kästchen setzen sich von selbst, sobald es erledigt ist.</p></details>`;
  }

  // ---------- Liga: Spieler pro Spiel eintragen ----------
  function leaguePanel() {
    const { t, players, matches } = data, L = t.league || { teams: ['Team A', 'Team B'], blocks: [] };
    const pl = new Map(players.map(p => [p.id, p]));
    const games = matches.filter(m => m.kind === 'lg').sort((a, b) => a.idx - b.idx);
    const sc = [0, 0]; for (const m of games) if (['done', 'wo'].includes(m.status) && m.winner) { const tm = (pl.get(m.winner) || {}).team; if (tm) sc[tm - 1]++; }
    const names = (team, pair) => [...new Set(players.filter(p => p.team === team && p.pair === pair).map(p => p.name))];
    const dl = (id, list) => `<datalist id="${id}">${list.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`;
    let h = `<h2 class="sec">Liga · ${esc(L.teams[0])} ${sc[0]} : ${sc[1]} ${esc(L.teams[1])}</h2>
      <p class="muted small">Spieler pro Spiel eintragen und mit „Speichern“ übernehmen. Danach erscheint das Spiel unter „Spielbereit“. Im Doppel beide Namen eintragen, z. B. „Max &amp; Tim“. Gestartete Spiele lassen sich nur über „Korrekturen“ zurücksetzen.</p>
      ${dl('lg-s1', names(1, false))}${dl('lg-s2', names(2, false))}${dl('lg-d1', names(1, true))}${dl('lg-d2', names(2, true))}`;
    L.blocks.forEach((bl, bi) => {
      const ms = games.filter(m => m.round === bi), dbl = bl.t === 'd', cfg = ms[0] ? roundCfg(t, ms[0]) : null;
      h += `<section class="card lg-adm"><h3>${dbl ? 'Doppel' : 'Einzel'} · Spiel ${ms[0] ? ms[0].idx + 1 : ''}–${ms.length ? ms[ms.length - 1].idx + 1 : ''}
        ${cfg ? `<span class="muted small">Best of ${cfg.bo} · ${cfg.start} ${OUT_LABEL[cfg.out]}</span>` : ''}</h3>
        <div class="lg-head"><span></span><span>${esc(L.teams[0])}</span><span></span><span>${esc(L.teams[1])}</span></div>`;
      for (const m of ms) {
        const na = m.player_a ? (pl.get(m.player_a) || {}).name || '' : '', nb = m.player_b ? (pl.get(m.player_b) || {}).name || '' : '';
        const edit = ['pending', 'ready'].includes(m.status);
        const res = m.status === 'done' ? `${m.legs_a}:${m.legs_b}` : m.status === 'wo' ? 'w.o.' : ['live', 'review'].includes(m.status) ? `B${m.board}` : m.status === 'ready' ? 'bereit' : '';
        const inp = (v, team) => edit ? `<input value="${esc(v)}" data-orig="${esc(v)}" maxlength="40" list="lg-${dbl ? 'd' : 's'}${team}" placeholder="${dbl ? 'Name & Name' : 'Name'}" aria-label="Spiel ${m.idx + 1} ${esc(L.teams[team - 1])}">`
          : `<b>${esc(v)}</b>`;
        h += `<div class="lg-row ${m.status}" data-m="${m.id}" data-block="${bi}"><span class="no">${m.idx + 1}</span>${inp(na, 1)}<span class="res">${res}</span>${inp(nb, 2)}</div>`;
      }
      h += ms.some(m => ['pending', 'ready'].includes(m.status)) ? `<button class="btn sm pri" data-lgb="${bi}">${dbl ? 'Doppel' : 'Einzel'} speichern</button>` : '';
      h += `</section>`;
    });
    return h;
  }
  function leagueDirty() { return [...main.querySelectorAll('.lg-row input')].some(i => i.value.trim() !== i.dataset.orig); }

  // ---------- Schweizer System ----------
  function swissPanel() {
    const { t, matches } = data, sw = data.sw, total = t.swiss.rounds;
    const nm = id => esc((data.players.find(p => p.id === id) || {}).name || '');
    const hasFinal = matches.some(m => m.kind === 'ko');
    const done = sw.rounds >= total && !sw.open;
    const endTxt = { table: 'Tabellen-Erster gewinnt', top4: 'KO-Finale Top 4', top8: 'KO-Finale Top 8' }[t.swiss.end];
    let h = `<h2 class="sec">Schweizer System</h2><div class="card swp"><div class="swp-h">
      <div><b>Runde ${sw.rounds} von ${total}</b><div class="muted small">${endTxt} · Nachzügler starten mit ${t.swiss.late === 'last' ? 'den Punkten des Letzten' : '0 Punkten'}</div></div>`;
    if (preview) {
      h += `</div><p class="small">Vorschau Runde ${sw.rounds + 1}${preview.rematch ? ' · <b class="warn-t">Ohne Wiederholung nicht lösbar, enthält eine schon gespielte Paarung</b>' : ''}:</p>
        <ol class="list">${preview.pairs.map(([a, b]) => `<li><span>${nm(a)} <i>vs</i> ${nm(b)}</span></li>`).join('')}
        ${preview.bye ? `<li><span>${nm(preview.bye)}</span><span class="muted">Freilos (1 Punkt)</span></li>` : ''}</ol>
        <div class="bbtns"><button class="btn pri" data-sw="go">Auslosung bestätigen</button><button class="btn" data-sw="cancel">Abbrechen</button></div>`;
    } else if (sw.open) {
      h += `<span class="muted small">Runde läuft – Auslosung nach dem letzten Spiel</span></div>`;
    } else if (!done) {
      h += `<button class="btn pri" data-sw="preview">Runde ${sw.rounds + 1} auslosen</button></div>`;
    } else if (t.swiss.end !== 'table' && !hasFinal) {
      h += `<button class="btn pri" data-sw="final">KO-Finale Top ${t.size} starten</button></div>`;
    } else {
      h += `<span class="tag gold">${hasFinal ? 'KO-Finale läuft' : 'Beendet'}</span></div>`;
    }
    if (!hasFinal) h += `<form id="swadd" class="bbtns addrow"><input placeholder="Name für Nachmeldung" maxlength="40" aria-label="Name für Nachmeldung" required>
      <button class="btn sm" type="submit">Nachmelden (ab nächster Runde)</button></form>`;
    return h + '</div>';
  }

  // ---------- Korrekturen ----------
  // Ganzes Turnier löschen (auch wenn es nicht als Testturnier angelegt wurde)
  function dangerZone(body) {
    if (!data || data.t.is_test) return; // Testturniere haben schon den Knopf oben
    const box = document.createElement('div');
    box.className = 'card danger';
    box.innerHTML = `<h3>Turnier löschen</h3>
      <p class="muted small">Löscht „${esc(data.t.name)}“ mit allen Spielen, Ergebnissen und Statistiken. Das lässt sich nicht rückgängig machen. Die Anmeldeliste bleibt erhalten.</p>
      <label for="dz">Zum Bestätigen <b>LÖSCHEN</b> eintippen</label>
      <div class="bbtns"><input id="dz" autocomplete="off" placeholder="LÖSCHEN"><button class="btn warn" id="dzb" disabled>Turnier endgültig löschen</button></div>`;
    body.appendChild(box);
    const inp = box.querySelector('#dz'), btn = box.querySelector('#dzb');
    inp.oninput = () => { btn.disabled = inp.value.trim().toUpperCase() !== 'LÖSCHEN'; };
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await rpc('admin_set_test', { p_tournament: data.t.id, p_test: true });
        await rpc('admin_delete_test', { p_tournament: data.t.id });
        msg = 'Turnier gelöscht.'; tab = 'boards'; await loadAll();
      } catch (err) { msg = errText(err); }
      draw();
    };
  }

  function fixes(body) {
    const { t, players, matches } = data;
    const nm = id => esc((players.find(p => p.id === id) || {}).name || 'offen');
    const shown = matches.filter(m => m.player_a && m.player_b && m.status !== 'pending')
      .sort((a, b) => a.round - b.round || (a.kind > b.kind ? 1 : -1) || a.idx - b.idx);
    const label = { ready: 'Spielbereit', live: 'Läuft', review: 'Wartet auf Bestätigung', done: 'Beendet', wo: 'Kampflos', bye: 'Freilos' };
    body.innerHTML = `
      <h2 class="sec">Spiele</h2>
      <p class="muted small">Ergebnis von Hand setzen (z. B. wenn ohne Scorer gespielt wurde) oder ein Spiel komplett zurücksetzen. Zurücksetzen löscht die Aufnahmen dieses Spiels.</p>
      <ol class="list fixlist">${shown.map(m => {
        const need = Math.ceil(roundCfg(t, m).bo / 2);
        const opts = n => Array.from({ length: need + 1 }, (_, i) => `<option ${i === n ? 'selected' : ''}>${i}</option>`).join('');
        return `<li><div><b>${nm(m.player_a)}</b> <i>vs</i> <b>${nm(m.player_b)}</b>
          <div class="muted small">${esc(roundName(t, m))} · ${label[m.status] || m.status}${m.status === 'done' ? ` · ${m.legs_a}:${m.legs_b}` : ''} · First to ${need}</div></div>
          <div class="bbtns"><select data-la="${m.id}" aria-label="Legs ${nm(m.player_a)}">${opts(m.legs_a)}</select><span>:</span>
          <select data-lb="${m.id}" aria-label="Legs ${nm(m.player_b)}">${opts(m.legs_b)}</select>
          <button class="btn sm pri" data-set="${m.id}">Setzen</button>
          ${m.status !== 'ready' ? `<button class="btn sm" data-reset="${m.id}">Zurücksetzen</button>` : ''}</div></li>`;
      }).join('') || '<li class="muted">Noch keine Spiele mit zwei Spielern.</li>'}</ol>
      <h2 class="sec">Spieler</h2>
      <form id="addf" class="bbtns addrow" ${t.mode === 'league' ? 'hidden' : ''}><input id="addn" placeholder="Name für Nachmeldung" maxlength="40" aria-label="Name für Nachmeldung" required>
        <button class="btn sm pri" type="submit">${t.mode === 'swiss' ? 'Nachmelden (ab nächster Runde)' : 'Nachmelden (in ein Freilos)'}</button></form>
      <ol class="list fixlist">${players.map(p => `<li><div><span class="muted">${p.seed}.</span>
        <input class="inl" data-name="${p.id}" value="${esc(p.name)}" maxlength="40" aria-label="Name von Spieler ${p.seed}">
        ${p.withdrawn ? '<span class="st">Zurückgezogen</span>' : ''}</div>
        <div class="bbtns"><button class="btn sm" data-ren="${p.id}">Umbenennen</button>
        ${p.withdrawn ? '' : `<button class="btn sm" data-wd="${p.id}">Zurückziehen</button>`}</div></li>`).join('')}</ol>`;
    let confirmKey = '';
    body.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      const ask = (key, text) => { if (confirmKey === key) { confirmKey = ''; return true; } confirmKey = key; b.textContent = text; b.classList.add('warn'); return false; };
      try {
        if (d.set) {
          const la = Number(body.querySelector(`[data-la="${d.set}"]`).value), lb = Number(body.querySelector(`[data-lb="${d.set}"]`).value);
          await rpc('admin_set_result', { p_match: d.set, p_legs_a: la, p_legs_b: lb }); msg = `Ergebnis ${la}:${lb} gesetzt.`;
        } else if (d.reset) {
          if (!ask('r' + d.reset, 'Wirklich zurücksetzen?')) return;
          await rpc('admin_reset_match', { p_match: d.reset }); msg = 'Spiel zurückgesetzt.';
        } else if (d.ren) {
          const v = body.querySelector(`[data-name="${d.ren}"]`).value;
          await rpc('admin_rename', { p_player: d.ren, p_name: v }); msg = 'Name geändert.';
        } else if (d.wd) {
          if (!ask('w' + d.wd, 'Wirklich zurückziehen?')) return;
          await rpc('admin_withdraw', { p_player: d.wd }); msg = 'Spieler zurückgezogen. Offene Spiele gehen kampflos an den Gegner.';
        } else return;
        await loadAll(); draw();
      } catch (err) { msg = errText(err); draw(); }
    };
    body.querySelector('#addf').onsubmit = async e => {
      e.preventDefault();
      try { await rpc(t.mode === 'swiss' ? 'admin_swiss_add' : 'admin_add_player', { p_tournament: t.id, p_name: body.querySelector('#addn').value });
        msg = 'Spieler nachgemeldet.'; await loadAll(); draw(); }
      catch (err) { msg = errText(err); draw(); }
    };
  }

  // ---------- Anmeldungen ----------
  function regTab(body) {
    const paid = regs.filter(r => r.paid).length, fee = Number(regInfo.fee || 10);
    const dl = regInfo.deadline || '';
    body.innerHTML = `
      <div class="kasse"><div><span>Angemeldet</span><b>${regs.length}</b></div><div><span>Bezahlt</span><b>${paid}</b></div>
        <div><span>Offen</span><b>${regs.length - paid}</b></div><div><span>Kasse</span><b>${paid * fee} €</b></div></div>
      <div class="card prize"><h3>Preisgeld</h3>
        <label class="inl-l">Kosten Essen &amp; Getränke <input type="number" id="pc" min="0" step="1" inputmode="numeric" value="${costs ?? ''}"> €</label><span class="muted small">Nur für deinen Account sichtbar</span>
        <div id="pz"></div></div>
      ${regs.length >= 32 ? `<p class="note warnnote" role="alert">${regs.length} Spieler: Bei 4 Boards wird es zeitlich knapp. Weniger Legs in den frühen Runden oder Schweizer System mit wenigen Runden einplanen.</p>` : ''}
      <div class="card regset"><label class="chk"><input type="checkbox" id="ro" ${regInfo.open ? 'checked' : ''}> Online-Anmeldung offen</label>
        <label class="inl-l">Anmeldeschluss <input type="date" id="rd" value="${esc(dl)}"></label>
        <button class="btn sm" id="rs">Speichern</button></div>
      <h2 class="sec">Vor Ort anmelden</h2>
      <form id="raf" class="bbtns addrow"><input id="ran" placeholder="Name" maxlength="40" aria-label="Name" required>
        <input id="rap" placeholder="Handynummer (optional)" maxlength="30" type="tel" aria-label="Handynummer">
        <label class="chk sm"><input type="checkbox" id="rapd" checked> bezahlt</label>
        <button class="btn sm pri" type="submit">Hinzufügen</button></form>
      <h2 class="sec">Liste</h2>
      <ol class="list reglist">${regs.map((r, i) => `<li class="${r.paid ? 'pd-ok' : 'pd-no'}"><div><span class="muted">${i + 1}.</span> ${editReg === r.id
          ? `<form class="inl regren" data-rf="${r.id}"><input value="${esc(r.name)}" maxlength="40" aria-label="Neuer Name" required autofocus><button class="btn sm pri" type="submit">Speichern</button><button class="btn sm ghost" type="button" data-rx="1">Abbrechen</button></form>`
          : `<b>${esc(r.name)}</b> <button class="btn sm ghost" data-ren="${r.id}" aria-label="Name von ${esc(r.name)} ändern" title="Name ändern">✎</button>`}
          <span class="tag">${r.source === 'online' ? 'online' : 'vor Ort'}</span>
          ${r.phone ? `<div class="muted small"><a href="tel:${esc(r.phone.replace(/[^0-9+]/g, ''))}">${esc(r.phone)}</a></div>` : ''}</div>
        <div class="bbtns"><label class="paid"><input type="checkbox" data-paid="${r.id}" ${r.paid ? 'checked' : ''}> bezahlt</label>
          <button class="btn sm" data-del="${r.id}">Entfernen</button></div></li>`).join('') || '<li class="muted">Noch keine Anmeldungen.</li>'}</ol>
      ${regs.length >= 2 ? `<div class="bbtns"><button class="btn pri" id="take">Liste ins neue Turnier übernehmen</button><button class="btn" id="csvr">Liste als Datei</button></div>` : ''}`;
    // Preisgeld: Kasse − Kosten; Platz 3 fest 20 €, Rest 60 % / 40 % auf Platz 1 und 2 (volle Euro)
    const pc = body.querySelector('#pc'), pz = body.querySelector('#pz');
    const prize = () => {
      const cost = Math.max(0, Number(pc.value) || 0), kasse = paid * fee, rest = kasse - cost;
      costs = pc.value === '' ? null : cost;
      if (rest <= 0) { pz.innerHTML = `<p class="note warnnote">Nach Abzug der Kosten bleibt kein Preisgeld (${rest} €).</p>`; return; }
      // Platz 3 bekommt nur etwas, wenn Platz 2 dann noch mindestens 20 € hat
      let p3 = 20, r = rest - 20, p2 = Math.floor(r * 0.4);
      if (r < 0 || p2 < 20) { p3 = 0; r = rest; p2 = Math.floor(r * 0.4); }
      const p1 = r - p2;
      pz.innerHTML = `<div class="pz-calc"><span>Kasse ${kasse} € − Kosten ${cost} € = <b>${rest} €</b> Preisgeld</span></div>
        <div class="pz-p"><div class="g1"><span>1. Platz · 60 %</span><b>${p1} €</b></div><div class="g2"><span>2. Platz · 40 %</span><b>${p2} €</b></div><div class="g3"><span>3. Platz · ${p3 ? 'fest' : 'entfällt'}</span><b>${p3} €</b></div></div>
        ${p3 ? '' : '<p class="muted small">Zu wenig Preisgeld: Platz 2 käme unter 20 €, deshalb geht alles an Platz 1 und 2.</p>'}`;
    };
    pc.oninput = () => {
      prize();
      clearTimeout(costTimer);
      costTimer = setTimeout(() => rpc('admin_set_costs', { p_costs: costs }).catch(err => { msg = errText(err); draw(); }), 700);
    };
    prize();
    body.querySelector('#rs').onclick = async () => {
      try { await rpc('admin_reg_settings', { p_open: body.querySelector('#ro').checked, p_deadline: body.querySelector('#rd').value || null }); msg = 'Anmeldung gespeichert.'; await loadRegs(); }
      catch (err) { msg = errText(err); }
      draw();
    };
    body.querySelector('#raf').onsubmit = async e => {
      e.preventDefault();
      try {
        const id = await rpc('admin_reg_add', { p_name: body.querySelector('#ran').value, p_phone: body.querySelector('#rap').value });
        if (body.querySelector('#rapd').checked) await rpc('admin_reg_paid', { p_id: id, p_paid: true });
        msg = 'Spieler angemeldet.'; await loadRegs();
      } catch (err) { msg = errText(err); }
      draw();
    };
    body.onchange = async e => {
      const c = e.target.closest('[data-paid]'); if (!c) return;
      try { await rpc('admin_reg_paid', { p_id: c.dataset.paid, p_paid: c.checked }); await loadRegs(); msg = ''; }
      catch (err) { msg = errText(err); }
      draw();
    };
    body.querySelectorAll('[data-rf]').forEach(f => f.onsubmit = async e => {
      e.preventDefault();
      try { await rpc('admin_reg_rename', { p_id: f.dataset.rf, p_name: f.querySelector('input').value }); editReg = null; await loadRegs(); msg = 'Name geändert (auch im aktuellen Turnier).'; }
      catch (err) { msg = errText(err); }
      draw();
    });
    body.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.ren) { editReg = b.dataset.ren; msg = ''; return draw(); }
      if (b.dataset.rx) { editReg = null; return draw(); }
      if (b.dataset.del) {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Wirklich?'; b.classList.add('warn'); return; }
        try { await rpc('admin_reg_delete', { p_id: b.dataset.del }); await loadRegs(); msg = 'Anmeldung entfernt.'; } catch (err) { msg = errText(err); }
        draw();
      }
      if (b.id === 'take') { takeOver = regs.map(r => r.name); tab = 'new'; msg = ''; draw(); }
      if (b.id === 'csvr') {
        const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const csv = '﻿' + [['Nr', 'Name', 'Handy', 'Weg', 'Bezahlt'], ...regs.map((r, i) => [i + 1, r.name, r.phone || '', r.source === 'online' ? 'online' : 'vor Ort', r.paid ? 'ja' : 'nein'])]
          .map(r => r.map(q).join(';')).join('\r\n');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        a.download = 'vynen-anmeldungen.csv'; document.body.appendChild(a); a.click(); a.remove();
      }
    };
  }

  function newForm(body) {
    const rn = (R, r) => ['Finale', 'Halbfinale', 'Viertelfinale', 'Achtelfinale', '16tel-Finale'][R - 1 - r] || `Runde ${r + 1}`;
    const cfgRow = (key, label, d) => `<tr><th>${label}</th>
      <td><select data-c="${key}.bo" aria-label="${label} Best of">${[1, 3, 5, 7, 9, 11].map(n => `<option ${n === d.bo ? 'selected' : ''}>${n}</option>`).join('')}</select></td>
      <td><select data-c="${key}.start" aria-label="${label} Startpunkte">${[301, 501, 701].map(n => `<option ${n === d.start ? 'selected' : ''}>${n}</option>`).join('')}</select></td>
      <td><select data-c="${key}.out" aria-label="${label} Out">${Object.entries(OUT_LABEL).map(([k, l]) => `<option value="${k}" ${k === d.out ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td><input type="checkbox" data-c="${key}.din" aria-label="${label} Double In"></td></tr>`;
    body.innerHTML = `<form id="nf" class="form wide">
      ${data ? '<p class="note">Ein neues Turnier ersetzt in der Live-Ansicht das aktuelle. Das alte bleibt in der Datenbank erhalten.</p>' : ''}
      <div class="flabel">Turniermodus</div>
      <div class="seg modesel" role="radiogroup" aria-label="Turniermodus">
        <button type="button" class="on" data-mode="ko" role="radio" aria-checked="true">KO-Baum</button>
        <button type="button" data-mode="swiss" role="radio" aria-checked="false" class="xmode" hidden>Schweizer System</button>
        <button type="button" data-mode="league" role="radio" aria-checked="false" class="xmode" hidden>Liga</button></div>
      <button type="button" class="linkbtn" id="xmodes">Weitere Modi (Schweizer System, Liga) ▾</button>
      <div id="lgopt" class="grid2" hidden>
        <div><label for="lga">Team 1 (Heim)</label><input id="lga" maxlength="40" value="Big Fish VyMa"></div>
        <div><label for="lgb">Team 2 (Gast)</label><input id="lgb" maxlength="40" placeholder="Gastmannschaft"></div>
        <p class="muted small" style="grid-column:1/-1">Spieltag: 6 Einzel · 3 Doppel · 6 Einzel, alle 15 Spiele werden gespielt, jedes Spiel = 1 Punkt. Die Spieler trägst du danach unter „Boards“ pro Spiel ein.</p>
      </div>
      <div id="swopt" class="grid2" hidden>
        <div><label for="swr">Runden</label><select id="swr">${Array.from({ length: 12 }, (_, i) => `<option>${i + 1}</option>`).join('')}</select></div>
        <div><label for="swe">Ende</label><select id="swe"><option value="table">Tabellen-Erster gewinnt</option>
          <option value="top4">KO-Finale Top 4</option><option value="top8" selected>KO-Finale Top 8</option></select></div>
        <div><label for="swl">Nachzügler starten mit</label><select id="swl"><option value="zero">0 Punkten</option>
          <option value="last">Punkten des Letzten</option></select></div>
      </div>
      <div class="grid2">
        <div><label for="tn">Turniername</label><input id="tn" required maxlength="80" value="Neujahrsdart-Turnier Vynen 26"></div>
        <div><label for="td">Datum</label><input id="td" type="date" value="2027-02-27"></div>
        <div><label for="tb">Boards</label><select id="tb">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option ${n === 4 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div><label for="ts">Setzliste</label><select id="ts"><option value="list">Reihenfolge wie eingegeben</option><option value="rand">Zufällig auslosen</option></select></div>
      </div>
      <label for="tp">Spieler, einer pro Zeile</label>
      ${regs.length ? `<button type="button" class="btn sm" id="fromreg">${regs.length} Anmeldungen einfügen</button>` : ''}
      <textarea id="tp" rows="10" placeholder="Max&#10;Anna&#10;Tim"></textarea><div id="unpaid"></div>
      <label class="chk"><input type="checkbox" id="tt"> Testturnier (Generalprobe – lässt sich danach mit einem Klick löschen)</label>
      <label class="chk" id="t3l"><input type="checkbox" id="t3" checked> Spiel um Platz 3</label>
      <label class="chk" id="scl"><input type="checkbox" id="sc"> Silver Cup (die Verlierer der 1. Runde spielen einen eigenen Baum)</label>
      <div id="rc"></div>
      <button class="btn pri" type="submit">Turnier erstellen</button></form>`;
    const f = body.querySelector('#nf');
    const rc = body.querySelector('#rc');
    const names = () => [...new Set(f.tp.value.split('\n').map(s => s.trim()).filter(Boolean))];
    let lastKey = '', mode = 'ko', roundsTouched = false;
    const swopt = body.querySelector('#swopt');
    body.querySelector('#xmodes').onclick = e => { body.querySelectorAll('.xmode').forEach(x => { x.hidden = false; }); e.currentTarget.hidden = true; };
    body.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
      mode = b.dataset.mode;
      body.querySelectorAll('[data-mode]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
      swopt.hidden = mode !== 'swiss';
      body.querySelector('#lgopt').hidden = mode !== 'league';
      for (const id of ['#tp', '[for="tp"]', '#ts', '[for="ts"]', '#fromreg', '#unpaid']) { const el = body.querySelector(id); if (el) el.hidden = mode === 'league'; }
      drawCfg();
    });
    f.swr.onchange = () => { roundsTouched = true; };
    f.swe.onchange = () => drawCfg();
    const drawCfg = () => {
      const n = names().length;
      body.querySelector('#scl').hidden = mode !== 'ko';
      if (mode === 'swiss') return drawSwissCfg(n);
      if (mode === 'league') {
        body.querySelector('#t3l').hidden = true;
        if (lastKey === 'lg') return;
        lastKey = 'lg';
        const d0 = { bo: 5, start: 501, out: 'double' };
        rc.innerHTML = `<p class="muted small info">15 Spiele · 2 Mannschaften</p>
          <div class="tblwrap"><table class="cfg"><thead><tr><th>Block</th><th>Best of</th><th>Start</th><th>Out</th><th>Double In</th></tr></thead><tbody>
          ${cfgRow('r0', 'Einzel 1–6', d0)}${cfgRow('r1', 'Doppel 7–9', d0)}${cfgRow('r2', 'Einzel 10–15', d0)}</tbody></table></div>`;
        return;
      }
      body.querySelector('#t3l').hidden = false;
      if (n < 2) { lastKey = ''; rc.innerHTML = '<p class="muted small">Sobald mindestens zwei Spieler eingetragen sind, erscheinen hier die Einstellungen pro Runde.</p>'; return; }
      let sz = 2; while (sz < n) sz *= 2; const R = Math.log2(sz);
      const info = `${n} Spieler · ${R} Runden${sz > n ? ` · ${sz - n} Freilos${sz - n > 1 ? 'e' : ''} in Runde 1` : ''}`;
      const silver = f.sc.checked && sz >= 8;
      body.querySelector('#scl').hidden = sz < 8;
      const key = R + '|' + f.t3.checked + '|' + silver;
      if (key === lastKey) { rc.querySelector('.info').textContent = info; return; } // Einstellungen nicht zurücksetzen
      lastKey = key;
      let rows = '';
      // Vorgabe nach eurem Turnierplan: Finale Bo9, Halbfinale Bo7, Viertelfinale Bo5, davor Bo3, Platz 3 Bo7
      const boOf = r => [9, 7, 5][R - 1 - r] || 3;
      for (let r = 0; r < R; r++) rows += cfgRow('r' + r, rn(R, r), { bo: boOf(r), start: 501, out: 'double' });
      if (f.t3.checked && R >= 2) rows += cfgRow('p3', 'Platz 3', { bo: 7, start: 501, out: 'double' });
      if (silver) for (let r = 0; r < R - 1; r++) rows += cfgRow('s' + r, 'Silver Cup · ' + rn(R - 1, r), { bo: r >= R - 3 ? 5 : 3, start: 501, out: 'double' });
      rc.innerHTML = `<p class="muted small info">${info}</p>
        <div class="tblwrap"><table class="cfg"><thead><tr><th>Runde</th><th>Best of</th><th>Start</th><th>Out</th><th>Double In</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    };
    const drawSwissCfg = n => {
      if (!roundsTouched && n >= 2) f.swr.value = String(Math.min(12, suggestRounds(n)));
      const fin = { table: 0, top4: 2, top8: 3 }[f.swe.value];
      body.querySelector('#t3l').hidden = fin < 2;
      const info = n < 2 ? 'Mindestens zwei Spieler eintragen.'
        : `${n} Spieler · ${f.swr.value} Runden${n % 2 ? ' · pro Runde ein Freilos' : ''}${fin ? ` · danach KO-Finale Top ${fin === 2 ? 4 : 8}` : ''}`;
      const key = 'sw|' + fin + '|' + f.t3.checked;
      if (key === lastKey) { rc.querySelector('.info').textContent = info; return; }
      lastKey = key;
      let rows = cfgRow('sw', 'Schweizer Runden', { bo: 3, start: 501, out: 'double' });
      for (let r = 0; r < fin; r++) rows += cfgRow('r' + r, 'KO · ' + rn(fin, r), { bo: r === fin - 1 ? 5 : 3, start: 501, out: 'double' });
      if (fin >= 2 && f.t3.checked) rows += cfgRow('p3', 'Platz 3', { bo: 3, start: 501, out: 'double' });
      rc.innerHTML = `<p class="muted small info">${info}</p>
        <div class="tblwrap"><table class="cfg"><thead><tr><th>Runde</th><th>Best of</th><th>Start</th><th>Out</th><th>Double In</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    };
    const unpaid = () => {
      const set = new Set(names().map(n => n.toLowerCase()));
      const open = regs.filter(r => !r.paid && set.has(r.name.toLowerCase())).map(r => r.name);
      const n = names().length;
      body.querySelector('#unpaid').innerHTML = (open.length ? `<p class="note warnnote">Noch nicht bezahlt (${open.length}): ${open.map(esc).join(', ')}</p>` : '')
        + (n >= 32 ? `<p class="note warnnote">${n} Spieler: Bei ${f.tb.value} Boards wird es zeitlich knapp.</p>` : '');
    };
    const fill = list => { f.tp.value = list.join('\n'); drawCfg(); unpaid(); };
    const fr = body.querySelector('#fromreg'); if (fr) fr.onclick = () => fill(regs.map(r => r.name));
    f.tp.oninput = () => { drawCfg(); unpaid(); }; f.t3.onchange = drawCfg; f.sc.onchange = drawCfg; f.tb.onchange = unpaid; drawCfg();
    if (takeOver) { fill(takeOver); takeOver = null; }
    f.onsubmit = async e => {
      e.preventDefault();
      const getc = (k) => {
        const o = {};
        for (const el of rc.querySelectorAll(`[data-c^="${k}."]`)) {
          const p = el.dataset.c.split('.')[1];
          o[p] = el.type === 'checkbox' ? el.checked : p === 'out' ? el.value : Number(el.value);
        }
        return o;
      };
      if (mode === 'league') {
        try {
          await rpc('admin_create_league', { p_name: f.tn.value.trim(), p_date: f.td.value || null, p_boards: Number(f.tb.value),
            p_teams: [f.lga.value, f.lgb.value], p_rounds: [getc('r0'), getc('r1'), getc('r2')] })
            .then(id => f.tt.checked ? rpc('admin_set_test', { p_tournament: id, p_test: true }) : null);
          msg = 'Liga-Spieltag erstellt. Unter „Boards“ die Spieler eintragen.'; tab = 'boards'; await loadAll(); draw();
        } catch (err) { msg = errText(err); draw(); }
        return;
      }
      let list = names();
      if (list.length < 2) { msg = ERR.min_2_players; return draw(); }
      if (f.ts.value === 'rand') for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      const get = (k) => {
        const o = {};
        for (const el of rc.querySelectorAll(`[data-c^="${k}."]`)) {
          const p = el.dataset.c.split('.')[1];
          o[p] = el.type === 'checkbox' ? el.checked : p === 'out' ? el.value : Number(el.value);
        }
        return o;
      };
      if (mode === 'swiss') {
        const fin = { table: 0, top4: 2, top8: 3 }[f.swe.value];
        const rounds = []; for (let r = 0; r < fin; r++) rounds.push(get('r' + r));
        try {
          await rpc('admin_create_swiss', { p_name: f.tn.value.trim(), p_date: f.td.value || null, p_boards: Number(f.tb.value),
            p_swiss: { rounds: Number(f.swr.value), end: f.swe.value, late: f.swl.value, cfg: get('sw') },
            p_rounds: rounds, p_third: fin >= 2 && f.t3.checked, p_p3: fin >= 2 && f.t3.checked ? get('p3') : null, p_players: list })
            .then(id => f.tt.checked ? rpc('admin_set_test', { p_tournament: id, p_test: true }) : null);
          msg = 'Schweizer Turnier erstellt. Unter „Boards“ Runde 1 auslosen.'; tab = 'boards'; await loadAll(); draw();
        } catch (err) { msg = errText(err); draw(); }
        return;
      }
      let sz = 2; while (sz < list.length) sz *= 2; const R = Math.log2(sz);
      const rounds = []; for (let r = 0; r < R; r++) rounds.push(get('r' + r));
      try {
        await rpc('admin_create_tournament', { p_name: f.tn.value.trim(), p_date: f.td.value || null, p_boards: Number(f.tb.value),
          p_third: f.t3.checked, p_rounds: rounds, p_p3: f.t3.checked && R >= 2 ? get('p3') : null, p_players: list })
          .then(async id => {
            if (f.sc.checked && sz >= 8) { const sr = []; for (let r = 0; r < R - 1; r++) sr.push(get('s' + r)); await rpc('admin_enable_silver', { p_tournament: id, p_rounds: sr }); }
            if (f.tt.checked) await rpc('admin_set_test', { p_tournament: id, p_test: true });
          });
        msg = 'Turnier erstellt.'; tab = 'boards'; await loadAll(); draw();
      } catch (err) { msg = errText(err); draw(); }
    };
  }
}
