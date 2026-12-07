<!-- Architektur- und Umsetzungsplan, so wie er vor dem Start abgestimmt wurde. Abweichungen während der Umsetzung stehen in den Commits bzw. in docs/. -->

# Quizzer: Dinopardy als richtige Multi-User-Web-App

## Kontext

Dein Freund hat „Dinopardy!“ gebaut, ein Jeopardy-artiges Quiz als **eine HTML-Datei** (~2000 Zeilen Vanilla JS, Firebase Realtime DB). Das Original liegt nicht im Repository (siehe `docs/legacy-rules.md`). „Alt Z. …“ verweist unten auf dessen Zeilen.

Ihr spielt es abends im Discord-Voice-Channel: Ein Gamemaster moderiert, die Spieler antworten mündlich, buzzern und sammeln Punkte.

**Probleme heute:**

- Passwörter stehen im Klartext im Client-JS.
- Die Firebase-DB ist ohne Auth beschreibbar.
- Quiz-Inhalte liegen nur im Browser des Gamemasters (genau ein Quiz, nicht teilbar).
- Der Browser des Gamemasters ist „der Server“.
- Die Buzzer-Reihenfolge hängt an der Uhr des Spielers.
- MP3s gehen als Base64 durch die DB.
- Es gibt einen globalen Raum, keine Typen und keine Tests.

**Ziel:** eine richtige Web-App, in der **jeder Freund eigene Quizze baut** und an jedem Abend ein anderer sein Quiz hostet. Regeln und Look bleiben, dazu kommen ein flexibles Format, Medien (Video/Audio/YouTube …), Teams, Leaderboard/Historie, Webcams und der Import des alten Quiz.

**Deine Entscheidungen:**

| Thema       | Entscheidung                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| Plattform   | Web-App + Discord-Login (OAuth2). Eine Discord Activity soll später andocken können.                                   |
| Stack       | TS-Monorepo: React + Vite, Node mit Fastify + Socket.IO, PostgreSQL + Drizzle, geteilte Schemas und reine Spiel-Engine |
| Hosting     | VPS + Docker Compose (App, Postgres, Caddy, coturn)                                                                    |
| Zugang      | Nur Mitglieder eures Discord-Servers                                                                                   |
| Quiz-Rechte | Autor + Co-Autoren dürfen bearbeiten und hosten, sonst sieht niemand den Inhalt vor dem Spiel                          |
| Spieler     | bis 10 (Standard 6), Zuschauer, **Team-Modus**                                                                         |
| Umfang v1   | Kern + flexibles Format + Medien + Leaderboard/Historie + Webcams + Import                                             |
| Name        | Anzeige **„Dinopardy!“** (konfigurierbar), Code „Quizzer“                                                              |

---

## 1. Architektur auf einen Blick

```
React-SPA ──REST /api────────────▶ Fastify: Auth, Quizze, Medien, Spiele, Stats
    │                                │
    ├──Socket.IO──────────────────▶ GameRoom je Spiel (in-memory, autoritativ) ─ Engine (rein)
    │                                │                 QuizRoom je Quiz (Live-Editor, Präsenz)
    │                         PostgreSQL (Drizzle)   Medien-Volume /data/media
    └──WebRTC-Mesh (Webcams) ◀─▶ coturn (STUN/TURN)
```

1. **Der Server ist die einzige Wahrheit.** Clients schicken Kommandos und rendern Projektionen.
2. **Geheimhaltung:** Spieler bekommen nie ungeöffnete Fragen, Antworten vor dem Aufdecken, Dateinamen, Metadaten oder Medien-IDs künftiger Fragen.
3. **Die Engine ist eine reine Funktion** `reduce(state, input, ctx)`. `now` und ein geseedeter Zufall werden injiziert, das macht sie deterministisch und voll testbar.
4. **Bereit für eine Activity:**
   - nur relative URLs
   - der Session-Token geht auch als Bearer bzw. `handshake.auth`
   - Medien über signierte URLs
   - Webcams abschaltbar, denn Activities können kein WebRTC (verifiziert)

## 2. Tech-Stack

| Bereich  | Wahl                                                                                                                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo | pnpm workspaces, TS strict, ESM. Interne Packages exportieren TS-Quellcode. Kein Turborepo.                                                                                       |
| Frontend | React 19 + Vite, React Router (Library-Modus), TanStack Query, Zustand                                                                                                            |
| Styling  | CSS-Variablen + CSS Modules, eigenes Design „Bernstein“ (`docs/design.md`). Fonts per `@fontsource-variable` (Bricolage Grotesque, Inter), kein Google-CDN (DSGVO).               |
| Backend  | Node 24 LTS (lokal ≥ 22), Fastify 5, Socket.IO 4 direkt an `app.server` (ohne Community-Plugin), zod + `fastify-type-provider-zod`, pino. Bundle per esbuild, im Dev `tsx watch`. |
| DB       | PostgreSQL 17, Drizzle **0.45.x gepinnt** (v1 ist noch RC), Treiber `postgres`                                                                                                    |
| Medien   | `sharp`, `ffprobe`/`ffmpeg`, In-Process-FIFO-Worker mit `media.status`. Kein pg-boss.                                                                                             |
| Qualität | ESLint (typescript-eslint, inkl. `no-floating-promises`) + Prettier, Vitest, Playwright, GitHub Actions mit Postgres-Service                                                      |

## 3. Repo-Struktur

