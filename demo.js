/* =====================================================================
   BACKEND DI PROVA (modalità demo)
   ---------------------------------------------------------------------
   Imita, una per una, le funzioni RPC del database Supabase
   (supabase-setup.sql), salvando tutto nel localStorage del browser.
   Serve solo per provare l'app prima di collegare Supabase: i dati NON
   sono condivisi tra telefoni diversi. Con Supabase collegato questo
   file non viene usato.
   ===================================================================== */
(function () {
  const KEY = 'ss_demo_v1';
  const AVATARS = ['🦌', '⛄', '🎄', '🍪', '🔔', '🌟', '🧦', '🐧', '🦊', '🍫', '🦉', '☕'];
  const NAMES = [['Giulia', 'Esposito'], ['Marco', 'Russo'], ['Sara', 'De Luca'], ['Luca', 'Romano'],
    ['Chiara', 'Ferrara'], ['Davide', 'Greco'], ['Marta', 'Coppola'], ['Pietro', 'Rinaldi'],
    ['Anna', 'Vitale'], ['Simone', 'Caruso']];
  const LIKES = ['libri gialli', 'caffè speciale', 'vinili', 'piante grasse', 'cioccolato fondente',
    'giochi da tavolo', 'calzini buffi', 'fotografia', 'tè verde', 'serie TV', 'trekking', 'fumetti'];

  const now = () => new Date().toISOString();
  const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
  const fail = (code, text) => { const e = new Error(code + '|' + text); throw e; };

  function load() {
    try { const d = JSON.parse(localStorage.getItem(KEY)); if (d) return d; } catch (e) {}
    return {
      config: { name: 'Secret Santa', budget: '15 €', date: '', note: '', phase: 'registration',
        round: 0, hostCanSee: false, drawnAt: null, admin: 'demo' },
      people: [], sessions: {}, admins: {}, assignments: [], messages: [], seq: 0
    };
  }
  function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {} }
  function me(d, token) {
    const id = d.sessions[token];
    const p = id && d.people.find(x => x.id === id);
    if (!p) fail('SESSIONE', 'Sessione scaduta: rientra con il tuo PIN.');
    return p;
  }
  function admin(d, token) { if (!d.admins[token]) fail('ADMIN', 'Accesso organizzatore scaduto: inserisci di nuovo la password.'); }
  function likes(arr) {
    const out = (arr || []).map(x => String(x || '').trim().slice(0, 60)).filter(Boolean);
    if (out.length !== 3) fail('GUSTI', 'Scrivi 3 cose che ti piacciono.');
    return out;
  }
  function names(first, last) {
    first = String(first || '').trim(); last = String(last || '').trim();
    if (!first || !last || first.length > 40 || last.length > 40) fail('DATI', 'Inserisci nome e cognome (massimo 40 caratteri ciascuno).');
    return [first, last];
  }
  const full = p => p.first + ' ' + p.last;
  function thread(d, p, box) {
    if (d.config.phase !== 'drawn') fail('FASE', "Le chat si aprono dopo l'estrazione.");
    if (box === 'a') { const a = d.assignments.find(x => x.santa === p.id); return { rec: a && a.rec, santaSide: true }; }
    return { rec: p.id, santaSide: false };
  }
  const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

  const F = {
    public_state(d) {
      return { event: { name: d.config.name, budget: d.config.budget, date: d.config.date, note: d.config.note,
        phase: d.config.phase, round: d.config.round, hostCanSee: d.config.hostCanSee, drawnAt: d.config.drawnAt, configured: true },
        people: d.people.map(p => ({ id: p.id, name: full(p), avatar: p.avatar })) };
    },
    register(d, a) {
      if (d.config.phase !== 'registration') fail('CHIUSO', "Le iscrizioni sono chiuse: l'estrazione è già stata fatta.");
      const [first, last] = names(a.p_first, a.p_last);
      if (!a.p_avatar) fail('DATI', 'Scegli un avatar.');
      if (!/^[0-9]{4}$/.test(a.p_pin || '')) fail('PIN', 'Il PIN deve essere di 4 cifre.');
      const l = likes(a.p_likes);
      if (d.people.some(p => p.first.toLowerCase() === first.toLowerCase() && p.last.toLowerCase() === last.toLowerCase()))
        fail('DOPPIO', "C'è già un iscritto con questo nome. Se sei tu, usa «Sono già iscritto».");
      const p = { id: uid(), first, last, avatar: a.p_avatar, likes: l, pin: a.p_pin, failed: 0, lockedUntil: null, pinResetAt: null, createdAt: now() };
      d.people.push(p);
      const t = token(); d.sessions[t] = p.id;
      return { token: t, id: p.id };
    },
    login(d, a) {
      const p = d.people.find(x => x.id === a.p_id);
      if (!p) return { ok: false, error: 'Profilo non trovato.' };
      if (p.lockedUntil && new Date(p.lockedUntil) > new Date()) return { ok: false, error: 'Troppi tentativi sbagliati. Riprova tra qualche minuto.' };
      if (p.pin === a.p_pin) { p.failed = 0; p.lockedUntil = null; const t = token(); d.sessions[t] = p.id; return { ok: true, token: t }; }
      p.failed++;
      if (p.failed >= 5) { p.failed = 0; p.lockedUntil = new Date(Date.now() + 600e3).toISOString(); return { ok: false, error: 'PIN errato. Profilo bloccato per 10 minuti.' }; }
      const left = 5 - p.failed;
      return { ok: false, error: 'PIN errato. ' + (left === 1 ? 'Ultimo tentativo' : 'Restano ' + left + ' tentativi') + ' prima del blocco.' };
    },
    me(d, a) {
      const p = me(d, a.p_token), c = d.config;
      let rec = null, lastInA = null, lastInB = null;
      if (c.phase === 'drawn') {
        const as = d.assignments.find(x => x.santa === p.id);
        const r = as && d.people.find(x => x.id === as.rec);
        if (r) rec = { name: full(r), first: r.first, avatar: r.avatar, likes: r.likes };
        const inA = d.messages.filter(m => as && m.rec === as.rec && m.round === c.round && !m.fromSanta);
        const inB = d.messages.filter(m => m.rec === p.id && m.round === c.round && m.fromSanta);
        lastInA = inA.length ? inA[inA.length - 1].id : null;
        lastInB = inB.length ? inB[inB.length - 1].id : null;
      }
      return { me: { id: p.id, first: p.first, last: p.last, avatar: p.avatar, likes: p.likes, pinResetAt: p.pinResetAt },
        phase: c.phase, round: c.round, recipient: rec, lastInA, lastInB };
    },
    update_profile(d, a) {
      const p = me(d, a.p_token);
      if (!a.p_avatar) fail('DATI', 'Scegli un avatar.');
      p.avatar = a.p_avatar; p.likes = likes(a.p_likes);
      if (d.config.phase === 'registration') {
        const [first, last] = names(a.p_first, a.p_last);
        if (d.people.some(x => x.id !== p.id && x.first.toLowerCase() === first.toLowerCase() && x.last.toLowerCase() === last.toLowerCase()))
          fail('DOPPIO', "C'è già un iscritto con questo nome.");
        p.first = first; p.last = last;
      }
      return { ok: true };
    },
    delete_me(d, a) {
      const p = me(d, a.p_token);
      if (d.config.phase !== 'registration') fail('CHIUSO', "Dopo l'estrazione non puoi più cancellarti: chiedi all'organizzatore.");
      d.people = d.people.filter(x => x.id !== p.id);
      Object.keys(d.sessions).forEach(k => { if (d.sessions[k] === p.id) delete d.sessions[k]; });
      return { ok: true };
    },
    logout(d, a) { delete d.sessions[a.p_token]; return { ok: true }; },
    get_messages(d, a) {
      const p = me(d, a.p_token), t = thread(d, p, a.p_box);
      return d.messages.filter(m => m.rec === t.rec && m.round === d.config.round && m.id > (a.p_after || 0))
        .map(m => ({ id: m.id, mine: m.fromSanta === t.santaSide, body: m.body, at: m.at }));
    },
    send(d, a) {
      const p = me(d, a.p_token), t = thread(d, p, a.p_box);
      const body = String(a.p_body || '').trim();
      if (!body) fail('DATI', 'Il messaggio è vuoto.');
      if (body.length > 1000) fail('DATI', 'Messaggio troppo lungo (massimo 1000 caratteri).');
      const m = { id: ++d.seq, round: d.config.round, rec: t.rec, fromSanta: t.santaSide, body, at: now() };
      d.messages.push(m);
      return { id: m.id, mine: true, body, at: m.at };
    },
    admin_login(d, a) {
      if (a.p_password !== d.config.admin) return { ok: false, error: 'Password non corretta. (In demo è: demo)' };
      const t = token(); d.admins[t] = true; return { ok: true, token: t };
    },
    admin_logout(d, a) { delete d.admins[a.p_token]; return { ok: true }; },
    admin_state(d, a) {
      admin(d, a.p_token); const c = d.config;
      const msgs = d.messages.filter(m => m.round === c.round);
      return {
        event: { name: c.name, budget: c.budget, date: c.date, note: c.note, phase: c.phase, round: c.round, hostCanSee: c.hostCanSee, drawnAt: c.drawnAt },
        people: d.people.map(p => ({ id: p.id, name: full(p), avatar: p.avatar, createdAt: p.createdAt, pinResetAt: p.pinResetAt,
          locked: !!(p.lockedUntil && new Date(p.lockedUntil) > new Date()) })),
        messages: msgs.length,
        activeChats: new Set(msgs.map(m => m.rec + m.fromSanta)).size,
        pairs: c.hostCanSee && c.phase === 'drawn' ? d.assignments.map(x => {
          const s = d.people.find(p => p.id === x.santa), r = d.people.find(p => p.id === x.rec);
          return { santa: full(s), santaAvatar: s.avatar, recipient: full(r), recipientAvatar: r.avatar };
        }).sort((x, y) => x.santa.localeCompare(y.santa)) : null
      };
    },
    admin_update_event(d, a) {
      admin(d, a.p_token); const c = d.config;
      c.name = String(a.p_name || '').trim().slice(0, 60) || 'Secret Santa';
      c.budget = String(a.p_budget || '').trim().slice(0, 40);
      c.date = String(a.p_date || '').trim().slice(0, 80);
      c.note = String(a.p_note || '').trim().slice(0, 400);
      if (c.phase === 'registration') c.hostCanSee = !!a.p_host_can_see;
      return { ok: true };
    },
    admin_draw(d, a) {
      admin(d, a.p_token); const c = d.config;
      if (c.phase !== 'registration') fail('FASE', "L'estrazione è già stata fatta.");
      const ids = d.people.map(p => p.id), n = ids.length;
      if (n < 3) fail('POCHI', "Servono almeno 3 partecipanti per l'estrazione.");
      for (let i = n - 1; i > 0; i--) { const j = rnd(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; } // Fisher-Yates
      d.assignments = ids.map((id, i) => ({ santa: id, rec: ids[(i + 1) % n] }));      // un unico cerchio
      c.phase = 'drawn'; c.round++; c.drawnAt = now();
      return { ok: true, count: n };
    },
    admin_undo_draw(d, a) {
      admin(d, a.p_token); const c = d.config;
      if (c.phase !== 'drawn') fail('FASE', "Non c'è nessuna estrazione da annullare.");
      d.messages = d.messages.filter(m => m.round !== c.round);
      d.assignments = []; c.phase = 'registration'; c.drawnAt = null;
      return { ok: true };
    },
    admin_remove(d, a) {
      admin(d, a.p_token);
      if (d.config.phase !== 'registration') fail('FASE', "Dopo l'estrazione non si può rimuovere nessuno: annulla prima l'estrazione.");
      d.people = d.people.filter(p => p.id !== a.p_id);
      return { ok: true };
    },
    admin_reset_pin(d, a) {
      admin(d, a.p_token);
      if (!/^[0-9]{4}$/.test(a.p_pin || '')) fail('PIN', 'Il PIN deve essere di 4 cifre.');
      const p = d.people.find(x => x.id === a.p_id);
      if (p) { p.pin = a.p_pin; p.failed = 0; p.lockedUntil = null; p.pinResetAt = now(); }
      Object.keys(d.sessions).forEach(k => { if (d.sessions[k] === a.p_id) delete d.sessions[k]; });
      return { ok: true };
    },
    admin_set_password(d, a) {
      admin(d, a.p_token);
      if (String(a.p_new || '').length < 6) fail('DATI', 'La password deve avere almeno 6 caratteri.');
      d.config.admin = a.p_new; return { ok: true };
    }
  };

  window.DemoAPI = {
    /* chiamata con lo stesso nome della RPC Supabase, es. call('ss_me', {p_token}) */
    async call(fn, args) {
      await new Promise(r => setTimeout(r, 120)); // piccola attesa, come una rete vera
      const name = fn.replace(/^ss_/, '');
      if (!F[name]) throw new Error('ERR|Funzione sconosciuta: ' + fn);
      const d = load();
      const out = F[name](d, args || {});
      save(d);
      return JSON.parse(JSON.stringify(out));
    },
    /* aggiunge iscritti finti per provare l'estrazione */
    seed(n) {
      const d = load();
      let added = 0;
      for (const [first, last] of NAMES) {
        if (added >= n) break;
        if (d.people.some(p => p.first === first && p.last === last)) continue;
        const pick = () => LIKES[rnd(LIKES.length)];
        d.people.push({ id: uid(), first, last, avatar: AVATARS[rnd(AVATARS.length)], likes: [pick(), pick(), pick()],
          pin: '1234', failed: 0, lockedUntil: null, pinResetAt: null, createdAt: now() });
        added++;
      }
      save(d); return added;
    },
    reset() { localStorage.removeItem(KEY); }
  };
})();
