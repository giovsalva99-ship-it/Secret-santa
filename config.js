/* =====================================================================
   CONFIGURAZIONE · l'unico file da modificare
   ---------------------------------------------------------------------
   Finché supabaseUrl e supabaseKey restano quelli di esempio, l'app gira
   in MODALITÀ DEMO: funziona tutto, ma i dati restano nel browser di chi
   la apre (utile per provarla). Quando incolli i dati del tuo progetto
   Supabase, diventa condivisa tra tutti i telefoni.

   Dove trovarli: Supabase > Project Settings > API (o "API Keys")
     - supabaseUrl  = "Project URL"        es. https://abcdefgh.supabase.co
     - supabaseKey  = chiave "publishable" (sb_publishable_...) oppure "anon"
   La chiave pubblica è fatta per stare nel codice: la sicurezza la fanno
   le funzioni del database, non la segretezza della chiave.
   NON incollare mai qui la chiave "secret" o "service_role".
   ===================================================================== */
window.SS_CONFIG = {
  supabaseUrl: 'https://clpoaikycvrnyeytqkrh.supabase.co',
  supabaseKey: 'sb_publishable_wTMqvwpQPe79FS1O5Fw9pQ_YSn4BKit',

  // Testi del marchio (cambiali come vuoi)
  associationName: 'RUN Salerno',
  logo: 'logo.webp',        // metti '' per nasconderlo

  // Ogni quanti secondi l'app controlla le novità
  pollSeconds: 4
};