```
packages/shared/src/   quiz/{schema,migrate,validate,templates}.ts  ops/{ops,applyOp}.ts
                       protocol/{events,commands,errors,dto}.ts  import/dinopardy.ts  media/youtube.ts
packages/engine/src/   state, reduce, contestants, turns, scoring, finale, timers, undo, project, rng (+ *.test.ts)
apps/server/src/       main, app, env (zod) · db/{schema,client,migrations} · auth/{discord,sessions,plugin,dev}
                       routes/{quizzes,media,games,stats,me,health} · media/{storage,processor,queue,signing,serve,gc}
                       realtime/{io,gameRoom,quizRoom,registry,rtc,turn} · games/{service,results}
apps/web/src/          api/ realtime/{socket,clock,store} media/{SyncedPlayer,youtube,unlock} rtc/mesh
                       pages/{Login,Home,Editor/*,Import,Lobby,Game/*,Present,Leaderboard,History/*}
                       components/{Board,Tile,PlayerCard,TeamCard,QuestionDialog,TimerBar,Finale} styles/ i18n/de.ts
apps/web/e2e/          Playwright (Host + Spieler als getrennte Browser-Kontexte)
tools/legacy-export/   export-snippet.js
docker/                Dockerfile, Caddyfile, turnserver.conf · docker-compose{,.dev}.yml · .env.example
docs/                  legacy-rules.md, architecture.md, runbook.md · .github/workflows/ci.yml
```

Das Original-HTML kommt **nicht** ins Repo (Passwörter, Firebase-Config). Die Regeln werden in `docs/legacy-rules.md` festgehalten.

## 4. Datenmodell

### 4.1 QuizDoc (zod, JSONB)

Das Quiz wird immer als Ganzes geladen und ist klein.

```ts
Range    = { startMs?: int≥0, endMs?: int>0 }
Image    = { mediaId, reveal: 'none'|'blur'|'pixelate' = 'none', steps: 2..6 = 4 }
Clip     = { kind:'audio', mediaId, ...Range }
         | { kind:'video', mediaId, ...Range, hideVideo=false }          // hideVideo = nur Ton
         | { kind:'youtube', videoId /^[\w-]{11}$/, ...Range, hideVideo=false }
Side     = { text ≤1000 = '', image?: Image, clip?: Clip }               // Frage- und Antwortseite symmetrisch
Question = { id, prompt: Side, answer: Side, hostNotes? ≤2000 }
Round    = { id, name ≤40, rowPoints: int[1..8], categories: {id, name ≤40, questions: Question[]}[1..8] }
           // refine: jede Kategorie hat rowPoints.length Fragen
Settings = { maxPlayers 2..10 = 6, answerTimerSec 0..300 = 30 (0 = aus),
             buzzer: { enabled = true, windowSec 3..120 = 30 },
             scoring: { correct 1, wrong −0.5, buzzCorrect 0.5, buzzWrong −0.25 },
             turnRule: 'roundRobin' | 'correctPicks' = 'roundRobin' }
QuizDoc  = { schemaVersion: 1, settings, rounds: Round[1..5] }
```

- Die Vorlage ist das Dinopardy-Format: 2 Runden à 6×4, `[200..500]` und `[400..1000]`.
- `validateForPlay(doc, media)` liefert Fehler (Medium nicht fertig, ungültiger Clip) und Warnungen (leere Frage oder Antwort).
- `migrate()` hebt alte `schemaVersion`s beim Lesen an.

### 4.2 Gemeinsames Bearbeiten (Co-Autoren)

Der Editor schickt **Operationen** statt des ganzen Dokuments:

- `setQuestion{id, patch}`, `renameCategory`, `add/move/removeCategory|Round`, `setRowPoints`, `setSettings`, `setMeta`
- Sie sind in `packages/shared/ops` als Union-Typ mit reinem `applyOp()` definiert, das Client und Server gemeinsam nutzen.

Ablauf:

1. Der Client wendet die Operation optimistisch an.
2. Er schickt sie per `quiz:ops` (Socket-Room `quiz:<id>`), mit ~400 ms Debounce für Textfelder.
3. Der Server prüft die Rechte, wendet sie transaktional an (`SELECT … FOR UPDATE`), erhöht `version` und verteilt `{version, ops, by}`.

Pro Feld gilt „letzter Schreiber gewinnt“. Bei einer Lücke in der Version oder nach einem Reconnect wird das Dokument neu geladen. Es gibt eine Präsenzanzeige („Alex bearbeitet Musik“). Ein CRDT ist bei 2–3 Autoren unnötig.

### 4.3 Tabellen (Drizzle)

| Tabelle              | Kernspalten                                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`              | id uuid, discord_id unique, username, display_name (Server-Nick, sonst global_name), avatar, is_admin, last_login_at                                                                                                                 |
| `sessions`           | token_hash bytea PK (SHA-256), user_id, expires_at, last_seen_at, user_agent                                                                                                                                                         |
| `quizzes`            | id, owner_id, title, description, doc jsonb, schema_version, version, playable, updated_at, deleted_at                                                                                                                               |
| `quiz_collaborators` | (quiz_id, user_id) PK, added_by. Löschen und Verwalten nur durch den Besitzer.                                                                                                                                                       |
| `media`              | id, owner_id, kind image\|audio\|video, status processing\|ready\|failed, mime, size_bytes, sha256 (UNIQUE mit owner_id → Dedupe), duration_ms, width, height, variants jsonb, error                                                 |
| `games`              | id, quiz_id (SET NULL), host_id, quiz_title, join_code (UNIQUE WHERE status IN lobby/running), status lobby\|running\|finished\|aborted, recorded, quiz_snapshot jsonb (beim Start eingefroren), state jsonb, state_rev, Zeitstempel |
| `game_players`       | (game_id, user_id) PK, seat, name, color, team_name, final_score, rank, is_winner, participated                                                                                                                                      |

- Kein eigener Event-Log: Die Historie pro Frage steckt in `state.tiles[].attempts` des finalen Snapshots.
- Medien-GC läuft täglich und löscht nur Medien ohne Referenz aus Quiz-Dokumenten **oder** Spiel-Snapshots, damit die Historie vollständig bleibt.
- Löschen eines referenzierten Mediums liefert 409.

## 5. Spiel-Engine (`packages/engine`)

```ts
reduce(state, input, ctx: { now, actor: {userId, role: 'host'|'player'|'system'}, quiz, media })
  → { ok: true, state, fx[] } | { ok: false, code }
