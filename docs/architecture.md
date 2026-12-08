# Architektur

Überblick über die Bausteine, die über mehrere Pakete hinweg zusammenspielen. Der
vollständige Plan steht in [`plan.md`](plan.md).

## Quiz-Dokument (`packages/shared/src/quiz`)

Ein Quiz ist ein JSON-Dokument (`QuizDoc`, zod-Schema in `schema.ts`), das immer als Ganzes
gelesen wird: Einstellungen plus 1–5 Runden aus Kategorien × Zeilen. Frage- und Antwortseite
sind gleich aufgebaut (Text, optional Bild und Clip). Alle IDs sind dokumentweit eindeutig,
damit die Engine jede Frage allein über ihre ID findet. `createDinopardyTemplate()` liefert
das klassische Format (2 Runden à 6 × 4, Punkte 200–500 bzw. 400–1000).

## Gemeinsames Bearbeiten (Live-Editor)

Besitzer und Co-Autoren bearbeiten ein Quiz gleichzeitig. Es gibt kein Speichern-Knopf und
kein CRDT, sondern **Operationen** (`packages/shared/src/quiz/ops.ts`) mit „letzter Schreiber
gewinnt“ pro Feld:

- Jede Operation nennt ihre Ziele über IDs (`setQuestion`, `renameCategory`, `addRow`,
  `moveRound` …). Neue IDs erzeugt der Client, deshalb ergibt eine Operation überall dasselbe.
- Operationen sind idempotent: Setzen, Verschieben an eine Position, Hinzufügen und Entfernen
  von IDs. Nochmal senden nach einem Verbindungsabbruch schadet nicht.
- `applyOp` prüft erst alles und ändert dann. Hat ein anderer Autor das Ziel inzwischen
  gelöscht, schlägt die Operation fehl, und der Server überspringt sie (`applyOpsLenient`).

**Ablauf** (Socket.IO, ein Raum `quiz:<id>` pro Quiz):

1. `quiz:join {quizId, clientId}` liefert das Quiz mit `version` und `lastBatchId`, also den
   letzten Batch dieses Editors, den der Server schon angewendet hat.
2. Der Editor wendet Änderungen sofort lokal an. Tippen geht gedrosselt (alle 400 ms) als
   Batch raus, strukturelle Änderungen sofort: `quiz:ops {clientId, batchId, ops}`.
3. Der Server prüft die Rechte und wendet den Batch in einer Transaktion mit
   `SELECT … FOR UPDATE` an. Jeder Batch bekommt genau eine neue `version`. Ein Mutex pro Quiz
   ordnet Joins, Batches und Rechteänderungen, damit alle Raummitglieder die Batches in
   derselben Reihenfolge sehen.
4. Der Server schickt `quiz:ops {version, ops, clientId, batchId, by}` an den **ganzen** Raum,
   den Absender eingeschlossen. Daran erkennt der Absender, dass sein Batch angewendet ist.

**Lücken, Doppelte und Abbrüche** (`QuizSyncState` in `packages/shared/src/quiz/sync.ts`):

- Die Ansicht des Editors ist der bestätigte Stand plus offene Batches plus Ungesendetes.
  Fremde Batches landen im bestätigten Stand, die eigenen offenen Änderungen bleiben obenauf.
- Fehlt eine Version, lädt der Editor das Quiz neu (`join`) und schickt alles nach
  `lastBatchId` unter denselben IDs erneut.
- Der Server merkt sich pro Quiz, Nutzer und Editor (`quiz_edit_clients`) den letzten Batch.
  Ältere Batch-IDs bestätigt er als `duplicate`, ohne sie nochmal anzuwenden.
- Bei einem Serverfehler trennt der Server die Verbindung, statt zu antworten: Der Editor
  verbindet sich neu, lädt und sendet, was fehlt.
- Ein Property-Test simuliert drei Editoren mit verlorenen, verspäteten und abgelehnten
  Batches. Am Ende stimmen alle überein, und kein Batch wurde doppelt angewendet.

**Präsenz:** `quiz:focus` meldet, woran jemand gerade arbeitet (Frage, Kategorie, Runde,
Einstellungen). Der Server verteilt pro Nutzer den neuesten Fokus (`quiz:presence`). Der
Editor zeigt Avatare, farbige Rahmen auf Feldern und Hinweise wie „Ben bearbeitet das gerade“.
Wird ein Quiz gelöscht oder ein Co-Autor entfernt, schließt `quiz:closed` dessen Editor.

**Im Browser** kapselt `QuizEditorSession` (`apps/web/src/editor/session.ts`) Sync-Zustand,
Socket-Gespräch und einen Zustand-Store für React. Die Komponenten lesen nur den Store und
rufen `session.edit(op)` auf; die Op-Bausteine für neue IDs liegen in `editor/actions.ts`.

## Spiel-Engine (`packages/engine`)

