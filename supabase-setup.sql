-- =====================================================================
--  SECRET SANTA · Setup del database Supabase
-- ---------------------------------------------------------------------
--  Come usarlo:
--    1. Supabase > SQL Editor > New query
--    2. Incolla TUTTO questo file
--    3. Cambia la password dell'organizzatore nell'ULTIMA riga
--    4. Premi "Run"
--
--  Principio di sicurezza:
--    - Le tabelle sono chiuse (RLS attivo, nessuna policy): dal browser
--      nessuno può leggerle o scriverle direttamente.
--    - Tutto passa da funzioni RPC "security definer" che controllano
--      chi sei (token di sessione) e restituiscono SOLO ciò che puoi vedere.
--    - L'estrazione avviene qui, sul server: gli abbinamenti non passano
--      mai dal telefono dell'organizzatore.
--    - I PIN e la password sono salvati cifrati (bcrypt), i token come hash.
--
--  Tutte le tabelle e funzioni hanno il prefisso ss_, quindi puoi usare
--  anche un progetto Supabase già esistente senza conflitti.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. TABELLE
-- ---------------------------------------------------------------------

-- Configurazione dell'evento (una sola riga, id = 1)
create table if not exists ss_config (
  id             int primary key default 1 check (id = 1),
  event_name     text not null default 'Secret Santa',
  budget         text not null default '',      -- es. "15 €"
  exchange_date  text not null default '',      -- es. "Venerdì 19 dicembre, sede"
  note           text not null default '',      -- messaggio libero dell'organizzatore
  phase          text not null default 'registration'
                 check (phase in ('registration', 'drawn')),
  round          int  not null default 0,       -- aumenta a ogni estrazione
  host_can_see   boolean not null default false,-- l'organizzatore può vedere gli abbinamenti?
  admin_hash     text,                          -- password organizzatore (bcrypt)
  admin_failed   int  not null default 0,
  admin_locked_until timestamptz,
  drawn_at       timestamptz,
  updated_at     timestamptz not null default now()
);
insert into ss_config (id) values (1) on conflict (id) do nothing;

-- Partecipanti
create table if not exists ss_participants (
  id            uuid primary key default gen_random_uuid(),
  first_name    text not null,
  last_name     text not null,
  avatar        text not null,
  likes         text[] not null default '{}',   -- le 3 cose che piacciono
  pin_hash      text not null,                  -- PIN a 4 cifre (bcrypt)
  failed        int  not null default 0,        -- tentativi PIN sbagliati
  locked_until  timestamptz,
  pin_reset_at  timestamptz,                    -- se l'organizzatore ha reimpostato il PIN
  created_at    timestamptz not null default now()
);

-- Sessioni dei partecipanti (un token per dispositivo)
create table if not exists ss_sessions (
  token_hash     text primary key,
  participant_id uuid not null references ss_participants(id) on delete cascade,
  created_at     timestamptz not null default now()
);

-- Sessioni dell'organizzatore (scadono dopo 12 ore)
create table if not exists ss_admin_sessions (
  token_hash  text primary key,
  created_at  timestamptz not null default now()
);

-- Abbinamenti: chi (santa) fa il regalo a chi (recipient)
create table if not exists ss_assignments (
  santa_id     uuid primary key references ss_participants(id) on delete cascade,
  recipient_id uuid not null unique references ss_participants(id) on delete cascade,
  round        int  not null
);

-- Messaggi. Ogni destinatario ha UNA conversazione con il proprio Babbo
-- Natale: la conversazione è identificata dal destinatario, e il mittente
-- è indicato solo come "from_santa" vero/falso. Nessun id del Babbo Natale
-- viene salvato nei messaggi.
create table if not exists ss_messages (
  id           bigint generated always as identity primary key,
  round        int  not null,
  recipient_id uuid not null references ss_participants(id) on delete cascade,
  from_santa   boolean not null,
  body         text not null check (char_length(body) between 1 and 1000),
  created_at   timestamptz not null default now()
);
create index if not exists ss_messages_thread_idx on ss_messages (recipient_id, round, id);

-- Chiudiamo le tabelle: solo le funzioni qui sotto possono toccarle
alter table ss_config         enable row level security;
alter table ss_participants   enable row level security;
alter table ss_sessions       enable row level security;
alter table ss_admin_sessions enable row level security;
alter table ss_assignments    enable row level security;
alter table ss_messages       enable row level security;
revoke all on ss_config, ss_participants, ss_sessions, ss_admin_sessions,
              ss_assignments, ss_messages from anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. FUNZIONI DI SERVIZIO (interne, non chiamabili dal browser)