```

Intern: `structuredClone` + Mutation, keine I/O. Die Rechte prüft die Engine.

### Contestants

Alle Regeln laufen auf Contestants:

- Im Einzelmodus ist jeder Spieler ein Contestant.
- Im Team-Modus ist jedes Team ein Contestant.

Ein Buzz zählt für den Contestant des Spielers. Ein Team ist anwesend, sobald ein Mitglied anwesend ist. Damit gibt es **eine** Regelbasis für beide Modi.

### Zustand

- `status`, `mode` (solo|teams), `rngSeed`, `seq`, `roundIndex`, `answered[]` (pro Runde)
- `players{name, avatar, color, connected, disconnectedAt, cam, contestantId}`
- `contestants{name, color, memberIds}`, `seatOrder` (Beitrittsreihenfolge, Host kann in der Lobby umsortieren)
- `turn`, `displaced`, `participants`
- `tiles{questionId: {attempts[{contestantId, playerId, kind, correct, delta, at}]}}` (Schlüssel vorhanden = Feld verbraucht)
- `adjustments[]`
- `question{questionId, points, phase answer|buzz|taken, by, buzzedBy, attempted[], wrongs, answerTimer{endsAt, expired}, buzzWindow{id, endsAt}, revealed, revealStep, playback{prompt?, answer?}}`
- `finale`

**Punktestand = Summe der Deltas + Korrekturen.** Er wird berechnet, nicht gespeichert, und bleibt dadurch auch bei Undo konsistent. Punkte werden mit `round-half-away(points × factor)` gerundet.

### Inputs

| Rolle   | Inputs                                                                                                                                                                                                                                                                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host    | `startGame`, `openTile`, `startAnswerTimer`, `judge{correct}`, `skipBuzzer`, `reveal`, `revealStep`, `closeQuestion`, `switchRound`, `setTurn`, `adjustScore`, `kick`, `showFinale`/`hideFinale`, `endGame{record}`, `media{slot, play\|pause\|seek\|restart}`. In der Lobby zusätzlich: `setMode`, `setTeams`, `shuffleTeams`, `renameTeam`, `reorderSeats`. |
| Spieler | `buzz{windowId}`, `pickTeam` (falls freigegeben), `setCam`                                                                                                                                                                                                                                                                                                    |
| System  | `connected`, `disconnected`, `timer{kind, id}`                                                                                                                                                                                                                                                                                                                |

### Übernommene Regeln

| Regel                                                                                                                                     | Alt Z.       |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Zufälliger Startspieler bei `answered == 0` (Start, Rundenwechsel), danach strikt reihum ab dem Zuginhaber (`pickAfter` über `seatOrder`) | 617–658      |
| Displaced: Fehlt der Zuginhaber, wandert der Zug weiter. Kommt er zurück, bevor ein neues Feld geöffnet wird, ist er wieder dran.         | 626–653      |
| Feld öffnen: Phase `answer`, `by = turn`                                                                                                  | 820–847      |
| Richtig: ×`correct` bzw. ×`buzzCorrect` nach einem Buzz, dann Abschluss                                                                   | 883–888      |
| Falsch: ×`wrong` bzw. ×`buzzWrong`. Ist niemand mehr übrig oder der Buzzer aus, ist die Frage beendet, sonst startet das Buzz-Fenster.    | 889–904      |
| Buzz: Der erste gültige gewinnt. **Neu:** Es zählt die Ankunftsreihenfolge am Server.                                                     | 905–927      |
| Fenster abgelaufen oder „Buzzer überspringen“ beendet die Frage                                                                           | 755–766, 964 |
| Antwort-Timer: Bei Ablauf wird nur `expired` gesetzt, der Host bestätigt mit ✗                                                            | 807–819      |
| Schließen ohne Fehlantwort: Feld bleibt offen, Zug unverändert                                                                            | 871–882      |
| Abschluss: Feld verbraucht, Anwesende werden Teilnehmer, nächster Zug. Alle Felder gespielt → Siegerehrung automatisch.                   | 849–869      |
| Aufdecken für alle, Rundenwechsel ohne offene Frage (Punkte bleiben, Startspieler wird neu ausgelost)                                     | 956, 1932    |
| Sieger: alle mit Bestwert, wenn ≥ 2 gezählt und Bestwert > 0                                                                              | 1301–1314    |

### Anwesenheit & `reconcile()`

`reconcile()` läuft nach Join, Ablauf der Grace-Zeit, Close und Undo, **nie bei offener Frage**.

- Ein Disconnect zeigt das Badge „verbindet …“. Erst nach 15 s Grace gilt der Spieler als abwesend.
- Nach einem Server-Neustart bekommen alle eine frische Grace-Zeit.
- Danach: Niemand da → Zug leeren. Displaced zurück → Zug zurückgeben. Zuginhaber fehlt → displaced merken und weitergeben.
- Abweichungen vom Original:
  - `seatOrder` = Beitrittsreihenfolge. Im Original war die Reihenfolge durch die Firebase-Sortierung faktisch alphabetisch.
  - Kein Neu-Auslosen bei offener Frage (Bug in Alt Z. 629–650).

### Timer

`nextDeadline(state)` liefert die früheste Frist: Antwort-Timer, Buzz-Fenster, Clip-Ende oder Grace-Ablauf. Der Raum stellt danach genau einen `setTimeout`. Timer-Inputs tragen eine ID, veraltete werden verworfen. `normalizeTimers()` teilen sich Undo und das Wiederherstellen nach einem Neustart.

### Undo

- Der Raum hält die letzten 30 Einträge `{state, label}`, z. B. „Rückgängig: Anna falsch (−200)“.
- `applyUndo()` stellt nur den Spielzustand wieder her, die Anwesenheit bleibt aktuell.
- Medien werden pausiert, der Antwort-Timer gelöscht. In der Buzz-Phase gibt es ein frisches Fenster, danach läuft `reconcile()`.
- Nach einem Neustart ist der Undo-Stack weg. Dann helfen `setTurn` und `adjustScore`.

### Team-Modus

- Wird in der Lobby gewählt: 2–5 Teams, per Drag & Drop oder „Teams auslosen“.
- Der Zug wechselt reihum zwischen den Teams.
- Jedes Mitglied eines Teams, das noch nicht dran war, kann buzzern („Alex buzzert für Team Rot“).
- Siegerlogik wie oben, auf Teams angewandt.

### Co-Hosts

Autoren des Quiz, die beitreten, bekommen die Host-Rolle. Der Server serialisiert ihre Kommandos. Als Spieler können sie nicht beitreten.

### Zufall

mulberry32, der Seed steht im Zustand. Tests sind damit reproduzierbar.

## 6. Echtzeit-Protokoll (Socket.IO)

**Acks:** `{ok:true, data} | {ok:false, code, message?}`. Codes: `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_PAYLOAD`, `INVALID_PHASE`, `STALE_REV`, `GAME_FULL`, `RATE_LIMITED`.

```
C→S game:join {code, as?: 'player'|'spectator'} → {gameId, role, rev, view, quiz? (nur Host: Snapshot + URLs), iceServers}
    game:cmd  {gameId, expectedRev?, cmd} → {rev}     game:leave   media:ready {slot, ready}
    clock:ping {t0} → {t0, ts}   rtc:signal {to, kind, cid, data?}   quiz:join/quiz:ops/quiz:presence
