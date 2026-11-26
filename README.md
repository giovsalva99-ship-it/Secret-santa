# Secret Santa

Web app per organizzare il Secret Santa dell'associazione: iscrizioni con profilo, estrazione a ciclo unico, chat anonime tra Babbo Natale e destinatario. Mobile-first, pubblicabile gratis su GitHub Pages, con database gratuito su Supabase.

## File

| File | Cosa contiene |
|---|---|
| `index.html` | Struttura della pagina |
| `style.css` | Stile grafico (stesso linguaggio visivo del sito Aule libere) |
| `app.js` | L'applicazione: schermate, fasi, chat, area organizzatore |
| `config.js` | **L'unico file da modificare**: dati di Supabase e nome dell'associazione |
| `demo.js` | Backend di prova, usato solo finché Supabase non è collegato |
| `supabase-setup.sql` | Tabelle e funzioni del database, da incollare in Supabase |
| `logo.webp` | Logo nella barra in alto |

## Provala subito (modalità demo)

Apri `index.html` nel browser, oppure caricala su GitHub Pages così com'è. Finché `config.js` contiene i valori di esempio, l'app gira in **modalità demo**: funziona tutto, ma i dati restano nel browser di chi la apre.

- Password organizzatore in demo: `demo`
- Nell'area organizzatore c'è il pulsante "Aggiungi 5 iscritti di prova" per testare l'estrazione
- Per simulare un'altra persona apri la stessa pagina con `?slot=2` alla fine dell'indirizzo, in un'altra scheda

## Messa online in 3 passi

### Passo 1 · Database su Supabase (10 minuti)