Die Spielregeln sind eine reine Funktion ohne I/O:

```ts
reduce(state, input, { now, actor, quiz, media }) → { ok, state, changed, fx, undo } | { ok: false, code }
```

- **Deterministisch:** Zeit (`now`) und Zufall (mulberry32, Zustand in `state.rng`) kommen von
  außen. Gleicher Seed und gleiche Eingaben ergeben denselben Spielverlauf.
- **Rechte:** Jede Eingabe gehört zu genau einer Rolle (`host`, `player`, `system`). Die Engine
  vertraut `ctx.actor`; der Server leitet ihn aus der Session ab.
- **Contestants:** Alle Regeln laufen auf Contestants. Im Einzelmodus ist jeder Spieler einer,
  im Team-Modus jedes Team. Ein Team ist anwesend, sobald ein Mitglied anwesend ist.
- **Zustand:** `GameState` trennt Roster und Anwesenheit (`players`, `seatOrder`, `teams`) vom
  Spielfortschritt (`progress`: Runde, Zug, beendete Felder, Antworten, Korrekturen, offene
  Frage, Finale). Punkte werden nie gespeichert, sondern aus Antworten und Korrekturen
  berechnet.
- **Zug:** `reconcile()` läuft nach jeder Änderung, aber nie bei offener Frage. Es hält die
  Invariante „Zuginhaber ist anwesend, oder es ist niemand da“ und setzt die Regeln für
  verdrängte Zuginhaber um (siehe [`legacy-rules.md`](legacy-rules.md)).
- **Fristen:** `nextDeadline(state)` nennt die früheste Frist (Antwort-Timer, Buzzer-Fenster,
  Clip-Ende, Gnadenfrist nach Verbindungsabbruch). Der Spielraum stellt dafür genau einen
  Timer und schickt dann `{ type: 'tick' }`; die Engine arbeitet alle fälligen Fristen in
  zeitlicher Reihenfolge ab. Ein zu früher Tick ändert nichts.
- **Undo:** `GameSession` hält den Zustand und einen Undo-Stapel (30 Einträge, nur im
  Speicher). Spielaktionen wie Feld öffnen, Bewerten, Buzzern oder Punkte korrigieren liefern
  ein `undo`-Label; Undo stellt nur `progress` wieder her. Anwesenheit bleibt aktuell, der
  Antwort-Timer entfällt, ein offener Buzzer bekommt ein frisches Fenster, Clips pausieren.
- **Neustart:** `restoreGame()` bereitet einen gespeicherten Zustand auf: Alle Spieler
  bekommen eine frische Gnadenfrist, Timer werden wie beim Undo normalisiert.

### Projektionen und Geheimhaltung

`projectForPlayer()` (auch für Zuschauer) und `projectForHost()` erzeugen die Sicht, die an
Clients geht. Die Spieler-Sicht enthält nie:

- Fragen-IDs, Inhalte oder Medien ungeöffneter Felder,
- die Antwortseite vor dem Aufdecken, Host-Notizen,
- das volle Bild während eines stufenweisen Reveals (nur die aktuelle Stufe),
- das Vorschaubild eines Videos, das nur als Ton läuft,
- Kategorien oder Namen anderer Runden.

Medien-IDs werden über einen übergebenen `mediaUrl`-Resolver zu (signierten) URLs.

### Tests

- Szenario-DSL (`src/testing/scenario.ts`) für jede Regel, im Einzel- und Team-Modus.
- Property-Tests mit fast-check über zufällige Spielverläufe: Invarianten
  (`src/testing/checks.ts`) und ein Geheimhaltungstest, bei dem jeder Text der Testquizze ein
  Token trägt, das in keiner Spieler-Sicht zu früh auftauchen darf.
- `@quizzer/engine/testing` stellt Szenario und Testquizze auch den Tests von Server und Web
  bereit (dort erzeugt die echte Engine die Sichten, die ein Test „vom Server“ schickt).

## Live-Spiele (`apps/server/src/realtime`, `apps/web/src/game`)