S→C game:state {rev, view}   game:fx {buzzWon|judged|timeUp|finale…}   game:ended   game:kicked
    rtc:signal   quiz:ops {version, ops, by}   quiz:presence
```

- Nach **jeder** Änderung geht die komplette rollenspezifische Projektion raus (≤ ~10 KB). Es gibt keine Patches, alte `rev`s werden ignoriert.
- Räume: `g:<id>:host`, `g:<id>:pub`.
- Kein Connection-State-Recovery: Nach einem Reconnect joint der Client neu und bekommt die volle Projektion.
- **Schutz vor veralteten Befehlen:**
  - Senden nur, wenn verbunden; `emitWithAck` mit 5 s Timeout.
  - Host-Kommandos tragen `expectedRev`, Buzzes eine `windowId`.
  - Offline gibt es ein Banner und gesperrte Buttons.
- **Handshake:** Cookie `__Host-sid` oder `auth.token`, Origin-Check, `maxHttpBufferSize` 64 KB, Rate-Limits pro Socket.
- **Persistenz:**
  - Der Snapshot wird gedrosselt geschrieben (≤ 1/s), nach jedem Frage-Abschluss sofort, bei `SIGTERM` für alle Räume.
  - Aktive Räume werden beim ersten Join lazy aus `games.state` geladen.
- **Projektion für Spieler und Zuschauer:**
  - Board der aktuellen Runde (Namen, Werte, verbraucht), Spieler/Teams, Punkte, Zug.
  - Offene Frage: Text, Bild in der aktuellen Reveal-Stufe, Clip-URL, Timer, Playback.
  - Antwortseite erst nach `reveal`.
- **Projektion für den Host:** zusätzlich Antwort, `hostNotes`, Undo-Label, Medien-Bereitschaft („4/5 bereit“), alle Runden.
- **Nie an Spieler:**
  - Original-Dateinamen (das Original schickte `aud.name`, Alt Z. 839)
  - Medien- oder YouTube-IDs bzw. -Titel ungeöffneter Inhalte
  - Kategorien anderer Runden

## 7. Medien

### Upload-Pipeline

1. Upload als Stream in eine Temp-Datei, dabei SHA-256 berechnen (Dedupe).
2. Prüfung mit `file-type` gegen eine Allowlist.
3. Limits: Bild 15 MB, Audio 30 MB, Video 300 MB bzw. 15 min, Kontingent 3 GB pro Nutzer.
4. Verarbeitung je Typ:
   - **Bilder:** sharp mit Auto-Rotate, WebP mit ≤ 1920 px, Thumbnail 320 px, Pixel-Limit. Metadaten werden entfernt.
   - **Audio/Video:** ffprobe. Ist das Format schon H.264/AAC bzw. web-tauglich, nur Remux (`-c copy -movflags +faststart`), sonst Transcode auf 720p H.264 CRF 23 + AAC. Immer mit `-map_metadata -1` (keine ID3-Tags, keine Cover), Timeout und Argument-Array (keine Shell).
5. Der Worker arbeitet seriell und nimmt beim Start Einträge mit Status `processing` wieder auf. Der Editor pollt den Status.

### YouTube

`POST /api/media/youtube/inspect` prüft per oEmbed und liefert den Titel nur an den Editor. Der Player meldet zusätzlich zur Laufzeit die Fehler 101/150 (Einbettung verboten) und 153 (Referer fehlt), deshalb gilt `Referrer-Policy: strict-origin-when-cross-origin`.

### Auslieferung

`/m/{id}/{variant}?e={exp}&s={HMAC-SHA256 base64url}`:

- Prüfung mit `timingSafeEqual`.
- **Range/206** ist Pflicht für Safari und Video-Seek.
- ETag, `Cache-Control: private`, `nosniff`.
- Varianten: `main`, `thumb`, `poster`, `reveal-{n}`. Blur- und Pixel-Stufen rendert der Server, ein reines CSS-Blur wäre per DevTools umgehbar.
- Der Raum cached signierte URLs pro Spiel (≥ 6 h gültig), damit `src` stabil bleibt und nichts neu lädt.

### Synchrone Wiedergabe (Audio, Video und YouTube gemeinsam)

- **Uhr-Abgleich:** 5 Pings beim Connect, dann alle 60 s. Verwendet wird die Probe mit der kleinsten RTT: `offset = ts − (t0 + rtt/2)`.
- **Server-Zustand** pro Slot: `{status, posMs, anchorAt}`.
  - Play setzt `anchorAt = now + 300 ms` (gemeinsamer Startpunkt).
  - Pause setzt `posMs += now − anchorAt`.
  - Das Clip-Ende ist eine Server-Frist.
- **Clients** (auch der Host):
  - Zielposition = `posMs + (serverNow − anchorAt)`.
  - Drift-Toleranz: Audio 300 ms, Video 500 ms, YouTube 1 s, sonst wird nachgespult.
  - Am Clip-Ende stoppt jeder Client lokal, nach Buffering wird neu synchronisiert.
- **Audio-Unlock:** Beim Klick auf „Beitreten“ wird auf persistenten `<audio>`/`<video>`-Elementen ein Stille-Clip abgespielt (wie Alt Z. 665). Schlägt das fehl, erscheint „Ton einschalten“. Lautstärke pro Client in localStorage.
- **YouTube-Adapter:**
  - youtube-nocookie, `controls=0`
  - Overlay über der Titelzeile, `hideVideo` = blickdichtes Cover
  - Hinweis im Editor: Werbung kann die Synchronisation stören, für Musikrunden besser Upload.
- **Bereitschaft:** Der Host sieht, wer vorgeladen hat, bevor er auf Play drückt.

### Quiz-Werkzeuge

- Clip-Start/Ende mit „aktuelle Position übernehmen“
- „Nur Ton“ bei Video/YouTube
- Antwort-Medien beim Aufdecken
- Blur/Pixel-Reveal in Stufen
- Bild-Zoom (Alt Z. 1013)
- Eigene oder CC0-Soundeffekte (Buzzer, richtig, falsch, Zeit um), stummschaltbar
- Präsentationsansicht für Discord-Screenshare

## 8. Webcams (WebRTC)

- Muster aus Alt Z. 1585–1656: Der Zuschauer schickt `request`, der Besitzer der Kamera erzeugt pro Zuschauer ein **sendonly-Offer**. So gibt es keine Glare-Konflikte. Weitere Nachrichten: `answer`, `ice`, `bye`. Nach 8 s ohne Video folgt ein Retry mit neuer `cid`.
- Die Signalisierung läuft über Socket.IO, nur zwischen verbundenen Mitgliedern desselben Spiels, mit maximal 16 KB und 30 Nachrichten/s.
- Video mit 320×240 bei 15 fps, 250 kbps, ab mehr als 5 Zuschauern 150 kbps. Das eigene Bild wird gespiegelt, auch der Host darf seine Kamera zeigen.
- ICE kommt im Join-Ack: STUN + TURN über coturn (`use-auth-secret`).
  - `username = "<exp>:<userId>"`, `credential = base64(HMAC-SHA1(secret, username))`
  - 12 h gültig

## 9. Auth & Berechtigungen

**Login-Ablauf:**

1. OAuth2-Code-Flow mit `state`-Cookie und exakter Redirect-URI. Scopes: `identify` und `guilds.members.read`.
2. Beim Login muss `GET /users/@me/guilds/{DISCORD_GUILD_ID}/member` 200 liefern, sonst gibt es die Seite „Kein Zugang“.
3. Discord-Tokens werden nicht gespeichert, `returnTo` nur relativ.

**Sessions:**

- 32 zufällige Bytes, in der DB als SHA-256 gespeichert.
- Cookie `__Host-sid` mit HttpOnly, Secure, SameSite=Lax, 30 Tage gleitend.
- Logout und Admin-Revoke wirken serverseitig.
- `ADMIN_DISCORD_IDS` legt Admins fest.

**Dev-Login:** Ein `DEV_LOGIN` gibt es nur in Dev/Test, auch für E2E. In Produktion verweigert die App den Start, wenn er gesetzt ist, und die CI prüft, dass die Route 404 liefert.

**Wer darf was:**

| Bereich    | Regel                                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Quiz       | Inhalt nur für Autoren. Andere sehen Titel, Autoren und „spielbereit“. Nach einem beendeten Spiel ist der Inhalt für alle sichtbar (Historie). |
| Co-Autoren | Nur der Besitzer fügt sie hinzu oder entfernt sie.                                                                                             |
| Spiel      | Jeder Autor kann eine Lobby öffnen, sofern `validateForPlay` ohne Fehler durchläuft. Beitritt per `/play/<code>`, Autoren nur als Co-Host.     |
| Medien     | Nur über signierte URLs. Die Editor-API signiert nur für Autoren eines Quiz, das das Medium referenziert.                                      |

## 10. Leaderboard & Historie

- **Spielende:** `endGame{record}` setzt das Spiel auf `finished` und schreibt `game_players` (Endstand, Rang, Sieger, Team).
  - Nach einer Siegerehrung ist `record` standardmäßig an, Testspiele kann der Host von der Wertung ausnehmen.
  - Spiele ohne gespielte Frage werden zu `aborted`.
  - Verlassene Lobbys werden nach 24 h automatisch beendet.
- **Leaderboard** per SQL-Aggregat über `game_players` (participated) ⨝ `games` (finished, recorded):
  - Spiele, Siege, Punkte, Bestwert.
  - Sortierung: Siege, dann Spiele, dann Name.
  - Team-Spiele zählen für jedes Mitglied.
  - Filter: gesamt, dieses Jahr, 90 Tage, Einzel oder Team.
  - Quizmaster-Statistik: gehostete Abende.
  - „Leaderboard leeren“ entfällt.
- **Historie:**
  - `/history` listet die Abende (Datum, Quiz, Host, Sieger).
  - `/history/:id` zeigt Endstand und alle Fragen mit Antworten, Medien und wer richtig oder falsch lag (aus `tiles[].attempts`).

## 11. Import des alten Quiz

**Snippet:** `tools/legacy-export/export-snippet.js`, in der App mit Kopier-Button.

- Dein Freund fügt es im alten Dinopardy (gleiche Origin) in die DevTools-Konsole ein.
- Es liest:
  - `localStorage["quiz-board-data"]`
  - `localStorage["quiz-board-images"]`
  - IndexedDB `quiz-board` v1, Store `audio` (Cursor, Blob → Base64)
- Ergebnis ist der Download `dinopardy-export.json`.

**Mapping** (rein, in `shared/import/dinopardy.ts`, mit Fixtures getestet):

1. Quellen: `data.boards[]`, sonst das Altformat `{cats, q}` (nur Board 1). Bilder aus `images.boards[]`, sonst die flache Map `{key: dataURL}` (Alt Z. 476–489).
2. Pro Board b, Spalte c und Zeile r mit `key = "${c}-${[200,300,400,500][r]}"` wird übernommen:
   - Frage = `q[key]`, Antwort = `a[key]`
   - Bild = `img[key]`
   - Clip = `audio["${b}:${key}"]` (Alt Z. 1845)
3. `rowPoints` = Basis × `[1,2][b]`. Leere Kategorienamen werden zu „Kategorie N“. Board 2 entfällt, wenn es leer ist und noch die Standardnamen trägt.

**Ablauf im Browser:**

1. Datei parsen und eine Vorschau mit Anzahl und Warnungen zeigen.
2. Medien über die normale Upload-API hochladen (dedupliziert, mit Fortschrittsbalken).
3. Das Quiz anlegen und den Editor öffnen.

Ein großer JSON-Request entfällt so.

## 12. UI & Design

**Seiten:**

| Route                 | Inhalt                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                   | Login (Discord-Button + Leaderboard wie bisher) bzw. Dashboard: Meine Quizze, Quizze der anderen (Titel/Status), Lobby öffnen, Code beitreten, letzte Abende |
| `/quizzes/:id/edit`   | Editor                                                                                                                                                       |
| `/play/:code`         | Lobby → Board → Fragedialog → Siegerehrung                                                                                                                   |
| `/play/:code/present` | Präsentationsansicht für Discord-Screenshare                                                                                                                 |
| `/leaderboard`        | Leaderboard                                                                                                                                                  |
| `/history`            | Liste der Abende                                                                                                                                             |
| `/history/:id`        | Spiel-Detail                                                                                                                                                 |
| `/import`             | Import                                                                                                                                                       |

- **Editor:**
  - Format-Einstellungen
  - Tabs für Runden und Kategorien, Fragezeilen wie im Original
  - Medien-Slots für Frage und Antwort
  - Live-Speichern, Präsenz, Co-Autoren-Verwaltung
  - Validierungs-Panel, „Als Spieler ansehen“
- **Lobby:** Spieler mit Avatar, Wahl zwischen Einzel und Team, Team-Zuordnung, Join-Link kopieren.
- **Im Spiel:** Host-Leiste (Timer, Aufdecken, Undo mit Label, Punkte korrigieren, Rundenwechsel, Medien-Steuerung). Team-Karten enthalten die Mitglieder (Avatar bzw. Webcam) und den Teamstand.
- **Design:**
  - Eigenes Design „Bernstein“ statt des Original-Looks (`docs/design.md`): Nachtgrün und leuchtender Bernstein, T-Rex als Logo, Glas-Felder mit Fossil-Abdruck, Spieler-Podeste, Arcade-Buzzer.
  - Aus Alt Z. 28–322 übernommen: Board-Grid, 4:3-Spielerkarten, Timer-Balken, Reveal-Animation, Konfetti, „armed“-Doppelklick-Bestätigungen.
  - Auf großen Bildschirmen passt alles ohne Scrollen, die Spielerreihe bricht bei bis zu 10 Spielern um.
  - Durchgehend dunkel (Bühne), `prefers-reduced-motion` wird respektiert.
  - Texte zentral in `i18n/de.ts`.

## 13. Meilensteine

Jeder Meilenstein endet lauffähig. Die Commits gehen auf `claude/upbeat-shannon-uagz3r`, einen PR gibt es nur auf Wunsch.

| #   | Inhalt                                                                                                                                      | Fertig, wenn …                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| M0  | Fundament: Workspace, TS, ESLint/Prettier, Vitest, CI, `docker-compose.dev.yml` (Postgres), Fastify `/health`, Vite-Shell im Dinopardy-Look | `pnpm dev` läuft, CI ist grün                                         |
| M1  | Auth + Deploy-Skelett: Discord-OAuth + Guild-Gate, Sessions, Dev-Login, Dockerfile, Compose + Caddy, Migrationen, Backup-Skript             | Login funktioniert lokal (Dev-Login) bzw. auf deiner Domain (Discord) |
| M2  | Engine: alle Regeln (Einzel + Team), Anwesenheit, Timer, Undo, Finale, Projektionen                                                         | Szenario-, Property- und Geheimhaltungstests grün                     |
| M3  | Quiz-Modell + Text-Editor: Schema, Ops, Live-Speichern, Co-Autoren, Präsenz, flexibles Format, Validierung, Vorlage                         | Zwei Autoren editieren gleichzeitig dasselbe Quiz                     |
| M4  | **Live-Spiel-MVP**: Lobby/Join-Link, GameRoom, Protokoll, Persistenz/Restore, Buzzer, Co-Hosts, Zuschauer, Spiel-UI, Siegerehrung           | **Erster echter Abend mit Text-Quiz.** E2E Host + 2 Spieler grün.     |
| M5  | Team-Modus-UI: Lobby-Zuordnung, Auslosen, Team-Karten                                                                                       | Teamspiel 2×2 läuft durch                                             |
| M6  | Medien-Pipeline + Editor-Medien: Upload, Verarbeitung, signierte URLs, Range, Bild/Audio/Video-Slots, Clip-Editor                           | Alle Upload-Typen im Editor nutzbar                                   |
| M7  | Synchrone Wiedergabe + Antwort-Medien, Zoom, Soundeffekte                                                                                   | **Funktionsgleich mit dem alten Dinopardy**                           |
| M8  | Import (Snippet + Mapping + Upload-Flow)                                                                                                    | Altes Quiz ist spielbar                                               |
| M9  | Leaderboard & Historie                                                                                                                      | Statistiken und Historie nach Spielende sichtbar                      |
| M10 | Medien-Extras: YouTube, Blur/Pixel-Reveal, Präsentationsansicht                                                                             | Alle Extras spielbar                                                  |
| M11 | Webcams + coturn                                                                                                                            | Kameras zwischen 3 Browsern, auch über TURN (Relay erzwungen)         |
| M12 | Hardening: CSP/Header, Rate-Limits, Kontingente, Medien-GC, Lasttest mit 12 Clients beim Buzzen, Restore-Probe, Mobile/A11y, Runbook        | Checkliste §16 abgehakt                                               |

**Kürzbar in dieser Reihenfolge, falls nötig:** Webcams, YouTube, Reveal-Effekte, Präsentationsansicht.

## 14. Tests & CI

- **Engine:**
  - Szenario-DSL, z. B. `given(a,b,c).seed(1).open(q).wrong().buzz('b').right().expectScores(…)`, je Regel aus §5, für Einzel und Team.
  - fast-check-Invarianten: Zuginhaber anwesend oder null, Feld höchstens einmal verbraucht, Punkte = Σ Deltas.
  - **Geheimhaltungstest:** Jeder Fixture-Text trägt ein Token, und zufällige Kommando-Folgen dürfen nie ein ungeöffnetes Token in die Spieler-Projektion bringen.
- **Shared:** Schema, `applyOp` (Konflikte, Zeilen hinzufügen oder entfernen), Import-Mapping mit Fixtures beider Altformate.
- **Server** (Vitest gegen echtes Postgres, `app.inject`, Discord per undici `MockAgent`):
  - Auth und Guild-Ablehnung
  - Quiz-Authz für Fremde, Co-Autoren und Besitzer
  - Upload-Validierung, Signaturen, Range
  - Socket-Tests mit mehreren Clients: Buzz-Rennen, Reconnect, Kick, Restore nach Neustart, Ops-Broadcast
  - ffmpeg-Mini-Fixtures
- **Web:** Komponententests für Board, Fragedialog-Zustände und Editor-Ops.
- **E2E (Playwright, 3 Kontexte, Dev-Login):**
  - Quiz anlegen → Lobby → falsch → Buzz → Undo → Aufdecken → Siegerehrung → Leaderboard
  - Teamspiel, Import
  - Medien-Sync-Check (`currentTime` liegt in der Toleranz)
  - Webcams mit `--use-fake-device-for-media-stream`
- **CI:**
  1. Lint, Typecheck, Unit- und Integrationstests (Postgres-Service)
  2. Build, E2E mit Chromium, Docker-Build
  3. Auf `main` geht das Image nach GHCR, das Deploy ist ein manueller Job.

## 15. Deployment & Betrieb

**Compose-Services:**

| Service    | Konfiguration                                                                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`      | `node:24-slim` + ffmpeg, Non-root, Healthcheck. Liefert API, WS, SPA und Medien aus, Volume `/data/media`.                                                              |
| `postgres` | gepinnte Major-Version, nur intern erreichbar                                                                                                                           |
| `caddy`    | 80, 443/tcp+udp, `reverse_proxy app:3000` (WS automatisch), Security-Header                                                                                             |
| `coturn`   | `network_mode: host`, 3478/tcp+udp, Relay 49160–49200/udp, `use-auth-secret`, `no-cli`, `no-tcp-relay`, Quoten, `denied-peer-ip` für private, Loopback- und CGNAT-Netze |