1. Entra su [supabase.com](https://supabase.com). Puoi creare un progetto nuovo (**New project**, piano Free) oppure usare un progetto che hai già: tabelle e funzioni hanno tutte il prefisso `ss_` e non toccano il resto.
2. Nel progetto apri **SQL Editor** > **New query**.
3. Apri `supabase-setup.sql`, copia tutto e incollalo nell'editor.
4. **Ultima riga del file**: sostituisci `CAMBIA-QUESTA-PASSWORD` con la password che userai come organizzatore.
5. Premi **Run**. Deve comparire "Success. No rows returned".
6. Vai su **Project Settings** > **API Keys** (o **API**) e copia:
   - il **Project URL** (tipo `https://abcdefgh.supabase.co`)
   - la chiave **publishable** (`sb_publishable_...`) oppure, nei progetti più vecchi, la chiave **anon**

> Non usare mai la chiave **secret** / **service_role**: darebbe pieno accesso al database a chiunque apra il sito.

### Passo 2 · Collega l'app

Apri `config.js` e incolla i due valori:

```js
supabaseUrl: 'https://abcdefgh.supabase.co',
supabaseKey: 'sb_publishable_xxxxxxxxxxxx',
```

Qui puoi anche cambiare `associationName` e il logo.

### Passo 3 · Pubblica su GitHub Pages

1. Su GitHub crea un nuovo repository pubblico, per esempio `secret-santa`.
2. **Add file** > **Upload files**: trascina tutti i file della cartella e conferma con **Commit changes**.
3. **Settings** > **Pages** > Source: **Deploy from a branch**, Branch: `main`, cartella `/ (root)` > **Save**.
4. Dopo un minuto il sito è online, per esempio su `https://TUO-UTENTE.github.io/secret-santa/`.

Aprilo: se il riquadro giallo "Modalità demo" è sparito, l'app sta usando Supabase ed è condivisa tra tutti i telefoni.

## Come si usa

**Organizzatore** (link "Area organizzatore" in fondo alla pagina, oppure `#organizzatore` dopo l'indirizzo)

1. Entra con la password, compila nome evento, budget, data dello scambio e un messaggio per tutti.
2. Decidi la **Modalità Host Partecipante** (attiva di default): se partecipi anche tu, lasciala attiva e non vedrai gli abbinamenti. Se non partecipi puoi disattivarla e vederli dopo l'estrazione. Si può cambiare solo prima di estrarre, e tutti vedono in home quale regola vale.
3. Copia il link d'invito o mandalo direttamente su WhatsApp.
4. Quando ci sono tutti (servono almeno 3 iscritti), premi **Avvia estrazione**. Tutti i telefoni passano alla fase 2 da soli entro pochi secondi.

**Partecipanti**

- **Fase 1**: aprono il link, premono "Partecipa", inseriscono nome, cognome, avatar, 3 cose che piacciono e un PIN di 4 cifre. Vedono il muro di chi si è iscritto (solo nomi e avatar: i gusti restano nascosti).
- **Fase 2**: vedono a chi fanno il regalo, con le sue 3 cose, e due chat separate:
  - **Scrivi a [nome]**: scrivono alla persona pescata, che li vede come «Il tuo Babbo Natale Segreto 🎅»
  - **Il tuo Babbo Natale Segreto**: ricevono i messaggi di chi li ha pescati e possono rispondere, senza sapere chi è
- Da un altro telefono si rientra toccando il proprio nome e inserendo il PIN.

## Come funziona l'estrazione

Gli iscritti vengono mescolati e messi in **un unico cerchio**: ognuno fa il regalo a chi lo segue. Così ognuno fa e riceve esattamente un regalo, nessuno pesca se stesso e, con almeno 3 persone, non esistono coppie chiuse a 2 (A regala a B e B regala ad A). L'estrazione gira sul server dentro il database (funzione `ss_admin_draw`): gli abbinamenti non passano mai dal telefono dell'organizzatore.

## Chi vede cosa

| | Iscritti (nome, avatar) | Gusti | Abbinamenti | Chat |
|---|---|---|---|---|
| Chiunque abbia il link | sì | no | no | no |
| Partecipante | sì | i propri e quelli del proprio destinatario | solo il proprio destinatario | solo le proprie due |
| Organizzatore in Modalità Host Partecipante | sì | no | no | solo il numero di messaggi |
| Organizzatore non partecipante | sì | no | sì | solo il numero di messaggi |

Come è protetto:

- Le tabelle sono chiuse (Row Level Security attivo, nessun accesso diretto dal browser). Tutto passa da funzioni del database che controllano chi sei e restituiscono solo ciò che puoi vedere.
- I messaggi non contengono l'identità del Babbo Natale: ogni conversazione è legata al destinatario e il mittente è indicato solo come "Babbo Natale" o "destinatario".
- PIN e password sono salvati cifrati (bcrypt). Dopo 5 PIN sbagliati il profilo si blocca per 10 minuti, dopo 8 password sbagliate l'area organizzatore si blocca per 15.

Due cose da sapere, per onestà:

- **Chi ha accesso al pannello di Supabase** (il proprietario del progetto) può leggere tutte le tabelle, abbinamenti e messaggi compresi. Se chi gestisce Supabase partecipa, basta non aprire il Table Editor sulle tabelle `ss_assignments` e `ss_messages`.
- **Reimpostare il PIN** di qualcuno permette tecnicamente all'organizzatore di entrare nel suo profilo. Per questo la persona viene disconnessa dagli altri dispositivi e al primo accesso vede l'avviso "il tuo PIN è stato reimpostato".

## Domande frequenti

**Qualcuno ha dimenticato il PIN.** Area organizzatore > Iscritti > pulsante **PIN** accanto al nome: imposti un PIN nuovo e lo comunichi alla persona.

**Si è aggiunto un ritardatario dopo l'estrazione.** Area organizzatore > **Annulla estrazione** (cancella abbinamenti e messaggi), la persona si iscrive, poi rifai l'estrazione. Avvisa il gruppo: gli abbinamenti cambiano.

**Qualcuno si è iscritto due volte o per scherzo.** Prima dell'estrazione puoi rimuoverlo con la ✕ nell'elenco iscritti.

**È davvero in tempo reale?** L'app controlla le novità ogni 4 secondi quando una chat è aperta e ogni 8 secondi nelle altre schermate (valore regolabile in `config.js`). Quando la scheda è in background si ferma, per non consumare batteria, e si riaggiorna appena torni.

**Arrivano notifiche sul telefono?** No: i nuovi messaggi si vedono aprendo l'app (badge "nuovo" sulle chat e un pallino nel titolo della scheda).

**Il progetto Supabase gratuito si mette in pausa?** Sì, dopo circa una settimana senza nessuna attività. Durante l'evento le visite lo tengono attivo; se lo trovi in pausa, lo riattivi con un clic dal pannello di Supabase.

**Ho cambiato la password ma voglio rieseguire lo script SQL.** Lo script si può rieseguire senza perdere dati, ma l'ultima riga reimposta la password organizzatore: aggiornala prima di premere Run. Dall'area organizzatore puoi anche cambiarla senza toccare l'SQL.

**L'app dice "Could not find the function".** In Supabase controlla in **Project Settings** > **Data API** (o **API**) che lo schema `public` sia esposto, poi esegui nell'SQL Editor: `notify pgrst, 'reload schema';`

**Nuovo evento l'anno prossimo.** Nell'SQL Editor:

```sql
truncate ss_messages, ss_assignments, ss_sessions, ss_admin_sessions, ss_participants;
update ss_config set phase = 'registration', drawn_at = null, round = 0;
```