-- ---------------------------------------------------------------------
-- Gli errori hanno il formato 'CODICE|Messaggio leggibile': l'app mostra
-- il messaggio e usa il codice (es. SESSIONE) per reagire.

create or replace function ss_hash(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(digest(coalesce(p, ''), 'sha256'), 'hex')
$$;

create or replace function ss_new_token() returns text
language sql volatile set search_path = public, extensions as $$
  select encode(gen_random_bytes(24), 'hex')
$$;

-- Restituisce l'id del partecipante collegato al token, oppure errore
create or replace function ss_uid(p_token text) returns uuid
language plpgsql stable security definer set search_path = public, extensions as $$
declare v uuid;
begin
  select participant_id into v from ss_sessions where token_hash = ss_hash(p_token);
  if v is null then
    raise exception 'SESSIONE|Sessione scaduta: rientra con il tuo PIN.';
  end if;
  return v;
end $$;

-- Verifica che il token sia di un organizzatore con sessione valida
create or replace function ss_check_admin(p_token text) returns void
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from ss_admin_sessions
                 where token_hash = ss_hash(p_token)
                   and created_at > now() - interval '12 hours') then
    raise exception 'ADMIN|Accesso organizzatore scaduto: inserisci di nuovo la password.';
  end if;
end $$;

-- Pulisce e valida le 3 cose che piacciono
create or replace function ss_clean_likes(p text[]) returns text[]
language plpgsql immutable set search_path = public, extensions as $$
declare out text[] := '{}'; x text;
begin
  foreach x in array coalesce(p, '{}') loop
    x := btrim(x);
    if char_length(x) > 0 then out := out || left(x, 60); end if;
  end loop;
  if coalesce(array_length(out, 1), 0) <> 3 then
    raise exception 'GUSTI|Scrivi 3 cose che ti piacciono.';
  end if;
  return out;
end $$;

-- ---------------------------------------------------------------------
-- 3. API PUBBLICA (chiunque abbia il link)
-- ---------------------------------------------------------------------

-- Stato dell'evento e muro degli iscritti (solo nome e avatar)
create or replace function ss_public_state() returns json
language sql stable security definer set search_path = public, extensions as $$
  select json_build_object(
    'event', (select json_build_object(
                'name', event_name, 'budget', budget, 'date', exchange_date,
                'note', note, 'phase', phase, 'round', round,
                'hostCanSee', host_can_see, 'drawnAt', drawn_at,
                'configured', admin_hash is not null)
              from ss_config where id = 1),
    'people', coalesce((select json_agg(json_build_object(
                  'id', id, 'name', first_name || ' ' || last_name, 'avatar', avatar)
                  order by created_at)
              from ss_participants), '[]'::json)
  )
$$;