- **Firewall:** Hetzner Cloud Firewall, denn Docker umgeht ufw. Offen sind 22 (nur Key), 80, 443 und die TURN-Ports.
- **Konfiguration:** `.env` aus `.env.example`, wird per zod validiert:
  - `PUBLIC_URL`, `APP_NAME=Dinopardy!`, `DATABASE_URL`
  - `DISCORD_CLIENT_ID/SECRET`, `DISCORD_GUILD_ID`, `ADMIN_DISCORD_IDS`
  - `SESSION_SECRET`, `MEDIA_SIGNING_SECRET`, `TURN_SECRET`, `TURN_HOST`
- **Betrieb:**
  - Migrationen laufen vor dem Listen.
  - Bei `SIGTERM` werden alle Räume persistiert.
  - Backups: nächtlich `pg_dump -Fc` + restic (Dump und Medien) auf eine Storage Box, Aufbewahrung 7 täglich, 4 wöchentlich, 6 monatlich, mit Restore-Probe.
  - Deploy: `docker compose pull && docker compose up -d`.
- **Optional:** Ein Discord-Webhook postet den Lobby-Link in euren Channel.

## 16. Sicherheits-Checkliste

**Konfiguration und Requests:**

- Secrets nur in der Env.
- Origin-Check für jedes mutierende Request und den WS-Handshake.
- zod für jeden Body und jede Socket-Nachricht.
- Rollen nur aus dem Serverzustand.