**Spiel anlegen:** `POST /api/games {quizId}` dürfen nur Autoren, und nur für spielbereite
Quizze. Pro Quiz gibt es höchstens ein offenes Spiel (Lobby oder laufend); ein zweiter Aufruf
liefert das bestehende. Der Beitrittscode hat sechs Zeichen ohne verwechselbare (kein I, O, 0,

1. und ist unter den offenen Spielen eindeutig. Beim Anlegen und noch einmal beim Start
   übernimmt der Server das Quiz als Schnappschuss (`games.quiz_snapshot`); spätere Änderungen im
   Editor betreffen das laufende Spiel nicht.

**Spielraum** (`GameRoom`, ein Objekt pro offenem Spiel, im Speicher, autoritativ):

- Alle Eingaben (Kommandos, Undo, Beitritt, Verbindungsabbruch, Fristen) laufen nacheinander
  durch eine Warteschlange. Beim Buzzern zählt also die Ankunft am Server.
- Nach jeder Änderung bekommt jeder Client seine komplette Sicht für seine Rolle
  (`game:state {rev, view}`, siehe Projektionen), Effekte für Animationen gehen als `game:fx`.
  Es gibt genau einen Timer, gestellt auf `nextDeadline()`.
- **Rollen:** Autoren des Quiz und wer die Lobby geöffnet hat sind Hosts (auch mehrere
  gleichzeitig), alle anderen Spieler. Ist das Spiel voll, wurde jemand entfernt oder ist es
  schon zu Ende, bleibt das Zuschauen.
- **Veraltete Befehle:** Host-Kommandos tragen die Revision der Sicht, auf die der Host
  geklickt hat. Passt sie nicht mehr, antwortet der Server `STALE_REV`, und der Host sieht
  „Gerade hat sich etwas geändert …“. Ein Buzz trägt die ID seines Buzzer-Fensters.
- **Persistenz:** Der Zustand wird gedrosselt gespeichert (höchstens einmal pro Sekunde),
  sofort bei Meilensteinen (Start, beendete Frage, Rundenwechsel, Spielende) und beim
  Herunterfahren für alle Räume. Nach einem Neustart lädt der erste Beitritt den Raum
  (`restoreGame`, frische Gnadenfrist für alle); nur der Undo-Stapel ist dann leer.
- **Spielende:** `endGame {record}` beendet als `finished` (gewertet oder nicht) bzw. als
  `aborted`, wenn noch keine Frage gespielt war, und schreibt `game_players` (Endstand, Rang,
  Sieger). Offene Spiele ohne Änderung seit 24 Stunden beendet der stündliche Aufräumjob;
  gewertet werden sie nur, wenn die Siegerehrung erreicht war.

**Protokoll** (Socket.IO; Antworten als `{ok: true, data}` oder `{ok: false, code}`):

| Richtung | Ereignis                               | Bedeutung                                         |
| -------- | -------------------------------------- | ------------------------------------------------- |
| C → S    | `game:join {code, as?}`                | Beitreten; Antwort `{gameId, role, rev, view, …}` |
| C → S    | `game:cmd {gameId, rev?, cmd}`         | Kommando (Hosts mit `rev`); Antwort `{rev}`       |
| C → S    | `game:undo {gameId, rev}`              | Letzten Schritt zurücknehmen (Hosts)              |
| C → S    | `game:leave {gameId}`                  | Spielseite verlassen                              |
| C → S    | `clock:ping {t0}`                      | Uhrabgleich; Antwort `{t0, ts}`                   |
| S → C    | `game:state`, `game:fx`, `game:kicked` | Neue Sicht, Effekte, vom Host entfernt            |

**Im Browser** kapselt `GameSession` (`apps/web/src/game/session.ts`) das Gespräch: Sie tritt
bei, nach jedem Reconnect erneut (die Antwort auf einen Beitritt über eine alte Verbindung
verfällt), hält die neueste Sicht in einem Zustand-Store und sendet Kommandos. Solange
Kommandos unterwegs sind oder die Verbindung fehlt, sind die Knöpfe gesperrt. `ServerClock`
schätzt die Serverzeit aus der Ping-Probe mit der kürzesten Laufzeit
(`offset = ts − (t0 + rtt / 2)`), damit Countdowns auf allen Bildschirmen gleichzeitig enden.
Offene Dialoge (Frage, Siegerehrung) machen den Rest der Seite `inert`; die Undo-Taste gibt es
deshalb auch im Fragedialog.

**Tests:** Server-Tests mit mehreren echten Socket-Clients und manuell gestellter Uhr
(Buzz-Rennen, Reconnect, Entfernen, Neustart, Fristen), Web-Tests mit einem Fake-Socket und
Sichten aus der echten Engine, dazu ein Playwright-Test mit Host und zwei Spielern in
getrennten Browsern: Quiz schreiben, Lobby, Falsch, Buzzer, Rückgängig, Aufdecken, Richtig,
Siegerehrung, Spielende.

## Medien (`apps/server/src/media`, `apps/web/src/editor/media.ts`)

**Hochladen:** `POST /api/media` mit der Datei als Rohdaten (ihr Content-Type, der Name
URL-kodiert im Header `x-file-name`). Der Server

- schreibt den Datenstrom in eine Temp-Datei und berechnet dabei SHA-256: Lädt jemand dieselbe
  Datei noch einmal hoch, bekommt er die vorhandene zurück,
- erkennt den Typ am Inhalt (`file-type`, Allowlist; Endung und Content-Type zählen nicht) und
  liest Maße bzw. Dauer (sharp, ffprobe),
- prüft die Grenzen (`MEDIA_LIMITS`: Bild 15 MB, Audio 30 MB und 30 min, Video 300 MB und
  15 min) und das Kontingent pro Person (`MEDIA_QUOTA_MB`, in einer Transaktion unter einer
  Advisory-Lock, damit parallele Uploads es nicht überschreiten),
- antwortet sofort mit `status: 'processing'` und verarbeitet die Datei in einer seriellen
  Warteschlange:
  - **Bilder:** gedreht nach EXIF, WebP bis 1920 px (`main`) und 320 px (`thumb`).
  - **Audio:** MP3 und AAC werden nur umverpackt, alles andere wird AAC mit 192 kbit/s (`.m4a`).
  - **Video:** H.264 (yuv420p, bis 1920 px) wird nur umverpackt, sonst H.264 (CRF 23, höchstens
    1280 px); Ton AAC, `+faststart`, dazu `poster` und `thumb` aus einem Einzelbild.
  - Immer ohne Metadaten, Kapitel und Untertitel (`-map_metadata -1 -map_chapters -1 -sn -dn`),
    ffmpeg mit Argument-Array, Zeitlimit und Abbruch beim Herunterfahren. Das Original wird
    danach gelöscht; gezählt wird der Platz der fertigen Varianten.
- verarbeitet nach einem Neustart, was noch `processing` ist. Fehlgeschlagene Dateien
  (`PROCESSING_FAILED`, `MEDIA_TOO_LONG`, `UPLOAD_LOST`) gelten als neu, wenn man sie noch
  einmal hochlädt.

**Ausliefern** nur über signierte Links `/m/{id}/{variant}?e={Ablauf}&s={HMAC-SHA256}`
(`MEDIA_SIGNING_SECRET`, Vergleich mit `timingSafeEqual`, Ablauf auf volle Stunden gerundet):
Range-Anfragen (206/416, `If-Range`), ETag und 304, `Cache-Control: private, immutable` bis
zum Ablauf, `nosniff`, `Cross-Origin-Resource-Policy: same-origin`. Links für den Editor gibt
`GET /api/quizzes/:id/media` nur Autoren. Im Spiel signiert der Spielraum und hält die Links
pro Spiel (mindestens 6 h gültig), damit `src` stabil bleibt; sie stehen nur in Sichten, die
das Medium zeigen dürfen.

**Rechte und Spielbereitschaft:** Ops dürfen nur Medien des Besitzers oder seiner Co-Autoren
ins Quiz bringen (oder solche, die schon darin stehen); andere IDs verwirft der Server wie
einen Konflikt. `validateForPlay(doc, mediaStatuses)` verlangt fertige Dateien passender Art
und Clip-Bereiche innerhalb der Dauer. Wird eine Datei fertig oder schlägt fehl, rechnet der
Server `playable` aller Quizze neu, die sie verwenden.

**Editor:** Jede Seite einer Frage hat einen Platz für ein Bild und einen für einen Clip
(Audio oder Video): Datei wählen oder hineinziehen, Fortschritt per XHR, danach steht die Datei
sofort in der Frage (`setQuestion`). Solange etwas verarbeitet wird, fragt der Editor die
Dateiliste alle 2 s ab. Clips bekommen Start und Ende (z. B. `1:05,5`) mit „aktuelle Position
übernehmen“ und Vorschau des Ausschnitts, Videos optional „nur Ton“. Die Prüfung im Editor
berücksichtigt den Zustand der Dateien.

**Im Spiel** sehen alle die Bilder der offenen Frage, die der Antwort erst nach dem Aufdecken
(dann Frage- und Antwortbild nebeneinander). Ein Klick aufs Bild oder ⤢ zeigt es so groß wie
der Bildschirm, Escape oder ein Klick schließt. Hosts sehen Antwort und Antwortbild vorab; auf
breiten Bildschirmen steht ihr Pult (Antwort, Bewerten, Werkzeuge) rechts neben der Bühne,
damit nichts gescrollt werden muss.

**Clips für alle zugleich** (`apps/web/src/media`):

- Der Server hält pro Slot (`prompt`, `answer`) `{status, posMs, anchorAt, endsAt}`. Abspielen
  setzt den Anker 300 ms in die Zukunft, damit alle Browser im selben Moment starten; das Ende
  des Ausschnitts ist eine Frist des Servers.
- Jeder Browser, auch der des Hosts, folgt diesem Zustand mit `ClipSync`: Soll-Position =
  `posMs + (Serverzeit − anchorAt)`, die Serverzeit kommt aus dem Uhrabgleich. Weicht das
  Element mehr als 300 ms (Audio) bzw. 500 ms (Video) ab, wird gespult, auch nach dem
  Nachladen; am Ende des Ausschnitts hält es von selbst an.
- `MediaPool`: pro Slot ein `<video>`-Element, das so lange lebt wie die Spielseite. Der erste
  Klick oder Tastendruck spielt darauf einen Moment Stille (Safari und iOS erlauben danach
  Wiedergabe ohne Geste). Verweigert der Browser trotzdem (`NotAllowedError`), zeigt der Dialog
  „Ton einschalten“; jeder weitere Klick holt die Wiedergabe nach.
- **Bereitschaft:** Spieler melden `mediaReady {openedAt, slot, ready}`, sobald ihr Browser den
  Clip ohne Warten abspielen kann (`canplaythrough`), nach einem Reconnect erneut. Hosts sehen
  „2/3 bereit“ und im Tooltip, wer noch lädt. Der Server vergisst die Meldungen eines Spielers
  beim Verbindungsabbruch, Undo lässt sie stehen. Meldungen ändern die Sicht nur für Hosts:
  Unveränderte Sichten schickt der Spielraum Spielern und Zuschauern nicht noch einmal.
- **Ton:** Lautstärke und Soundeffekte (an/aus) gelten pro Gerät (`localStorage`), einstellbar
  im Kopf der Seite und oben links im Fragedialog. Die Effekte (Buzzer, richtig, falsch, Zeit
  um, Siegerehrung) erzeugt die Web Audio API: keine Dateien, keine Lizenzen.
- Für die CSP (M12): `media-src 'self' data:`, denn die Stille ist eine `data:`-URL.

**Tests:** Server-Tests mit echten Dateien aus ffmpeg (Bild mit EXIF-Drehung, WAV, MP3 mit
ID3-Tag, H.264 und MPEG-4), Range und Signaturen, Kontingent, Rechte in Ops, Spielbereitschaft
und Links im Spiel; Web-Tests für Upload, Prüfung, Clip-Bereich und Spieldialog; ein
Playwright-Test lädt Bild und Ton hoch, spielt die Frage mit einem zweiten Browser und prüft,
dass beide Browser den Clip an derselben Stelle spielen und anhalten. `ClipSync` und
`MediaPool` haben Unit-Tests mit Fake-Timern.

## Medien-Extras (M10)

### Bilder in Stufen aufdecken

Ein Fragebild kann `reveal: 'blur' | 'pixelate'` mit `steps` 2–6 haben (Antwortbilder sind
immer ganz zu sehen). Im Spiel beginnt es bei Stufe 1; der Host deckt mit „Schärfer“ bzw.
„Feiner“ Stufe für Stufe auf (`setImageStep`), nach der letzten Stufe und spätestens mit der
Antwort ist es ganz zu sehen.

- **Der Server rendert die Stufen** (`apps/server/src/media/reveal.ts`), ein CSS-Filter ließe
  sich in den Entwicklertools abschalten. Varianten heißen `blur-<Stufen>-<Stufe>` und
  `pixelate-<Stufen>-<Stufe>` und entstehen beim ersten Abruf (gleichzeitige Abrufe teilen sich
  eine Berechnung). Der Spielraum lässt sie beim Öffnen und nach jedem Quiz-Update im
  Hintergrund vorbereiten, damit kein Spieler wartet.
- **Kurven:** Verpixelt wächst die Zahl der Blöcke geometrisch von 6 auf 48 Spalten, die
  Unschärfe sinkt geometrisch (σ 28 → 4,5 auf einer 480-px-Kopie). Auch die letzte Stufe verrät
  so nichts Lesbares. Pixel-Stufen haben genau das Seitenverhältnis des Bildes.
- **Geheimhaltung:** Spieler bekommen nur den Link der aktuellen Stufe, der Host zusätzlich das
  ganze Bild (klein im Eck, „siehst nur du“).
- **Im Browser** blendet eine neue Stufe über die alte (700 ms), eine Plakette zeigt „Stufe 2
  von 4“. Verpixelte Stufen werden mit `image-rendering: pixelated` skaliert, damit Blöcke
  Blöcke bleiben.
- **Editor:** „Aufdecken“ (Sofort ganz, Unscharf, Verpixelt) und „Stufen“ mit einer Vorschau
  aller Stufen nebeneinander (`GET /api/quizzes/:id/media/:mediaId/reveal`, nur Autoren).

### YouTube-Clips

Ein Clip kann statt einer Datei ein YouTube-Video sein (`{kind: 'youtube', videoId, startMs?,
endMs?, hideVideo}`); ohne Ende läuft es bis zum Schluss.

- **Hinzufügen:** Im Editor unter den Medienplätzen einen Link einfügen (eingefügt wird sofort
  übernommen) oder auf den Clip-Platz ziehen. `parseYoutubeLink` (`packages/shared/src/media`)
  versteht Watch-Seiten, `youtu.be`, Shorts, Embed, YouTube Music und `t=`/`start=`.
- **Prüfung:** `POST /api/media/youtube/inspect` fragt YouTubes oEmbed (5 s Zeitlimit, Antworten
  1 h im Speicher): `ok` mit Titel und Kanal, `notEmbeddable` (401/403, der Besitzer verbietet
  das Einbetten), `notFound` (400/404) oder `unknown`. Die ersten beiden lehnt der Editor ab,
  bei `unknown` nimmt er das Video trotzdem und sagt, dass es nicht geprüft werden konnte.
  Titel und Kanal sehen nur Autoren.
- **Editor:** Titel · Kanal, Link zu YouTube, Start und Ende, „nur Ton“, ein Hinweis auf Werbung.
  Die Vorschau lädt YouTubes Player (mit Bedienelementen) erst auf Klick, vorher zeigt sie nur
  das Vorschaubild; mit ihr gehen „aktuelle Position übernehmen“ und „Ausschnitt abspielen“.
- **Im Spiel** (`apps/web/src/media/youtube.ts`) lädt die Seite die IFrame-API einmal und
  erzeugt pro Clip einen Player von `youtube-nocookie.com` ohne Bedienelemente. `YouTubeMedia`
  gibt ihm die Form eines Media-Elements, sodass derselbe `ClipSync` ihn steuert (Toleranz 1 s).
  Ein vorgemerktes Video meldet die Position, an der es steht, und wird neu vorgemerkt statt
  gespult (ein Sprung würde es starten); am Ende bleibt es stehen. Startet es 2,5 s nach
  `playVideo()` nicht oder nur stumm, zählt das wie eine Ablehnung des Browsers: „Ton
  einschalten“.
- **Spoilerschutz:** Eine Abdeckung liegt über dem Player, bis er wirklich läuft (beim Puffern
  am Anfang zeigte er sonst das Vorschaubild), und bei „nur Ton“ die ganze Zeit. Läuft das Video,
  ist sie durchsichtig, fängt aber jeden Klick ab; ein dunkles Band verdeckt YouTubes Titelzeile.
- **Fehler** des Players erklärt der Dialog: 101/150 Einbetten verboten, 100 nicht gefunden,
  153 fehlender Referrer, sonst „kann gerade nicht“; lädt die API gar nicht (Blocker), steht das
  ebenfalls da. Wer so einen Fehler hat, meldet sich nicht bereit.
- **Referrer:** YouTube spielt nur mit Referrer (Fehler 153), deshalb
  `<meta name="referrer" content="strict-origin-when-cross-origin">` und derselbe Header in
  Caddy. Für die CSP (M12): `script-src https://www.youtube.com`, `frame-src
https://www.youtube-nocookie.com https://www.youtube.com`, `img-src https://i.ytimg.com`.
- **Tests:** Link-Parser, oEmbed-Prüfung mit Fake-`fetch`, `YouTubeMedia` mit einem Fake-Player
  (`apps/web/src/media/testing.ts`), Spiel- und Editor-Tests mit Fake-`window.YT`, ein
  Playwright-Test mit einer nachgebauten IFrame-API: Link einfügen, Vorschau, Ende übernehmen,
  dann spielen zwei Browser den Clip gemeinsam, die Abdeckung hebt sich nur beim Abspielen.

### Präsentationsansicht

`/play/<code>/present` zeigt das Spiel als große Bühne für den Discord-Stream: Brett, Spieler,
Frage, Clips und Siegerehrung, ohne Bedienelemente (`apps/web/src/game/Presentation.tsx`, die
Bühne selbst teilt sie sich über `Stage.tsx` mit der Spielseite). Der Host öffnet sie im Kopf
des Spiels mit „Präsentation“ in einem eigenen Fenster (`window.open` mit festem Namen). Ein
weiterer Klick holt ein offenes Fenster nur nach vorn und lädt es nicht neu, sonst käme die
Frage nach dem Ton wieder. Verweigert der Browser das Fenster, öffnet der Link einen Tab.

- **Als Zuschauer:** Die Seite tritt mit `{as: 'spectator'}` bei, auch wenn der Host sie öffnet;
  der Server gibt dann die Zuschauer-Rolle statt Host. So kommt nie eine Antwort vor dem
  Aufdecken auf den Stream, und die Präsentation zählt nicht als Spieler. Zuschauer melden auch
  keine Clip-Bereitschaft, der Host wartet nur auf die Spieler. Ein Nutzer darf mehrere
  Verbindungen haben, das Fenster des Hosts bleibt Host.
- **Ton:** Eine Startkarte fragt „Mit Ton“ oder „Ohne Ton“. Ohne Ton ist richtig, wenn alle die
  Clips im eigenen Browser hören, sonst kämen sie doppelt an. Der Klick ist zugleich die Geste,
  die der Browser für Ton verlangt. `MediaPool.setSilent()` schaltet nur diese Seite stumm: die
  Clips, YouTube-Player (über `onVolume`) und die Soundeffekte. Die gespeicherte Lautstärke des
  Geräts bleibt, wie sie ist; das Fenster teilt sie mit dem Fenster des Hosts.
- **Bedienung:** Eine kleine Leiste oben rechts (Ton, Vollbild) und die Tasten M und F. Ruht die
  Maus 2,5 s, verschwinden Zeiger und Leiste (`data-idle`), außer die Leiste hat den
  Tastaturfokus. Vollbild gibt es nur, wo der Browser es anbietet.
- **Layout:** Die Seite füllt das Fenster ohne Rand und ohne Scrollen, bei jeder Größe, etwa
  1280 × 720 im Fenster und 1920 × 1080 im Vollbild (`dvh`, Container-Einheiten). Der Kopf zeigt
  neben Quiz und Runde, wie man noch einsteigt (`<host>/play/<code>`). Die Lobby zeigt den Code
  groß und die Adresse zum Abtippen. Frage, Antwort und Status sind größer gesetzt. Bilder und
  Clips wachsen bis zu der Höhe, die der Dialog hergibt (`--media-height`, Videos mit
  `--clip-width` in 16 : 9).
- **Tests:**
  - Web-Tests: Beitritt, Startkarte, Ton (Lautstärke der Elemente, Soundeffekte, Taste M),
    Vollbild mit gestubbter Fullscreen-API, ruhende Maus mit Fake-Timern, Siegerehrung und
    Ergebnis ohne Knöpfe, das Fenster mit gestubbtem `window.open`.
  - Ein Playwright-Test öffnet das Fenster aus dem Kopf des Hosts und startet mit Ton. Er
    prüft Lobby und Frage ohne Antwort, den Clip synchron zum Spieler, M und das Aufdecken.

## Import des alten Dinopardy

Ablauf: Export-Skript im alten Dinopardy → Datei auf `/import` → Vorschau → Upload der Dateien →
Quiz anlegen → Editor.

**Export** (`tools/legacy-export/export-snippet.js`, auf der Import-Seite zum Kopieren): Das
Skript läuft in der Konsole auf der Origin des alten Dinopardy und liest `quiz-board-data`,
`quiz-board-images` und den IndexedDB-Store `audio` (Formate in
[`legacy-rules.md`](legacy-rules.md#gespeicherte-formate-für-den-import)). Die Datenbank
öffnet es ohne Version und bricht `onupgradeneeded` ab, damit dort keine leere angelegt wird.
Heraus kommt die Datei `dinopardy-export.json`:
`{format: 'dinopardy-export', version: 1, exportedAt, data, images, audio: {"b:key": dataURL}}`.

**Abbildung** (`importDinopardy` in `packages/shared/src/import/dinopardy.ts`, rein):

- Boards wie im Original laden: `data.boards`, sonst das ältere Format (nur Board 1), und nur
  Boards mit genau 6 Kategorien (sonst Hinweis `boardSkipped`). Board 2 entfällt, wenn es leer
  ist und noch die Standardnamen trägt.
- Pro Board eine Runde „Runde N“ mit `rowPoints` = Basispunkte × Board-Nummer. Kategorienamen
  werden auf 40 Zeichen gekürzt, leere heißen „Kategorie N“. Texte über den Grenzen des
  Schemas werden gekürzt (`textShortened`), ohne Surrogatpaare zu zerreißen.
- Bilder und MP3s werden zu Assets (gleiche Data-URL gleicher Art nur einmal) und Platzierungen
  `{questionId, slot, assetId}`. Hinweise pro Feld: MP3 fehlt, Data-URL kaputt oder keine
  Bild- bzw. Audiodatei, größer als `MEDIA_LIMITS`.
- Ergebnis `{doc, assets, placements, warnings, stats}` oder `NOT_AN_EXPORT` / `EMPTY`.

**Im Browser** (`apps/web/src/import`): Die Vorschau zeigt Zahlen, ein Mini-Brett je Runde
und die Hinweise. „Quiz anlegen“ lädt die Assets nacheinander über die normale Upload-API
(gleiche Prüfung, Verarbeitung, Dedupe und Kontingent wie im Editor), Fortschritt nach Bytes.
Schlägt etwas fehl, gibt es „Noch einmal versuchen“ (nur die fehlgeschlagenen Dateien) oder
„Ohne sie anlegen“; „Abbrechen“ stoppt den Upload. `withImportedMedia` setzt die Medien-IDs
ein (erkennt der Server statt einer MP3 ein Video, wird es ein Video-Clip mit „nur Ton“),
dann `POST /api/quizzes {title, doc}`.

**Server:** `CreateQuizBody` nimmt optional ein ganzes `doc` (QuizDoc-Schema, Body bis 4 MiB).
Jede Medien-ID darin muss der anlegenden Person gehören, sonst `400 INVALID_MEDIA` und es
entsteht nichts: Über einen Import kommen keine fremden Dateien in ein Quiz. `playable` folgt
den Dateien wie sonst auch. Nicht übernommen werden der Spielstand (`quiz-board-game`), das
Firebase-Leaderboard und die Passwörter. Dateien eines abgebrochenen Imports bleiben beim
Hochladenden, bis die Medien-GC (M12) sie aufräumt.

**Tests:** Abbildung mit Fixtures beider Formate, Hinweisen und Dedupe; Server: Anlegen mit
Dokument, fremde, unbekannte und ungültige Medien-IDs, große Dokumente; Web: Seite und Upload
mit Fake-XHR. Der Playwright-Test füllt eine Fake-Origin des alten Dinopardy (localStorage mit
Canvas-JPEG, IndexedDB mit WAV), führt das echte Skript aus, importiert den Download, prüft
Texte, Bild und Ton im Editor und öffnet die Lobby.

## Leaderboard und Historie (`apps/server/src/stats`, `apps/web/src/stats`)

Gezählt werden nur Spiele mit Status `finished` und `recorded`: Abgebrochene Abende und
Testspiele, die der Host nicht gewertet hat, tauchen nirgends auf. `games.mode` (Migration
`0004`, aus `state.mode` nachgetragen) erlaubt den Filter nach Spielart, der Index
`games_history_idx` deckt die Liste der Abende ab.

**Leaderboard** `GET /api/leaderboard?period=all|year|90d&mode=all|solo|teams`: ein
SQL-Aggregat über `game_players` (nur `participated`) ⨝ `games` ⨝ `users`. Je Person Abende,
Siege, Punkte (Summe der Endstände) und Bestwert. Teamspiele zählen für jedes Mitglied mit den
Punkten des Teams. Sortiert wird nach Siegen, dann Abenden, dann Name (deutsche Sortierung);
gleiche Siege und Abende teilen sich den Platz (1, 1, 3). „Dieses Jahr“ beginnt am 1. Januar
in `Europe/Berlin` (`date_trunc('year', now, 'Europe/Berlin')`), „90 Tage“ zählt rollierend.
Dazu die Quizmaster: gewertete Abende je Host.

**Historie** `GET /api/history?before=…&limit=20`: die Abende, neueste zuerst, seitenweise mit
Keyset-Cursor `<endedAt ISO>_<id>` (ein kaputter Cursor gibt `400`). Je Abend Quiz, Host,
Spielart, Beginn und Ende, Zahl der Mitspieler und die Sieger (im Team-Modus die Teams).

**Spielbericht** `GET /api/history/:id` (`404`, wenn der Abend nicht gewertet ist):
`projectHistory(state, {quiz, mediaUrl})` in der Engine macht aus dem Endzustand und dem beim
Start eingefrorenen Quiz Endstand, Runden mit Kategorien und Fragen, die Antworten pro Frage
(`attempts`: wer, im Team-Modus der buzzernde Spieler, Zug oder Buzzer, richtig, Punkte) und die
Korrekturen des Hosts.

Auch nach dem Spiel bleibt geheim, was nicht gespielt wurde, denn ein Quiz kann wieder auf den
Tisch kommen (bewusst enger als „nach dem Spiel ist alles sichtbar“ im Plan):

- Nur gespielte Fragen (Schlüssel in `progress.tiles`) tragen Frage- und Antwortseite. Andere
  haben nur ihren Wert; eine Runde ganz ohne gespielte Frage hat weder Namen noch Kategorien.
- Keine IDs von Fragen, Dateien oder YouTube-Videos ungespielter Inhalte, keine Host-Notizen,
  keine Original-Dateinamen.
- Medien-URLs werden nur für gespielte Seiten signiert und nur für Dateien mit Status `ready`;
  ist eine Datei weg, steht dort `null`.

Alle drei Endpunkte verlangen eine Anmeldung. Anders als im Plan steht das Leaderboard nicht auf
der Login-Seite: Die Namen der Server-Mitglieder bleiben hinter dem Discord-Login.

**Im Browser:** `/leaderboard` (Filter in der URL, beim Umschalten bleiben die alten Zahlen
blass stehen), `/history` (seitenweise, nach Monaten in deutscher Zeit gruppiert) und
`/history/:id` (das Brett am Ende jeder Runde mit ✓/✗, jedes gespielte Feld springt zu seiner
Frage; Clips mit Media-Fragment `#t=start,ende`, „nur Ton“ bleibt nur Ton). Die Seiten laden
erst bei Bedarf. Auf der Übersicht zeigen zwei Karten die ersten fünf und die letzten drei
Abende, nach einem gewerteten Spiel führt „Zum Spielbericht“ direkt zum Abend.

**Tests:** Engine (Bericht, Geheimhaltung, Medien, Teams), Server (Zählung, Filter,
Jahresgrenze in Berlin, 90 Tage, Seiten, Inhalt und Geheimhaltung des Berichts, signierte
Medien, `404`/`401`), Web (Seiten, Karten der Übersicht, Link nach dem Spiel). Der
Playwright-Test des Abends öffnet danach Spielbericht, Leaderboard und Historie.