-- Iscrizione: crea il profilo e restituisce un token di sessione
create or replace function ss_register(p_first text, p_last text, p_avatar text,
                                       p_likes text[], p_pin text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_id uuid; v_tok text; v_likes text[];
begin
  if (select phase from ss_config where id = 1) <> 'registration' then
    raise exception 'CHIUSO|Le iscrizioni sono chiuse: l''estrazione è già stata fatta.';
  end if;
  p_first := btrim(coalesce(p_first, '')); p_last := btrim(coalesce(p_last, ''));
  if char_length(p_first) not between 1 and 40 or char_length(p_last) not between 1 and 40 then
    raise exception 'DATI|Inserisci nome e cognome (massimo 40 caratteri ciascuno).';
  end if;
  if char_length(coalesce(p_avatar, '')) not between 1 and 16 then
    raise exception 'DATI|Scegli un avatar.';
  end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then
    raise exception 'PIN|Il PIN deve essere di 4 cifre.';
  end if;
  v_likes := ss_clean_likes(p_likes);
  if exists (select 1 from ss_participants
             where lower(first_name) = lower(p_first) and lower(last_name) = lower(p_last)) then
    raise exception 'DOPPIO|C''è già un iscritto con questo nome. Se sei tu, usa «Sono già iscritto».';
  end if;
  if (select count(*) from ss_participants) >= 300 then
    raise exception 'PIENO|Numero massimo di partecipanti raggiunto.';
  end if;

  insert into ss_participants (first_name, last_name, avatar, likes, pin_hash)
  values (p_first, p_last, p_avatar, v_likes, crypt(p_pin, gen_salt('bf')))
  returning id into v_id;

  v_tok := ss_new_token();
  insert into ss_sessions (token_hash, participant_id) values (ss_hash(v_tok), v_id);
  return json_build_object('token', v_tok, 'id', v_id);
end $$;

-- Accesso con PIN. Restituisce {ok, token} oppure {ok:false, error}.
-- (Non usa "raise" per non annullare il conteggio dei tentativi sbagliati.)
-- Dopo 5 errori il profilo si blocca per 10 minuti.
create or replace function ss_login(p_id uuid, p_pin text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare r ss_participants; v_tok text; v_left int;
begin
  select * into r from ss_participants where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', 'Profilo non trovato.');
  end if;
  if r.locked_until is not null and r.locked_until > now() then
    return json_build_object('ok', false, 'error',
      'Troppi tentativi sbagliati. Riprova tra ' ||
      greatest(1, ceil(extract(epoch from (r.locked_until - now())) / 60))::int || ' minuti.');
  end if;
  if r.pin_hash = crypt(coalesce(p_pin, ''), r.pin_hash) then
    update ss_participants set failed = 0, locked_until = null where id = p_id;
    v_tok := ss_new_token();
    insert into ss_sessions (token_hash, participant_id) values (ss_hash(v_tok), p_id);
    return json_build_object('ok', true, 'token', v_tok);
  end if;
  if r.failed + 1 >= 5 then
    update ss_participants set failed = 0, locked_until = now() + interval '10 minutes' where id = p_id;
    return json_build_object('ok', false, 'error', 'PIN errato. Profilo bloccato per 10 minuti.');
  end if;
  update ss_participants set failed = failed + 1 where id = p_id;
  v_left := 5 - (r.failed + 1);
  return json_build_object('ok', false, 'error',
    'PIN errato. ' || case when v_left = 1 then 'Ultimo tentativo' else 'Restano ' || v_left || ' tentativi' end ||
    ' prima del blocco.');
end $$;

-- ---------------------------------------------------------------------
-- 4. API DEL PARTECIPANTE (serve il token di sessione)
-- ---------------------------------------------------------------------

-- Il mio profilo + (dopo l'estrazione) il mio destinatario e i contatori chat
create or replace function ss_me(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare v_uid uuid := ss_uid(p_token); c ss_config; me ss_participants;
        rec ss_participants; v_rec uuid;
begin
  select * into c from ss_config where id = 1;
  select * into me from ss_participants where id = v_uid;
  if c.phase = 'drawn' then
    select recipient_id into v_rec from ss_assignments where santa_id = v_uid and round = c.round;
    select * into rec from ss_participants where id = v_rec;
  end if;
  return json_build_object(
    'me', json_build_object('id', me.id, 'first', me.first_name, 'last', me.last_name,
                            'avatar', me.avatar, 'likes', me.likes, 'pinResetAt', me.pin_reset_at),
    'phase', c.phase, 'round', c.round,
    -- Il destinatario: nome, avatar e gusti. Mai l'id del mio Babbo Natale.
    'recipient', case when v_rec is null then null else json_build_object(
                   'name', rec.first_name || ' ' || rec.last_name,
                   'first', rec.first_name, 'avatar', rec.avatar, 'likes', rec.likes) end,
    -- Ultimo messaggio ricevuto in ciascuna chat (per i badge "non letti")
    'lastInA', (select max(id) from ss_messages
                where v_rec is not null and recipient_id = v_rec and round = c.round and not from_santa),
    'lastInB', (select max(id) from ss_messages
                where c.phase = 'drawn' and recipient_id = v_uid and round = c.round and from_santa)
  );
end $$;

-- Modifica profilo. Nome e cognome si possono cambiare solo durante le iscrizioni;
-- avatar e gusti sempre (così il tuo Babbo Natale vede gli aggiornamenti).
create or replace function ss_update_profile(p_token text, p_first text, p_last text,
                                             p_avatar text, p_likes text[]) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_uid uuid := ss_uid(p_token); v_phase text;
begin
  select phase into v_phase from ss_config where id = 1;
  if char_length(coalesce(p_avatar, '')) not between 1 and 16 then
    raise exception 'DATI|Scegli un avatar.';
  end if;
  update ss_participants set avatar = p_avatar, likes = ss_clean_likes(p_likes) where id = v_uid;
  if v_phase = 'registration' then
    p_first := btrim(coalesce(p_first, '')); p_last := btrim(coalesce(p_last, ''));
    if char_length(p_first) not between 1 and 40 or char_length(p_last) not between 1 and 40 then
      raise exception 'DATI|Inserisci nome e cognome (massimo 40 caratteri ciascuno).';
    end if;
    if exists (select 1 from ss_participants where id <> v_uid
               and lower(first_name) = lower(p_first) and lower(last_name) = lower(p_last)) then
      raise exception 'DOPPIO|C''è già un iscritto con questo nome.';
    end if;
    update ss_participants set first_name = p_first, last_name = p_last where id = v_uid;
  end if;
  return json_build_object('ok', true);
end $$;

-- Cancella la propria iscrizione (solo prima dell'estrazione)
create or replace function ss_delete_me(p_token text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_uid uuid := ss_uid(p_token);
begin
  if (select phase from ss_config where id = 1) <> 'registration' then
    raise exception 'CHIUSO|Dopo l''estrazione non puoi più cancellarti: chiedi all''organizzatore.';
  end if;
  delete from ss_participants where id = v_uid;
  return json_build_object('ok', true);
end $$;

-- Esci da questo dispositivo
create or replace function ss_logout(p_token text) returns json
language sql volatile security definer set search_path = public, extensions as $$
  delete from ss_sessions where token_hash = ss_hash(p_token);
  select json_build_object('ok', true);
$$;

-- Risolve quale conversazione usare:
--   box 'a' = "Il tuo destinatario": scrivi tu, come Babbo Natale
--   box 'b' = "Il tuo Babbo Natale": ti scrive chi ti ha pescato
create or replace function ss_thread(v_uid uuid, p_box text, out v_rec uuid, out v_round int, out v_santa_side boolean)
language plpgsql stable security definer set search_path = public, extensions as $$
declare c ss_config;
begin
  select * into c from ss_config where id = 1;
  if c.phase <> 'drawn' then
    raise exception 'FASE|Le chat si aprono dopo l''estrazione.';
  end if;
  v_round := c.round;
  if p_box = 'a' then
    select recipient_id into v_rec from ss_assignments where santa_id = v_uid and round = c.round;
    v_santa_side := true;
  elsif p_box = 'b' then
    v_rec := v_uid;
    v_santa_side := false;
  else
    raise exception 'DATI|Chat non valida.';
  end if;
  if v_rec is null then
    raise exception 'FASE|Non risulti nell''estrazione: parlane con l''organizzatore.';
  end if;
end $$;

-- Messaggi di una chat (solo quelli con id > p_after, per aggiornare in modo leggero)
create or replace function ss_get_messages(p_token text, p_box text, p_after bigint default 0) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare v_uid uuid := ss_uid(p_token); t record;
begin
  select * into t from ss_thread(v_uid, p_box);
  return coalesce((
    select json_agg(json_build_object('id', id, 'mine', from_santa = t.v_santa_side,
                                      'body', body, 'at', created_at) order by id)
    from (select * from ss_messages
          where recipient_id = t.v_rec and round = t.v_round and id > coalesce(p_after, 0)
          order by id limit 500) m
  ), '[]'::json);
end $$;

-- Invia un messaggio
create or replace function ss_send(p_token text, p_box text, p_body text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_uid uuid := ss_uid(p_token); t record; v_id bigint; v_at timestamptz;
begin
  select * into t from ss_thread(v_uid, p_box);
  p_body := btrim(coalesce(p_body, ''));
  if char_length(p_body) = 0 then raise exception 'DATI|Il messaggio è vuoto.'; end if;
  if char_length(p_body) > 1000 then raise exception 'DATI|Messaggio troppo lungo (massimo 1000 caratteri).'; end if;
  -- antispam: massimo 20 messaggi al minuto per lato della conversazione
  if (select count(*) from ss_messages where recipient_id = t.v_rec and round = t.v_round
        and from_santa = t.v_santa_side and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'LENTO|Stai scrivendo troppo in fretta: aspetta un attimo.';
  end if;
  insert into ss_messages (round, recipient_id, from_santa, body)
  values (t.v_round, t.v_rec, t.v_santa_side, p_body)
  returning id, created_at into v_id, v_at;
  return json_build_object('id', v_id, 'mine', true, 'body', p_body, 'at', v_at);
end $$;

-- ---------------------------------------------------------------------
-- 5. API DELL'ORGANIZZATORE (serve il token admin)
-- ---------------------------------------------------------------------

create or replace function ss_admin_login(p_password text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare c ss_config; v_tok text;
begin
  select * into c from ss_config where id = 1;
  if c.admin_hash is null then
    return json_build_object('ok', false, 'error', 'Password organizzatore non impostata: esegui l''ultima riga dello script SQL.');
  end if;
  if c.admin_locked_until is not null and c.admin_locked_until > now() then
    return json_build_object('ok', false, 'error', 'Troppi tentativi sbagliati. Riprova tra qualche minuto.');
  end if;
  if c.admin_hash = crypt(coalesce(p_password, ''), c.admin_hash) then
    update ss_config set admin_failed = 0, admin_locked_until = null where id = 1;
    delete from ss_admin_sessions where created_at < now() - interval '12 hours';
    v_tok := ss_new_token();
    insert into ss_admin_sessions (token_hash) values (ss_hash(v_tok));
    return json_build_object('ok', true, 'token', v_tok);
  end if;
  if c.admin_failed + 1 >= 8 then
    update ss_config set admin_failed = 0, admin_locked_until = now() + interval '15 minutes' where id = 1;
  else
    update ss_config set admin_failed = admin_failed + 1 where id = 1;
  end if;
  return json_build_object('ok', false, 'error', 'Password non corretta.');
end $$;

create or replace function ss_admin_logout(p_token text) returns json
language sql volatile security definer set search_path = public, extensions as $$
  delete from ss_admin_sessions where token_hash = ss_hash(p_token);
  select json_build_object('ok', true);
$$;

-- Pannello: iscritti (senza PIN né gusti), statistiche, abbinamenti solo se consentiti
create or replace function ss_admin_state(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare c ss_config;
begin
  perform ss_check_admin(p_token);
  select * into c from ss_config where id = 1;
  return json_build_object(
    'event', json_build_object('name', c.event_name, 'budget', c.budget, 'date', c.exchange_date,
               'note', c.note, 'phase', c.phase, 'round', c.round,
               'hostCanSee', c.host_can_see, 'drawnAt', c.drawn_at),
    'people', coalesce((select json_agg(json_build_object(
                 'id', p.id, 'name', p.first_name || ' ' || p.last_name, 'avatar', p.avatar,
                 'createdAt', p.created_at, 'pinResetAt', p.pin_reset_at,
                 'locked', p.locked_until is not null and p.locked_until > now())
                 order by p.created_at) from ss_participants p), '[]'::json),
    'messages', (select count(*) from ss_messages where round = c.round),
    'activeChats', (select count(distinct (recipient_id, from_santa)) from ss_messages where round = c.round),
    'pairs', case when c.host_can_see and c.phase = 'drawn' then coalesce((
               select json_agg(json_build_object(
                        'santa', s.first_name || ' ' || s.last_name, 'santaAvatar', s.avatar,
                        'recipient', r.first_name || ' ' || r.last_name, 'recipientAvatar', r.avatar)
                        order by s.first_name, s.last_name)
               from ss_assignments a
               join ss_participants s on s.id = a.santa_id
               join ss_participants r on r.id = a.recipient_id
               where a.round = c.round), '[]'::json)
             else null end
  );
end $$;

-- Dati dell'evento. "Posso vedere gli abbinamenti" si può cambiare solo prima
-- dell'estrazione, così tutti sanno in anticipo come stanno le cose.
create or replace function ss_admin_update_event(p_token text, p_name text, p_budget text,
                                                 p_date text, p_note text, p_host_can_see boolean) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare c ss_config;
begin
  perform ss_check_admin(p_token);
  select * into c from ss_config where id = 1 for update;
  update ss_config set
    event_name    = coalesce(nullif(left(btrim(p_name), 60), ''), 'Secret Santa'),
    budget        = left(btrim(coalesce(p_budget, '')), 40),
    exchange_date = left(btrim(coalesce(p_date, '')), 80),
    note          = left(btrim(coalesce(p_note, '')), 400),
    host_can_see  = case when c.phase = 'registration' then coalesce(p_host_can_see, false) else c.host_can_see end,
    updated_at    = now()
  where id = 1;
  return json_build_object('ok', true);
end $$;

-- ESTRAZIONE. Mescola gli iscritti e li dispone in UN UNICO CERCHIO:
-- ognuno fa il regalo a chi lo segue. Risultato garantito:
--   - nessuno pesca se stesso
--   - nessuna coppia chiusa a 2 (A→B e B→A), con almeno 3 partecipanti
--   - tutti fanno e ricevono esattamente un regalo
create or replace function ss_admin_draw(p_token text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare c ss_config; ids uuid[]; n int; i int;
begin
  perform ss_check_admin(p_token);
  select * into c from ss_config where id = 1 for update;
  if c.phase <> 'registration' then
    raise exception 'FASE|L''estrazione è già stata fatta.';
  end if;
  select array_agg(id order by gen_random_uuid()) into ids from ss_participants;
  n := coalesce(array_length(ids, 1), 0);
  if n < 3 then
    raise exception 'POCHI|Servono almeno 3 partecipanti per l''estrazione.';
  end if;
  delete from ss_assignments;
  for i in 1..n loop
    insert into ss_assignments (santa_id, recipient_id, round)
    values (ids[i], ids[(i % n) + 1], c.round + 1);
  end loop;
  update ss_config set phase = 'drawn', round = c.round + 1, drawn_at = now(), updated_at = now() where id = 1;
  return json_build_object('ok', true, 'count', n);
end $$;

-- Annulla l'estrazione (es. per aggiungere un ritardatario).
-- Cancella abbinamenti e messaggi di questo giro e riapre le iscrizioni.
create or replace function ss_admin_undo_draw(p_token text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare c ss_config;
begin
  perform ss_check_admin(p_token);
  select * into c from ss_config where id = 1 for update;
  if c.phase <> 'drawn' then
    raise exception 'FASE|Non c''è nessuna estrazione da annullare.';
  end if;
  delete from ss_messages where round = c.round;
  delete from ss_assignments;
  update ss_config set phase = 'registration', drawn_at = null, updated_at = now() where id = 1;
  return json_build_object('ok', true);
end $$;

-- Rimuove un iscritto (solo prima dell'estrazione)
create or replace function ss_admin_remove(p_token text, p_id uuid) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
begin
  perform ss_check_admin(p_token);
  if (select phase from ss_config where id = 1) <> 'registration' then
    raise exception 'FASE|Dopo l''estrazione non si può rimuovere nessuno: annulla prima l''estrazione.';
  end if;
  delete from ss_participants where id = p_id;
  return json_build_object('ok', true);
end $$;

-- Reimposta il PIN di chi l'ha dimenticato. La persona viene disconnessa
-- dagli altri dispositivi e, al primo accesso, vede un avviso.
create or replace function ss_admin_reset_pin(p_token text, p_id uuid, p_pin text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
begin
  perform ss_check_admin(p_token);
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then
    raise exception 'PIN|Il PIN deve essere di 4 cifre.';
  end if;
  update ss_participants set pin_hash = crypt(p_pin, gen_salt('bf')), failed = 0,
         locked_until = null, pin_reset_at = now() where id = p_id;
  delete from ss_sessions where participant_id = p_id;
  return json_build_object('ok', true);
end $$;

-- Cambia la password dell'organizzatore
create or replace function ss_admin_set_password(p_token text, p_new text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
begin
  perform ss_check_admin(p_token);
  if char_length(coalesce(p_new, '')) < 6 then
    raise exception 'DATI|La password deve avere almeno 6 caratteri.';
  end if;
  update ss_config set admin_hash = crypt(p_new, gen_salt('bf')) where id = 1;
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- 6. PERMESSI
-- ---------------------------------------------------------------------
-- Le funzioni interne non sono chiamabili dal browser...
revoke execute on function ss_hash(text), ss_new_token(), ss_uid(text), ss_check_admin(text),
                           ss_clean_likes(text[]), ss_thread(uuid, text)
  from public, anon, authenticated;

-- ...quelle dell'API sì (con la chiave pubblica "publishable"/anon)
grant execute on function
  ss_public_state(), ss_register(text, text, text, text[], text), ss_login(uuid, text),
  ss_me(text), ss_update_profile(text, text, text, text, text[]), ss_delete_me(text), ss_logout(text),
  ss_get_messages(text, text, bigint), ss_send(text, text, text),
  ss_admin_login(text), ss_admin_logout(text), ss_admin_state(text),
  ss_admin_update_event(text, text, text, text, text, boolean), ss_admin_draw(text),
  ss_admin_undo_draw(text), ss_admin_remove(text, uuid), ss_admin_reset_pin(text, uuid, text),
  ss_admin_set_password(text, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. PASSWORD ORGANIZZATORE  ← CAMBIALA PRIMA DI PREMERE "RUN"
-- ---------------------------------------------------------------------
update ss_config
   set admin_hash = extensions.crypt('CAMBIA-QUESTA-PASSWORD', extensions.gen_salt('bf'))
 where id = 1;