**Inhalte und Uploads:**

- Upload-Härtung siehe §7.
- Geheimhaltungstests.
- Kein `dangerouslySetInnerHTML`, Quiztexte mit `white-space: pre-wrap`.

**Header und Limits:**

- CSP:
  - `default-src 'self'`
  - `img-src` zusätzlich `cdn.discordapp.com` und `i.ytimg.com`
  - YouTube nur für `frame-src` und das IFrame-API-Script
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(self)`
- Rate-Limits für Login, Uploads, Socket-Kommandos und RTC.

**Infrastruktur:**

- Postgres nicht exponiert.
- Renovate + `pnpm audit`.

**Nach der Migration:** Dein Freund sperrt oder löscht das alte Firebase-Projekt (offene DB, Klartext-Passwörter).

## 17. Was ich von dir brauche (spätestens ab M1)

- **Discord-Application** im Developer Portal: Client-ID und Secret, Redirect-URIs (`http://localhost:5173/api/auth/discord/callback` + Prod), die Server-ID eurer Guild und deine Discord-ID als Admin.
- **Domain/Subdomain + VPS** (z. B. Hetzner CX22, Ubuntu 24.04). Den Deploy machst du, denn ich liefere Compose, Caddy, coturn und das Runbook, habe aus dieser Session aber keinen Zugriff auf deinen Server.
- **Laufende Kosten:** nur der VPS (wenige € im Monat), optional eine Storage Box für Backups und eine eigene Domain. Alles andere (Discord-App, GitHub, CI, Software) ist kostenlos.
- Für den Import: Dein Freund führt das Export-Snippet im alten Dinopardy aus.

