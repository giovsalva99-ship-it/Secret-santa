/* =====================================================================
   SECRET SANTA · Applicazione
   ---------------------------------------------------------------------
   Struttura del file:
     1. Configurazione e costanti
     2. Utilità (HTML sicuro, storage, avatar, date)
     3. Chiamate al database (Supabase RPC o backend demo)
     4. Stato e aggiornamento periodico
     5. Schermate: home, iscrizione, accesso, profilo, chat, organizzatore
     6. Azioni (click e invio moduli)
     7. Avvio

   Come funziona il "tempo reale": l'app interroga il database ogni pochi
   secondi (config.js > pollSeconds) e ridisegna solo ciò che è cambiato.
   Quando l'organizzatore cambia fase, tutti i telefoni cambiano schermata
   da soli al controllo successivo. Nelle chat aperte i messaggi arrivano
   entro pochi secondi.
   ===================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------
     1. CONFIGURAZIONE E COSTANTI
     --------------------------------------------------------------- */
  const C = window.SS_CONFIG || {};
  const DEMO = !C.supabaseUrl || !C.supabaseKey || /IL-TUO-PROGETTO/.test(C.supabaseUrl) || /INCOLLA/.test(C.supabaseKey);
  // In demo puoi simulare più persone sullo stesso browser aprendo ?slot=2, ?slot=3...
  const SLOT = DEMO ? (new URLSearchParams(location.search).get('slot') || '') : '';
  const KEY = { token: 'ss_token' + SLOT, admin: 'ss_admin' + SLOT };
  const POLL = Math.max(2, Number(C.pollSeconds) || 4) * 1000;

  // Avatar disponibili. 🎅 è riservato al "Babbo Natale Segreto" anonimo.
  const AVATARS = ['🦌', '⛄', '🎄', '🎁', '🍪', '🔔', '🌟', '❄️', '🧦', '🍫', '🐧', '🦊',
    '🐻‍❄️', '🦉', '🍬', '🧣', '☕', '🕯️', '🎿', '🍊', '🐱', '🎀', '🧁', '🎶'];
  const SANTA = 'Il tuo Babbo Natale Segreto\u00a0🎅';
  const PROMPTS = ['Che taglia porti?', 'Meglio qualcosa di utile o di divertente?',
    "C'è qualcosa che proprio non ti piace?", 'Dolce o salato?'];

  /* ---------------------------------------------------------------
     2. UTILITÀ
     --------------------------------------------------------------- */
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const first = name => String(name || '').split(' ')[0];

  // Colore di sfondo dell'avatar, sempre uguale per la stessa emoji
  const HUES = [28, 145, 4, 212, 45, 285, 172, 335];
  function avStyle(e) {
    let h = 0; for (const ch of String(e)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    const hue = HUES[h % HUES.length];
    return `background:light-dark(hsl(${hue} 85% 91%),hsl(${hue} 32% 24%))`;
  }
  const av = (e, cls = '') => `<span class="av ${cls}" style="${avStyle(e)}" aria-hidden="true">${esc(e)}</span>`;
  const mystery = (cls = '') => `<span class="av mystery ${cls}" aria-hidden="true">🎅</span>`;

  const fmtDay = d => new Date(d).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtTime = d => new Date(d).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const fmtWhen = d => new Date(d).toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

  let toastT = null;
  function toast(t) {
    $('#toastt').textContent = t;
    const e = $('#toast'); e.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 2800);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (x) {} t.remove(); return ok;
    }
  }
  const inviteLink = () => location.origin + location.pathname;

  /* ---------------------------------------------------------------
     3. CHIAMATE AL DATABASE
     Ogni funzione del file SQL si chiama per nome, es. api('ss_me', {p_token}).
     Gli errori arrivano come "CODICE|Messaggio": li trasformiamo in un
     Error con .code (per la logica) e .message (da mostrare).
     --------------------------------------------------------------- */
  function apiError(raw) {
    const s = String(raw || 'Errore imprevisto');
    const i = s.indexOf('|');
    const e = new Error(i > 0 ? s.slice(i + 1) : s);
    e.code = i > 0 ? s.slice(0, i) : 'ERR';
    return e;
  }
  async function api(fn, args) {
    if (DEMO) {
      try { return await window.DemoAPI.call(fn, args || {}); }
      catch (e) { throw apiError(e.message); }
    }
    let r;
    try {
      r = await fetch(C.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, {
        method: 'POST',
        headers: { apikey: C.supabaseKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {})
      });
    } catch (e) {
      const x = new Error('Connessione assente: riprovo tra poco.'); x.code = 'RETE'; throw x;
    }
    const txt = await r.text();
    let data = null; try { data = txt ? JSON.parse(txt) : null; } catch (e) {}
    if (!r.ok) throw apiError(data && (data.message || data.error) || 'Errore ' + r.status);
    return data;
  }

  /* ---------------------------------------------------------------
     4. STATO E AGGIORNAMENTO PERIODICO
     --------------------------------------------------------------- */
  const S = {
    pub: null,            // stato pubblico: evento + muro iscritti
    me: null,             // il mio profilo (se ho fatto l'accesso)
    token: lsGet(KEY.token),
    admin: lsGet(KEY.admin),
    adminData: null,
    hash: '', adminHash: '',
    known: null,          // id già visti sul muro (per l'animazione dei nuovi)
    offline: false,
    chat: { box: null, msgs: [], ids: new Set(), last: 0, busy: false },
    tick: 0, ticking: false
  };

  function dropSession() { S.token = null; S.me = null; lsSet(KEY.token, null); }

  // Ricarica stato pubblico e profilo. Restituisce true se qualcosa è cambiato.
  async function refresh() {
    try {
      const pub = await api('ss_public_state');
      let me = null;
      if (S.token) {
        try { me = await api('ss_me', { p_token: S.token }); }
        catch (e) {
          if (e.code === 'SESSIONE') { dropSession(); toast('Sei uscito: rientra con il tuo PIN.'); }
          else throw e;
        }
      }
      const prevPhase = S.pub && S.pub.event.phase;
      if (S.pub) S.known = new Set(S.pub.people.map(p => p.id));
      S.pub = pub; S.me = me; S.offline = false;
      if (prevPhase && prevPhase !== pub.event.phase) onPhaseChange(pub.event.phase);
      const h = JSON.stringify([pub, me]);
      const changed = h !== S.hash; S.hash = h;
      updateTitle();
      return changed;
    } catch (e) {
      const was = S.offline; S.offline = true;
      return !was; // ridisegna una volta per mostrare l'avviso
    }
  }

  // Cambio di fase deciso dall'organizzatore: tutti i telefoni si adeguano
  function onPhaseChange(phase) {
    const r = route().name;
    if (phase === 'drawn') {
      toast("🎁 L'estrazione è fatta!");
      if (r === 'partecipa') location.hash = '';
    } else {
      toast("L'estrazione è stata annullata: iscrizioni riaperte.");
      if (r.startsWith('chat-')) location.hash = '';
    }
  }

  function seenKey(box) { return `ss_seen${SLOT}_${S.me.me.id}_${S.me.round}_${box}`; }
  function unread(box) {
    if (!S.me) return false;
    const last = box === 'a' ? S.me.lastInA : S.me.lastInB;
    return !!last && last > (lsGet(seenKey(box)) || 0);
  }
  function updateTitle() {
    const n = (S.pub && S.pub.event.name) || 'Secret Santa';
    document.title = (unread('a') || unread('b') ? '(●) ' : '') + n;
  }

  // Ciclo di aggiornamento: chat aperta = ogni giro; resto = ogni due giri.
  // Si ferma quando la scheda non è visibile, per non consumare batteria.
  async function loop() {
    if (document.hidden || S.ticking) return;
    S.ticking = true; S.tick++;
    try {
      const r = route().name;
      if (r.startsWith('chat-')) {
        await loadChat(false);
        if (S.tick % 3 === 0) await refresh();
      } else if (r === 'organizzatore') {
        if (S.admin && S.tick % 2 === 0) await refreshHost(true);
      } else if (S.tick % 2 === 0) {
        if (await refresh()) softRender();
      }
    } finally { S.ticking = false; }
  }

  /* ---------------------------------------------------------------
     5. SCHERMATE
     --------------------------------------------------------------- */
  function route() {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    const [name, arg] = h.split('/');
    return { name: name || 'home', arg };
  }
  const page = html => `<div class="wrap">${html}</div>`;
  const backLink = (href = '#', label = 'Indietro') => `<a class="lnk back" href="${href}">‹ ${label}</a>`;

  function render() {
    const r = route();
    // Protezioni: alcune schermate richiedono l'accesso o la fase giusta
    if (['profilo', 'chat-a', 'chat-b'].includes(r.name) && !S.me) { location.replace('#'); return; }
    if (r.name.startsWith('chat-') && !(S.me && S.me.phase === 'drawn' && S.me.recipient)) { location.replace('#'); return; }

    document.body.dataset.view = r.name;
    renderHeader();
    let html;
    switch (r.name) {
      case 'partecipa': html = viewJoin(); break;
      case 'accedi': html = viewLogin(r.arg); break;
      case 'profilo': html = viewProfile(); break;
      case 'chat-a': html = viewChat('a'); break;
      case 'chat-b': html = viewChat('b'); break;
      case 'organizzatore': html = viewHost(); break;
      default: html = viewHome();
    }
    $('#app').innerHTML = html;
    afterRender(r);
  }

  // Ridisegno "gentile" dopo un aggiornamento: mai mentre si scrive in un campo
  function softRender() {
    const r = route().name;
    const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (typing) return;
    if (r === 'home' || (r === 'accedi' && !route().arg)) render();
    else renderHeader();
  }

  function renderHeader() {
    const ev = S.pub && S.pub.event;
    $('#title').textContent = (ev && ev.name) || 'Secret Santa';
    $('#assoc').textContent = C.associationName || '';
    $('#assoc').hidden = !C.associationName;
    const logo = $('#logo');
    if (C.logo) logo.src = C.logo; else logo.hidden = true;
    $('#foot').textContent = (C.associationName ? C.associationName + ' · ' : '') + 'Secret Santa';
    const chip = $('#meChip');
    if (S.me) {
      const u = unread('a') || unread('b');
      chip.innerHTML = av(S.me.me.avatar) + `<span>${esc(S.me.me.first)}</span>` + (u ? '<span class="badge">•</span>' : '');
      chip.hidden = false;
    } else chip.hidden = true;
    const demo = $('#demo');
    if (DEMO) {
      demo.hidden = false;
      demo.innerHTML = `<div class="wrap"><b>Modalità demo.</b> I dati restano solo in questo browser: per usarla tra più telefoni collega Supabase (vedi README). Password organizzatore: <b>demo</b>. Per simulare un'altra persona apri <a href="?slot=${Number(SLOT || 1) + 1}" target="_blank">un'altra scheda</a>. <button data-action="demo-reset">Azzera demo</button></div>`;
    }
  }

  function afterRender(r) {
    if (r.name.startsWith('chat-')) startChat(r.name.slice(5));
    else S.chat.box = null;
    const auto = $('[data-autofocus]');
    if (auto && !matchMedia('(pointer:coarse)').matches) auto.focus();
    if (r.name === 'accedi' && r.arg) { const p = $('#pin'); if (p) p.focus(); }
  }

  /* ---------- Home: cambia in base a fase e accesso ---------- */
  function viewHome() {
    if (!S.pub) return page(`${S.offline ? offlineMsg() : ''}<div class="skel"></div><div class="skel"></div>`);
    const ev = S.pub.event, me = S.me && S.me.me, drawn = ev.phase === 'drawn';
    let h = S.offline ? offlineMsg() : '';
    h += pinResetMsg();
    if (!(drawn && me)) h += hero();
    if (drawn && me) h += giftCard() + chatCards();
    h += steps(drawn) + eventInfo(ev);
    if (!drawn && me) h += myProfile();
    h += wall();
    h += infoBox();
    return page(h);
  }

  const offlineMsg = () => `<div class="msg">Non riesco a raggiungere il server. Controlla la connessione: riprovo da solo.</div>`;

  function pinResetMsg() {
    const m = S.me && S.me.me;
    if (!m || !m.pinResetAt || lsGet('ss_pinseen_' + m.id) === m.pinResetAt) return '';
    return `<div class="msg">L'organizzatore ha reimpostato il tuo PIN il ${esc(fmtWhen(m.pinResetAt))}. Se non l'hai chiesto tu, parlane con lui. <button class="lnk" data-action="pin-seen">Ok, ho capito</button></div>`;
  }

  function hero() {
    const ev = S.pub.event, n = S.pub.people.length, me = S.me && S.me.me;
    if (ev.phase === 'drawn') {
      return `<div class="panel"><div class="count pine">${n}</div>
        <div class="lead">L'estrazione è fatta!<small>Entra con il tuo PIN per scoprire a chi fai il regalo.</small></div>
        <div class="ctrl"><a class="btn big" href="#accedi">🔑 Entra con il PIN</a></div></div>`;
    }
    if (me) {
      return `<div class="panel"><div class="count">${av(me.avatar, 'xl')}</div>
        <div class="lead">Ci sei, ${esc(me.first)}!<small>Iscrizione confermata. Quando l'organizzatore avvia l'estrazione questa pagina cambia da sola.</small></div>
        <div class="ctrl"><a class="btn ghost" href="#profilo">Modifica profilo</a><button class="btn" data-action="invite">Invita gli altri</button></div></div>`;
    }
    return `<div class="panel"><div class="count">${n}</div>
      <div class="lead">${n === 0 ? 'Ancora nessun iscritto' : n === 1 ? 'persona iscritta' : 'persone iscritte'}
      <small>Iscrizioni aperte. Crea il tuo profilo: ci vuole un minuto.</small></div>
      <div class="ctrl"><a class="btn big" href="#partecipa">🎁 Partecipa</a><a class="btn ghost" href="#accedi">Sono già iscritto</a></div></div>`;
  }

  function steps(drawn) {
    return `<div class="steps" aria-label="Fasi dell'evento">
      <div class="stp ${drawn ? 'done' : 'on'}"><i>${drawn ? '✓' : '1'}</i>Iscrizioni e profilo</div>
      <div class="stp ${drawn ? 'on' : ''}"><i>2</i>Estrazione e chat</div></div>`;
  }

  function eventInfo(ev) {
    const chips = [];
    if (ev.budget) chips.push(`<span class="chip">💶 Budget ${esc(ev.budget)}</span>`);
    if (ev.date) chips.push(`<span class="chip">📅 ${esc(ev.date)}</span>`);
    return (chips.length ? `<div class="chips">${chips.join('')}</div>` : '') +
      (ev.note ? `<div class="note">${esc(ev.note)}</div>` : '');
  }

  function giftCard() {
    const r = S.me.recipient;
    if (!r) return `<div class="msg">Non risulti nell'estrazione: parlane con l'organizzatore.</div>`;
    return `<div class="gift"><div class="ribbon"></div>
      <div class="kicker">Fai il regalo a</div>
      <div class="who">${av(r.avatar, 'xl')}<div><div class="nm">${esc(r.name)}</div><p class="sub">Acqua in bocca: è un segreto!</p></div></div>
      <div class="lbl" style="margin-top:16px;position:relative">Le 3 cose che ama</div>
      <div class="likes">${(r.likes || []).map(l => `<span class="like">${esc(l)}</span>`).join('')}</div></div>`;
  }

  function chatCards() {
    const r = S.me.recipient;
    if (!r) return '';
    const a = unread('a') ? '<span class="badge">nuovo</span>' : '';
    const b = unread('b') ? '<span class="badge">nuovo</span>' : '';
    return `<section><div class="sh"><h2>Chat anonime</h2></div><div class="chats">
      <a class="chatbtn" href="#chat-a">${av(r.avatar)}<span><b>Scrivi a ${esc(r.first)}${a}</b>
        <small>Fai domande sul regalo. Ti vedrà come «${SANTA}».</small></span><span class="go">›</span></a>
      <a class="chatbtn" href="#chat-b">${mystery()}<span><b>Il tuo Babbo Natale Segreto${b}</b>
        <small>Chi ti fa il regalo può scriverti qui. Non saprai chi è.</small></span><span class="go">›</span></a>
      </div></section>`;
  }

  function myProfile() {
    const m = S.me.me;
    return `<section><div class="sh"><h2>Il tuo profilo</h2><a class="lnk" href="#profilo">Modifica</a></div>
      <div class="card"><div style="display:flex;gap:12px;align-items:center">${av(m.avatar)}<div><b>${esc(m.first)} ${esc(m.last)}</b>
      <p class="sub">Le tue 3 cose le vedrà solo chi ti pescherà.</p></div></div>
      <div class="likes">${(m.likes || []).map(l => `<span class="like">${esc(l)}</span>`).join('')}</div></div></section>`;
  }

  function tiles(people, clickable) {
    const myId = S.me && S.me.me.id;
    return people.map(p => {
      const cls = `tile${p.id === myId ? ' me' : ''}${S.known && !S.known.has(p.id) ? ' new' : ''}`;
      const inner = `${av(p.avatar)}<span>${esc(p.name)}</span>`;
      return clickable
        ? `<button class="${cls}" data-login="${esc(p.id)}" data-name="${esc(p.name.toLowerCase())}">${inner}</button>`
        : `<div class="${cls}">${inner}</div>`;
    }).join('');
  }

  function wall() {
    const ppl = S.pub.people, drawn = S.pub.event.phase === 'drawn', me = !!S.me;
    const hint = !me && ppl.length ? '<p>Tocca il tuo nome per entrare</p>' : '';
    return `<section><div class="sh"><h2>Chi partecipa<span>${ppl.length}</span></h2>${hint}</div>
      ${ppl.length ? `<div class="wall">${tiles(ppl, !me)}</div>` : `<div class="empty">${drawn ? 'Nessun partecipante.' : 'Ancora nessuno: inizia tu!'}</div>`}</section>`;
  }

  function lockLine() {
    return S.pub && S.pub.event.hostCanSee
      ? `<div class="lock"><span>🔓</span>In questo evento l'organizzatore non partecipa e può vedere gli abbinamenti, per risolvere eventuali problemi.</div>`
      : `<div class="lock"><span>🔒</span>Dall'app nessuno può vedere gli abbinamenti, nemmeno l'organizzatore: l'estrazione avviene sul server e ognuno vede solo il proprio.</div>`;
  }

  function infoBox() {
    return `${lockLine()}<details class="info"><summary>Come funziona</summary><ul>
      <li><b>Fase 1, iscrizioni.</b> Crei il tuo profilo con avatar, 3 cose che ti piacciono e un PIN di 4 cifre. Il PIN ti serve per rientrare da un altro telefono.</li>
      <li><b>Fase 2, estrazione.</b> L'organizzatore avvia l'estrazione: tutti vengono messi in un unico cerchio, così ognuno fa un regalo e ne riceve uno, nessuno pesca se stesso e non ci sono scambi a due.</li>
      <li><b>Chat anonime.</b> Hai due chat: in una scrivi alla persona che hai pescato, nell'altra ti scrive chi ha pescato te. In entrambe chi fa il regalo appare solo come «${SANTA}».</li>
      </ul><p>L'app si aggiorna da sola ogni pochi secondi: non serve ricaricare la pagina.</p></details>`;
  }

  /* ---------- Modulo profilo (iscrizione e modifica) ---------- */
  function profileForm(mode) {
    const m = mode === 'edit' ? S.me.me : null;
    const drawn = S.pub.event.phase === 'drawn';
    const lockNames = mode === 'edit' && drawn;
    const sel = m ? m.avatar : AVATARS[Math.floor(Math.random() * AVATARS.length)];
    const likes = m ? m.likes : ['', '', ''];
    const ph = ['es. libri gialli', 'es. caffè speciale', 'es. vinili anni \'80'];
    return `<form class="form" id="pform" data-mode="${mode}" novalidate>
      <div class="row2">
        <div class="field"><label for="f-first">Nome</label><input class="inp" id="f-first" name="first" autocomplete="given-name" maxlength="40" value="${esc(m ? m.first : '')}" ${lockNames ? 'disabled' : ''} ${mode === 'join' ? 'data-autofocus' : ''}></div>
        <div class="field"><label for="f-last">Cognome</label><input class="inp" id="f-last" name="last" autocomplete="family-name" maxlength="40" value="${esc(m ? m.last : '')}" ${lockNames ? 'disabled' : ''}></div>
      </div>
      ${lockNames ? '<small class="hint" style="margin-top:-8px">Dopo l\'estrazione nome e cognome non si cambiano più.</small>' : ''}
      <div class="field"><span class="lbl" id="av-l">Scegli il tuo avatar</span>
        <div class="avpick" role="radiogroup" aria-labelledby="av-l">
          ${AVATARS.map(a => `<button type="button" role="radio" aria-checked="${a === sel}" data-av="${a}" aria-label="Avatar ${a}">${a}</button>`).join('')}
        </div><input type="hidden" name="avatar" value="${esc(sel)}"></div>
      <div class="field"><span class="lbl">3 cose che ti piacciono</span>
        <div class="form" style="gap:8px">${[0, 1, 2].map(i => `<input class="inp" name="like${i}" maxlength="60" placeholder="${esc(ph[i])}" aria-label="Cosa che ti piace ${i + 1}" value="${esc(likes[i] || '')}">`).join('')}</div>
        <small>Sono indizi per il regalo: le vedrà solo il tuo Babbo Natale segreto, dopo l'estrazione.</small></div>
      ${mode === 'join' ? `<div class="field"><div class="row2">
          <div><label class="lbl" for="f-pin">PIN (4 cifre)</label><input class="inp pin" style="max-width:none;font-size:26px" id="f-pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="new-password"></div>
          <div><label class="lbl" for="f-pin2">Ripeti il PIN</label><input class="inp pin" style="max-width:none;font-size:26px" id="f-pin2" name="pin2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="new-password"></div>
        </div><small>Ti serve per rientrare da un altro telefono: segnatelo da qualche parte.</small></div>` : ''}
      <div class="msg err" id="ferr" hidden></div>
      <button class="btn big wide" type="submit">${mode === 'join' ? '🎁 Partecipa al Secret Santa' : 'Salva le modifiche'}</button>
    </form>`;
  }

  function viewJoin() {
    if (!S.pub) return page('<div class="skel"></div>');
    if (S.pub.event.phase !== 'registration')
      return page(`${backLink()}<div class="msg">Le iscrizioni sono chiuse: l'estrazione è già stata fatta.</div>`);
    if (S.me) return page(`${backLink()}<div class="msg">Sei già iscritto come ${esc(S.me.me.first)}. <a href="#profilo">Modifica il profilo</a></div>`);
    return page(`${backLink()}<h2 class="disp" style="font-size:28px;margin:0 0 4px">Crea il tuo profilo</h2>
      <p class="sub" style="margin-bottom:16px">Nome, avatar, 3 cose che ti piacciono e un PIN. Fatto.</p>${profileForm('join')}`);
  }

  function viewProfile() {
    const reg = S.pub.event.phase === 'registration';
    return page(`${backLink()}<h2 class="disp" style="font-size:28px;margin:0 0 16px">Il tuo profilo</h2>${profileForm('edit')}
      <section><div class="card"><h3>Questo dispositivo</h3>
        <p class="sub">Esci se il telefono non è tuo. Per rientrare ti basterà il PIN.</p>
        <div class="ctrl" style="margin-top:10px"><button class="btn ghost" data-action="logout">Esci</button>
        ${reg ? '<button class="btn danger" data-action="delete-me">Cancella la mia iscrizione</button>' : ''}</div></div></section>`);
  }

  /* ---------- Accesso con PIN ---------- */
  function viewLogin(id) {
    if (!S.pub) return page('<div class="skel"></div>');
    if (S.me) return page(`${backLink()}<div class="msg">Sei già dentro come ${esc(S.me.me.first)}. <a href="#">Vai alla home</a></div>`);
    if (id) {
      const p = S.pub.people.find(x => x.id === id);
      if (!p) return page(`${backLink('#accedi')}<div class="msg">Profilo non trovato.</div>`);
      return page(`${backLink('#accedi', 'Non sono io')}<form class="pinwrap card" id="loginform" data-id="${esc(p.id)}" style="padding:22px 16px">
        ${av(p.avatar, 'xl')}<h3 style="margin-top:6px">${esc(p.name)}</h3>
        <label class="sub" for="pin">Inserisci il tuo PIN</label>
        <input class="inp pin" id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="current-password">
        <div class="msg err" id="ferr" hidden style="margin:0"></div>
        <button class="btn big wide" type="submit" style="max-width:260px">Entra</button>
        <p class="sub">PIN dimenticato? Chiedi all'organizzatore di reimpostarlo.</p></form>`);
    }
    const ppl = S.pub.people;
    return page(`${backLink()}<h2 class="disp" style="font-size:28px;margin:0 0 12px">Chi sei?</h2>
      ${ppl.length > 8 ? `<label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input class="inp" id="q" type="search" placeholder="Cerca il tuo nome" aria-label="Cerca il tuo nome"></label>` : ''}
      ${ppl.length ? `<div class="wall" id="loginwall">${tiles(ppl, true)}</div>` : '<div class="empty">Non c\'è ancora nessun iscritto.</div>'}`);
  }

  /* ---------- Chat anonime ---------- */
  function viewChat(box) {
    const r = S.me.recipient;
    const head = box === 'a'
      ? `${av(r.avatar)}<div class="ttl"><b>${esc(r.name)}</b><small>Ti vede come «Babbo Natale Segreto\u00a0🎅»</small></div>`
      : `${mystery()}<div class="ttl"><b>Babbo Natale Segreto</b><small>Sa chi sei tu, tu non sai chi è</small></div>`;
    return `<div class="chat">
      <div class="chat-top"><a class="iconbtn" href="#" aria-label="Torna indietro">‹</a>${head}</div>
      <div class="chat-list" id="chatlist"><div class="inner" id="msgs">${chatHint(box)}<div class="skel" style="height:60px"></div></div></div>
      <form class="composer" id="composer" data-box="${box}">
        <div class="in"><textarea id="txt" rows="1" maxlength="1000" placeholder="${box === 'a' ? 'Scrivi a ' + esc(r.first) + '…' : 'Rispondi al tuo Babbo Natale…'}" aria-label="Messaggio"></textarea></div>
        <button class="btn" type="submit" aria-label="Invia">➤</button>
      </form></div>`;
  }

  function chatHint(box) {
    return box === 'a'
      ? `<div class="chat-hint">🎅 Qui sei anonimo: ${esc(S.me.recipient.first)} vedrà i tuoi messaggi come «${SANTA}». Non firmarti!</div>`
      : `<div class="chat-hint">🎁 Qui ti scrive chi ti fa il regalo. Puoi rispondere: la sua identità resta segreta.</div>`;
  }

  function startChat(box) {
    if (S.chat.box === box) return;
    S.chat = { box, msgs: [], ids: new Set(), last: 0, busy: false };
    loadChat(true);
  }

  async function loadChat(initial) {
    const c = S.chat;
    if (!c.box || c.busy || !S.token) return;
    c.busy = true;
    try {
      const rows = await api('ss_get_messages', { p_token: S.token, p_box: c.box, p_after: c.last });
      if (S.chat !== c) return; // nel frattempo si è cambiata chat
      const fresh = (rows || []).filter(m => !c.ids.has(m.id));
      fresh.forEach(m => { c.ids.add(m.id); c.msgs.push(m); c.last = Math.max(c.last, m.id); });
      if (fresh.length || initial) drawMsgs(initial);
    } catch (e) {
      if (e.code === 'SESSIONE') { dropSession(); location.hash = ''; render(); toast(e.message); }
      else if (e.code === 'FASE') { location.hash = ''; }
    } finally { c.busy = false; }
  }

  function drawMsgs(forceBottom) {
    const box = S.chat.box, el = $('#msgs'), list = $('#chatlist');
    if (!el || !list) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    let h = chatHint(box), lastDay = '';
    if (!S.chat.msgs.length) {
      h += box === 'a'
        ? `<p class="sub" style="text-align:center;margin:6px 0 10px">Rompi il ghiaccio con una domanda:</p><div class="prompts">${PROMPTS.map(p => `<button type="button" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div>`
        : `<div class="empty">Ancora nessun messaggio. Quando il tuo Babbo Natale ti scriverà, lo vedrai qui.</div>`;
    }
    for (const m of S.chat.msgs) {
      const day = new Date(m.at).toDateString();
      if (day !== lastDay) { h += `<div class="daysep">${esc(fmtDay(m.at))}</div>`; lastDay = day; }
      h += `<div class="bub ${m.mine ? 'mine' : ''}">${esc(m.body)}<time>${m.mine ? 'Tu' : box === 'b' ? '🎅' : esc(S.me.recipient.first)} · ${esc(fmtTime(m.at))}</time></div>`;
    }
    el.innerHTML = h;
    if (forceBottom || nearBottom) list.scrollTop = list.scrollHeight;
    // segna come letti i messaggi ricevuti
    const inc = S.chat.msgs.filter(m => !m.mine);
    if (inc.length) lsSet(seenKey(box), Math.max(lsGet(seenKey(box)) || 0, inc[inc.length - 1].id));
    updateTitle();
  }

  async function sendMsg(form) {
    const ta = $('#txt'), body = ta.value.trim(), btn = form.querySelector('button[type=submit]');
    if (!body) return;
    btn.disabled = true;
    try {
      const m = await api('ss_send', { p_token: S.token, p_box: form.dataset.box, p_body: body });
      if (!S.chat.ids.has(m.id)) { S.chat.ids.add(m.id); S.chat.msgs.push(m); S.chat.last = Math.max(S.chat.last, m.id); }
      ta.value = ''; grow(ta); drawMsgs(true);
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; ta.focus(); }
  }
  function grow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; }

  /* ---------- Area organizzatore ---------- */
  async function refreshHost(soft) {
    if (!S.admin) return;
    try {
      const d = await api('ss_admin_state', { p_token: S.admin });
      const h = JSON.stringify(d), changed = h !== S.adminHash;
      S.adminData = d; S.adminHash = h;
      if (route().name !== 'organizzatore') return;
      if (!soft) render();
      else if (changed) {
        const busy = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
        if (!busy && !document.querySelector('.ov')) render();
      }
    } catch (e) {
      if (e.code === 'ADMIN') { S.admin = null; S.adminData = null; lsSet(KEY.admin, null); render(); toast(e.message); }
    }
  }

  function viewHost() {
    if (!S.admin) {
      return page(`${backLink()}<form class="card form" id="hostlogin" style="max-width:420px;margin:0 auto">
        <h3>Area organizzatore</h3><p class="sub">Inserisci la password dell'organizzatore.</p>
        <input class="inp" id="hpw" name="pw" type="password" autocomplete="current-password" aria-label="Password organizzatore" data-autofocus>
        <div class="msg err" id="ferr" hidden style="margin:0"></div>
        <button class="btn wide" type="submit">Entra</button></form>`);
    }
    const A = S.adminData;
    if (!A) return page('<div class="skel"></div><div class="skel"></div>');
    const ev = A.event, ppl = A.people, drawn = ev.phase === 'drawn', n = ppl.length;
    const link = inviteLink();
    const wa = 'https://wa.me/?text=' + encodeURIComponent(`🎁 ${ev.name}: iscriviti al nostro Secret Santa! ${link}`);

    let h = backLink() + `<h2 class="disp" style="font-size:28px;margin:0 0 12px">Area organizzatore</h2>`;

    // Stato e comando principale
    h += `<div class="panel"><div class="count ${drawn ? 'pine' : ''}">${n}</div>
      <div class="lead">${drawn ? 'Estrazione fatta' : 'Iscrizioni aperte'}
      <small>${drawn ? 'Estratti il ' + esc(fmtWhen(ev.drawnAt)) + '. Le chat sono aperte.' : n < 3 ? 'Servono almeno 3 iscritti per estrarre.' : 'Quando ci sono tutti, avvia l\'estrazione.'}</small></div>
      <div class="ctrl">${drawn
        ? '<button class="btn danger" data-action="undo">Annulla estrazione</button>'
        : `<button class="btn big pine" data-action="draw" ${n < 3 ? 'disabled' : ''}>🎁 Avvia estrazione</button>`}</div></div>`;
    if (drawn) {
      h += `<div class="stats"><div class="stat"><b>${n}</b><small>partecipanti</small></div>
        <div class="stat"><b>${A.messages}</b><small>messaggi</small></div>
        <div class="stat"><b>${A.activeChats}</b><small>chat attive</small></div></div>`;
    }

    // Invito
    h += `<section><div class="sh"><h2>Invita</h2></div><div class="card">
      <p class="sub">Manda questo link nel gruppo dell'associazione.</p>
      <div class="linkbox"><input class="inp" value="${esc(link)}" readonly aria-label="Link d'invito">
      <button class="btn ghost" data-action="copy-link">Copia</button>
      <a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a></div></div></section>`;

    // Dati evento
    h += `<section><div class="sh"><h2>Dati dell'evento</h2></div>
      <form class="card form" id="eventform">
      <div class="field"><label for="e-name">Nome dell'evento</label><input class="inp" id="e-name" name="name" maxlength="60" value="${esc(ev.name)}"></div>
      <div class="row2">
        <div class="field"><label for="e-budget">Budget</label><input class="inp" id="e-budget" name="budget" maxlength="40" placeholder="es. 15 €" value="${esc(ev.budget)}"></div>
        <div class="field"><label for="e-date">Scambio dei regali</label><input class="inp" id="e-date" name="date" maxlength="80" placeholder="es. 19/12 in sede" value="${esc(ev.date)}"></div>
      </div>
      <div class="field"><label for="e-note">Messaggio per tutti</label><textarea class="inp" id="e-note" name="note" maxlength="400" placeholder="es. Regali incartati e con il nome del destinatario!">${esc(ev.note)}</textarea></div>
      <label class="check"><input type="checkbox" name="participant" ${ev.hostCanSee ? '' : 'checked'} ${drawn ? 'disabled' : ''}>
        <span>Modalità Host Partecipante: partecipo anche io, quindi non voglio vedere gli abbinamenti
        <small class="hint">${drawn ? 'Bloccato dopo l\'estrazione.' : 'Se la togli, potrai vedere gli abbinamenti dopo l\'estrazione (e tutti lo sapranno). Si può cambiare solo prima di estrarre.'}</small></span></label>
      <button class="btn" type="submit">Salva</button></form></section>`;

    // Iscritti
    h += `<section><div class="sh"><h2>Iscritti<span>${n}</span></h2></div>
      ${n ? `<div class="rows">${ppl.map(p => `<div class="rowp">${av(p.avatar)}<div class="t"><b>${esc(p.name)}</b>
        <small>Iscritto il ${esc(fmtWhen(p.createdAt))}${p.locked ? ' · bloccato per troppi PIN errati' : ''}${p.pinResetAt ? ' · PIN reimpostato' : ''}</small></div>
        <div class="acts"><button class="mini" data-action="reset-pin" data-id="${esc(p.id)}" data-name="${esc(p.name)}">PIN</button>
        ${drawn ? '' : `<button class="mini danger" data-action="remove" data-id="${esc(p.id)}" data-name="${esc(p.name)}" aria-label="Rimuovi ${esc(p.name)}">✕</button>`}</div></div>`).join('')}</div>`
        : '<div class="empty">Nessun iscritto per ora.</div>'}
      ${DEMO && !drawn ? '<div class="ctrl"><button class="btn ghost" data-action="demo-seed">+ Aggiungi 5 iscritti di prova</button></div>' : ''}</section>`;

    // Abbinamenti (solo se consentiti)
    if (A.pairs) {
      h += `<section><details class="info" style="margin-top:0"><summary>Mostra gli abbinamenti (${A.pairs.length})</summary>
        <div class="rows" style="margin-top:10px">${A.pairs.map(x => `<div class="pair">${av(x.santaAvatar)}${esc(x.santa)}<span class="arr">→</span>${av(x.recipientAvatar)}${esc(x.recipient)}</div>`).join('')}</div></details></section>`;
    }

    // Sicurezza
    h += `<section><div class="sh"><h2>Sicurezza</h2></div><form class="card form" id="pwform">
      <div class="field"><label for="npw">Nuova password organizzatore</label><input class="inp" id="npw" name="pw" type="password" minlength="6" autocomplete="new-password"></div>
      <div class="ctrl" style="margin-top:0"><button class="btn ghost" type="submit">Cambia password</button><button class="btn ghost" type="button" data-action="host-logout">Esci dall'area</button></div></form></section>`;

    return page(h);
  }

  /* ---------- Finestra di conferma (sostituisce confirm/prompt) ---------- */
  function modal({ title, text = '', input = null, ok = 'Conferma', danger = false }) {
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.className = 'ov';
      ov.innerHTML = `<div class="panel" role="dialog" aria-modal="true" aria-labelledby="mt">
        <h3 id="mt">${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}
        ${input ? `<input class="inp ${input.cls || ''}" id="mi" type="${input.type || 'text'}" ${input.attrs || ''} aria-label="${esc(title)}">` : ''}
        <div class="msg err" id="merr" hidden style="margin:10px 0 0"></div>
        <div class="acts"><button class="btn ghost" data-x>Annulla</button><button class="btn ${danger ? 'danger' : ''}" data-ok>${esc(ok)}</button></div></div>`;
      document.body.appendChild(ov);
      const inp = ov.querySelector('#mi');
      const done = v => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
      const confirm = () => {
        if (!inp) return done(true);
        const v = inp.value.trim();
        if (input.test && !input.test(v)) { const e = ov.querySelector('#merr'); e.textContent = input.error; e.hidden = false; return; }
        done(v);
      };
      const onKey = e => { if (e.key === 'Escape') done(null); if (e.key === 'Enter' && inp) { e.preventDefault(); confirm(); } };
      document.addEventListener('keydown', onKey);
      ov.addEventListener('click', e => {
        if (e.target === ov || e.target.closest('[data-x]')) done(null);
        else if (e.target.closest('[data-ok]')) confirm();
      });
      (inp || ov.querySelector('[data-ok]')).focus();
    });
  }

  /* ---------------------------------------------------------------
     6. AZIONI
     --------------------------------------------------------------- */
  function formErr(msg) { const e = $('#ferr'); if (e) { e.textContent = msg; e.hidden = !msg; if (msg) e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } }
  function busy(form, on) { form.querySelectorAll('button').forEach(b => { b.disabled = on; }); }

  // Clic (delegati: un solo ascoltatore per tutta la pagina)
  document.addEventListener('click', async e => {
    const t = e.target;

    // scelta avatar
    const avb = t.closest('[data-av]');
    if (avb) {
      avb.parentElement.querySelectorAll('[data-av]').forEach(b => b.setAttribute('aria-checked', 'false'));
      avb.setAttribute('aria-checked', 'true');
      avb.closest('form').elements.avatar.value = avb.dataset.av;
      return;
    }
    // tessera del muro: vai al PIN
    const lg = t.closest('[data-login]');
    if (lg) { location.hash = 'accedi/' + lg.dataset.login; return; }
    // domande pronte in chat
    const pr = t.closest('[data-prompt]');
    if (pr) { const ta = $('#txt'); ta.value = pr.dataset.prompt; grow(ta); ta.focus(); return; }
    if (t.closest('#meChip')) { location.hash = 'profilo'; return; }

    const a = t.closest('[data-action]');
    if (!a) return;
    const act = a.dataset.action;

    try {
      if (act === 'invite') {
        const link = inviteLink(), name = S.pub.event.name;
        if (navigator.share) { try { await navigator.share({ title: name, text: `Partecipa al ${name}!`, url: link }); } catch (x) {} }
        else if (await copy(link)) toast('Link copiato: incollalo nel gruppo!');
      }
      else if (act === 'copy-link') { if (await copy(inviteLink())) toast('Link copiato'); }
      else if (act === 'pin-seen') { lsSet('ss_pinseen_' + S.me.me.id, S.me.me.pinResetAt); render(); }
      else if (act === 'logout') {
        try { await api('ss_logout', { p_token: S.token }); } catch (x) {}
        dropSession(); location.hash = ''; await refresh(); render(); toast('Sei uscito da questo dispositivo');
      }
      else if (act === 'delete-me') {
        const ok = await modal({ title: 'Cancellare l\'iscrizione?', text: 'Il tuo profilo sparirà dal Secret Santa. Potrai iscriverti di nuovo finché le iscrizioni sono aperte.', ok: 'Cancella', danger: true });
        if (!ok) return;
        await api('ss_delete_me', { p_token: S.token });
        dropSession(); location.hash = ''; await refresh(); render(); toast('Iscrizione cancellata');
      }
      else if (act === 'draw') {
        const n = S.adminData.people.length, see = S.adminData.event.hostCanSee;
        const ok = await modal({ title: 'Avviare l\'estrazione?',
          text: `Estrarrò <b>${n} partecipanti</b> in un unico cerchio: ognuno fa un regalo e ne riceve uno. Le iscrizioni si chiudono e si aprono le chat.${see ? '' : ' Nemmeno tu vedrai gli abbinamenti.'}`,
          ok: 'Avvia estrazione 🎁' });
        if (!ok) return;
        const r = await api('ss_admin_draw', { p_token: S.admin });
        toast(`Estrazione fatta: ${r.count} partecipanti 🎁`);
        await refresh(); await refreshHost();
      }
      else if (act === 'undo') {
        const ok = await modal({ title: 'Annullare l\'estrazione?',
          text: 'Abbinamenti e <b>tutti i messaggi delle chat</b> verranno cancellati e le iscrizioni si riapriranno. Serve, per esempio, per aggiungere un ritardatario. Dopo dovrai rifare l\'estrazione.',
          ok: 'Sì, annulla', danger: true });
        if (!ok) return;
        await api('ss_admin_undo_draw', { p_token: S.admin });
        toast('Estrazione annullata, iscrizioni riaperte');
        await refresh(); await refreshHost();
      }
      else if (act === 'remove') {
        const ok = await modal({ title: 'Rimuovere ' + a.dataset.name + '?', text: 'Il profilo verrà cancellato dal Secret Santa.', ok: 'Rimuovi', danger: true });
        if (!ok) return;
        await api('ss_admin_remove', { p_token: S.admin, p_id: a.dataset.id });
        toast('Iscritto rimosso'); await refreshHost();
      }
      else if (act === 'reset-pin') {
        const pin = await modal({ title: 'Nuovo PIN per ' + a.dataset.name,
          text: 'Comunicalo solo a questa persona. Verrà disconnessa dagli altri dispositivi e al prossimo accesso vedrà che il PIN è stato reimpostato.',
          input: { cls: 'pin', type: 'text', attrs: 'inputmode="numeric" maxlength="4" autocomplete="off" style="margin:0 auto;display:block"', test: v => /^[0-9]{4}$/.test(v), error: 'Servono 4 cifre.' },
          ok: 'Imposta PIN' });
        if (!pin) return;
        await api('ss_admin_reset_pin', { p_token: S.admin, p_id: a.dataset.id, p_pin: pin });
        toast('PIN reimpostato'); await refreshHost();
      }
      else if (act === 'host-logout') {
        try { await api('ss_admin_logout', { p_token: S.admin }); } catch (x) {}
        S.admin = null; S.adminData = null; lsSet(KEY.admin, null); location.hash = ''; render();
      }
      else if (act === 'demo-seed') { const k = window.DemoAPI.seed(5); toast(k ? `Aggiunti ${k} iscritti di prova` : 'Iscritti di prova già presenti'); await refresh(); await refreshHost(); }
      else if (act === 'demo-reset') {
        const ok = await modal({ title: 'Azzerare la demo?', text: 'Cancella tutti i dati di prova salvati in questo browser.', ok: 'Azzera', danger: true });
        if (!ok) return;
        window.DemoAPI.reset(); Object.keys(localStorage).filter(k => k.startsWith('ss_')).forEach(k => localStorage.removeItem(k));
        location.href = location.pathname;
      }
    } catch (err) { toast(err.message); }
  });

  // Ricerca nel muro "Chi sei?" (filtra senza ridisegnare)
  document.addEventListener('input', e => {
    if (e.target.id === 'q') {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll('#loginwall [data-login]').forEach(b => { b.hidden = q && !b.dataset.name.includes(q); });
    }
    if (e.target.id === 'txt') grow(e.target);
    // PIN di accesso: appena ci sono 4 cifre, entra
    if (e.target.id === 'pin') {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
      if (e.target.value.length === 4) e.target.form.requestSubmit();
    }
    if (e.target.classList && e.target.classList.contains('pin') && e.target.id !== 'pin') e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
  });

  // In chat: Invio manda il messaggio (su computer), Maiusc+Invio va a capo
  document.addEventListener('keydown', e => {
    if (e.target.id === 'txt' && e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) {
      e.preventDefault(); e.target.form.requestSubmit();
    }
  });

  // Invio dei moduli
  document.addEventListener('submit', async e => {
    const f = e.target;
    e.preventDefault();

    // Chat
    if (f.id === 'composer') return sendMsg(f);

    // Iscrizione / modifica profilo
    if (f.id === 'pform') {
      const v = k => (f.elements[k] ? f.elements[k].value.trim() : '');
      const likes = [v('like0'), v('like1'), v('like2')];
      const mode = f.dataset.mode;
      const lockNames = f.elements.first.disabled;
      if (!lockNames && (!v('first') || !v('last'))) return formErr('Inserisci nome e cognome.');
      if (likes.some(x => !x)) return formErr('Scrivi tutte e 3 le cose che ti piacciono.');
      if (mode === 'join') {
        if (!/^[0-9]{4}$/.test(v('pin'))) return formErr('Il PIN deve essere di 4 cifre.');
        if (v('pin') !== v('pin2')) return formErr('I due PIN non coincidono.');
      }
      formErr(''); busy(f, true);
      try {
        if (mode === 'join') {
          const r = await api('ss_register', { p_first: v('first'), p_last: v('last'), p_avatar: v('avatar'), p_likes: likes, p_pin: v('pin') });
          S.token = r.token; lsSet(KEY.token, r.token);
          await refresh(); location.hash = ''; toast('Benvenuto nel Secret Santa! 🎄');
        } else {
          await api('ss_update_profile', { p_token: S.token, p_first: v('first'), p_last: v('last'), p_avatar: v('avatar'), p_likes: likes });
          await refresh(); location.hash = ''; toast('Profilo aggiornato');
        }
      } catch (err) { formErr(err.message); }
      finally { busy(f, false); }
      return;
    }

    // Accesso con PIN
    if (f.id === 'loginform') {
      const pin = f.elements.pin.value.trim();
      if (!/^[0-9]{4}$/.test(pin)) return formErr('Il PIN è di 4 cifre.');
      busy(f, true); formErr('');
      try {
        const r = await api('ss_login', { p_id: f.dataset.id, p_pin: pin });
        if (!r.ok) { formErr(r.error); f.elements.pin.value = ''; f.elements.pin.focus(); return; }
        S.token = r.token; lsSet(KEY.token, r.token);
        await refresh(); location.hash = ''; toast('Bentornato, ' + first(S.me.me.first) + '!');
      } catch (err) { formErr(err.message); }
      finally { busy(f, false); }
      return;
    }

    // Accesso organizzatore
    if (f.id === 'hostlogin') {
      busy(f, true); formErr('');
      try {
        const r = await api('ss_admin_login', { p_password: f.elements.pw.value });
        if (!r.ok) { formErr(r.error); return; }
        S.admin = r.token; lsSet(KEY.admin, r.token);
        await refreshHost();
      } catch (err) { formErr(err.message); }
      finally { busy(f, false); }
      return;
    }

    // Dati evento
    if (f.id === 'eventform') {
      const el = f.elements;
      busy(f, true);
      try {
        await api('ss_admin_update_event', { p_token: S.admin, p_name: el.name.value, p_budget: el.budget.value,
          p_date: el.date.value, p_note: el.note.value, p_host_can_see: !el.participant.checked });
        toast('Dati salvati'); document.activeElement.blur(); await refresh(); await refreshHost();
      } catch (err) { toast(err.message); }
      finally { busy(f, false); }
      return;
    }

    // Cambio password organizzatore
    if (f.id === 'pwform') {
      const pw = f.elements.pw.value;
      if (pw.length < 6) return toast('Almeno 6 caratteri.');
      try { await api('ss_admin_set_password', { p_token: S.admin, p_new: pw }); f.reset(); toast('Password cambiata'); }
      catch (err) { toast(err.message); }
    }
  });

  /* ---------------------------------------------------------------
     7. AVVIO
     --------------------------------------------------------------- */
  window.addEventListener('hashchange', () => {
    render();
    if (!route().name.startsWith('chat-')) window.scrollTo(0, 0);
    if (route().name === 'organizzatore' && S.admin) refreshHost();
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    if (route().name.startsWith('chat-')) loadChat(false);
    else if (route().name === 'organizzatore') refreshHost(true);
    else if (await refresh()) softRender();
  });

  (async function boot() {
    renderHeader();
    await refresh();
    render();
    if (route().name === 'organizzatore' && S.admin) refreshHost();
    setInterval(loop, POLL);
  })();
})();