## 18. Verifikation

**In dieser Cloud-Session:**

1. `pnpm i`
2. Postgres per apt installieren (kein Docker-Daemon vorhanden), dann `pnpm db:migrate`.
3. `pnpm test`, `pnpm build`.
4. `pnpm e2e` (Playwright/Chromium vorhanden, Dev-Login, mehrere Kontexte).
5. Medien-Pipeline mit dem vorhandenen ffmpeg 6.1 prüfen.
6. Screenshots von Board, Fragedialog und Siegerehrung neben den Original-Look legen.

**Bei dir lokal:**

```
docker compose -f docker-compose.dev.yml up -d
pnpm dev
```

Echter Discord-Login, dann mit 3 Browserprofilen spielen: Bild-, Audio-, Video- und YouTube-Frage, falsch → Buzz → Undo → Aufdecken, Rundenwechsel, Teamspiel, Siegerehrung, Leaderboard und Historie.

**Auf dem VPS:**

- Login mit einem Guild-Mitglied geht.
- Ein Nicht-Mitglied wird abgelehnt.
- Der „Trickle ICE“-Test zeigt relay-Kandidaten.
- Probeabend mit 2–3 Freunden.
- Der Export aus dem alten Dinopardy wird importiert und gespielt.

## 19. Annahmen & Risiken

**Standardentscheidungen** (sag Bescheid, wenn du es anders willst):

- Der Zug läuft reihum wie bisher. „Wer richtig antwortet, wählt“ gibt es als Quiz-Einstellung.
- Wer später beitritt, startet mit 0.
- Team-Modus wird pro Spiel in der Lobby gewählt.
- Autoren spielen ihr eigenes Quiz nicht mit.
- Das alte Firebase-Leaderboard wird nicht migriert. Optional ist das später mit manueller Namenszuordnung möglich.
- Hosting bewusst auf einem eigenen VPS. Eine 0-€-Variante (Cloudflare Workers + Durable Objects + D1 + R2) wurde geprüft und verworfen, weil sie einen Umbau von Backend, Datenbank und Medienverarbeitung bedeutet hätte. Engine und Frontend wären portabel, falls sich das später ändert.

**Risiken:**

- YouTube: Werbung und Einbettungssperren. Gegenmittel: Laufzeit-Fehler melden, Uploads empfehlen.
- Autoplay unter iOS/Safari: Unlock beim Beitreten, Fallback-Button.
- TURN-Ports und Bandbreite: Jede Kamera lädt ~1,5–2,3 Mbps hoch.
- ffmpeg-Last auf einem kleinen VPS: seriell abarbeiten, Limits.
- Undo-Verlust bei einem Neustart mitten im Spiel.
- Drizzle-v1-Umstieg später.
- Großer Umfang (~50 Story-Points): Das MVP kommt mit M4 früh.
