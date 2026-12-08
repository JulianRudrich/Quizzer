# Quizzer

**Dinopardy!** als richtige Multi-User-Web-App: Jeder im Discord-Server baut eigene
Jeopardy-artige Quizze, und an jedem Abend hostet ein anderer sein Quiz live im
Voice-Channel. Gespielt wird im Browser mit Buzzer, Timer, Medien, Teams und Leaderboard.

Der vollständige Plan steht in [`docs/plan.md`](docs/plan.md), die Regeln des ursprünglichen
Spiels in [`docs/legacy-rules.md`](docs/legacy-rules.md), der Aufbau von Quiz-Modell,
Spiel-Engine, gemeinsamem Bearbeiten und Live-Spielen in
[`docs/architecture.md`](docs/architecture.md), das Design in [`docs/design.md`](docs/design.md),
Installation und Betrieb auf dem VPS in [`docs/runbook.md`](docs/runbook.md).

## Stand

| Meilenstein | Inhalt                                                                    | Status |
| ----------- | ------------------------------------------------------------------------- | ------ |
| M0          | Fundament: Monorepo, TypeScript, Lint, Tests, CI, Server- und Web-Skelett | ✅     |
| M1          | Discord-Login mit Server-Prüfung, Sessions, Deploy-Skelett                | ✅     |
| M2          | Spiel-Engine (Einzel + Team)                                              | ✅     |
| M3          | Quiz-Editor mit Co-Autoren                                                | ✅     |
| M4          | Live-Spiel: Lobby, Brett, Buzzer, Host-Steuerung, Siegerehrung            | ✅     |
| M5          | Team-Modus im Browser                                                     | ✅     |
| M6          | Medien: Upload, Verarbeitung, signierte URLs, Medien im Editor            | ✅     |
| M7          | Clips für alle synchron, Bild-Zoom, Lautstärke, Soundeffekte              | ✅     |
| M8          | Import des alten Dinopardy                                                | ✅     |
| M9          | Leaderboard und Historie                                                  | ✅     |
| M10         | YouTube, Bild-Effekte (Unschärfe, Pixel), Präsentationsansicht            | ✅     |
| M11–M12     | Webcams, Härtung                                                          | –      |

## Ein Abend

1. Quiz anlegen und im Editor füllen (allein oder mit Co-Autoren), auch mit Bildern, Audio und
   Video zu Frage oder Antwort oder einem YouTube-Link. Fragebilder lassen sich unscharf oder
   verpixelt in Stufen aufdecken. Sobald eine Frage Inhalt hat und alle Dateien verarbeitet
   sind, ist es **spielbereit**.
2. Auf der Übersicht **Lobby öffnen**: Es gibt einen Code wie `K7QM2X` und den Link
   `/play/K7QM2X` zum Teilen im Discord.
3. Die anderen treten per Code, Link oder über „Offene Spiele“ bei (bis zur Höchstzahl des
   Quiz, danach als Zuschauer). Autoren des Quiz sind Hosts, nicht Spieler.
4. Optional **Teams**: In der Lobby schaltet der Host auf Teams um. Neue Spieler kommen ins
   kleinste Team; der Host verschiebt sie per Ziehen oder ⇄, lost aus, benennt Teams um oder
   lässt die Spieler selbst wählen. Wer buzzert, buzzert für sein Team.
5. Der Host startet, öffnet Felder, bewertet mit ✓/✗, gibt den Buzzer frei, deckt auf und kann
   jeden Schritt rückgängig machen. Clips startet er für alle zugleich und sieht vorher, wessen
   Browser sie schon geladen hat. Siegerehrung und Spielende („werten“ oder nicht) ebenfalls
   über den Host. Ein Neuladen oder kurzer Verbindungsabbruch kostet nichts. Ein Klick auf den
   Code oben kopiert den Link zum Spiel.
6. Optional für den **Discord-Stream**: Über „Präsentation“ im Kopf öffnet der Host ein eigenes
   Fenster mit der großen Ansicht. Es zeigt Brett, Fragen, Clips, Spieler und Siegerehrung,
   ohne Bedienelemente und ohne Antworten vor dem Aufdecken. Dieses Fenster teilt er im
   Discord. „Mit Ton“ gilt, wenn die Zuschauer die Clips nur über den Stream hören, sonst
   „Ohne Ton“. F schaltet Vollbild, M den Ton.
7. Danach führt „Zum Spielbericht“ zum Abend: Endstand, das Brett am Ende jeder Runde und alle
   gespielten Fragen mit Antwort und wer richtig oder falsch lag. Gewertete Abende zählen fürs
   **Leaderboard** (gesamt, dieses Jahr, 90 Tage; Einzel oder Teams) und stehen unter
   **Vergangene Abende**. Beides auch auf der Übersicht.

## Altes Dinopardy übernehmen

1. Auf der Übersicht unter „Meine Quizze“ **Altes Dinopardy importieren** wählen.
2. Das Export-Skript kopieren und im alten Dinopardy in die Konsole der Entwicklertools
   einfügen, und zwar in dem Browser, in dem das Quiz gebaut wurde. Es lädt
   `dinopardy-export.json` herunter (Kategorien, Fragen, Antworten, Bilder, MP3s), ändert am
   alten Quiz nichts und schickt nichts weg. Der Quelltext liegt in
   [`tools/legacy-export/export-snippet.js`](tools/legacy-export/export-snippet.js).
3. Die Datei auf der Import-Seite wählen oder hineinziehen. Die Vorschau zeigt das Brett und,
   was sich nicht übernehmen lässt (z. B. eine MP3, die im Browser fehlt).
4. **Quiz anlegen**: Bilder und MP3s werden hochgeladen, danach öffnet sich der Editor. Sobald
   die Dateien verarbeitet sind, ist das Quiz spielbereit.

## Tech-Stack

- **pnpm-Workspace** mit TypeScript (strict, ESM). Interne Pakete exportieren TS-Quellcode direkt.
- **Web** (`apps/web`): React 19, Vite, React Router, TanStack Query, Zustand, CSS Modules.
- **Server** (`apps/server`): Node, Fastify 5, Socket.IO, zod, pino, PostgreSQL mit Drizzle.
- **Geteilt** (`packages/shared`): zod-Schemas und Protokoll-Typen für Client und Server.
- **Engine** (`packages/engine`): reine, deterministische Spiellogik ohne I/O.
- **Qualität**: ESLint (typescript-eslint mit Typinformationen), Prettier, Vitest, Playwright,
  GitHub Actions.

## Loslegen

Voraussetzungen: Node.js ≥ 22 (empfohlen 24, siehe `.nvmrc`), pnpm 10 über Corepack,
Docker für die lokale Datenbank (PostgreSQL 17 inkl. Testdatenbank) und `ffmpeg`/`ffprobe`
im `PATH` für Audio und Video (z. B. `brew install ffmpeg` oder `apt install ffmpeg`).

```bash
corepack enable
```

```bash
pnpm install
```

```bash
cp .env.example .env
```

```bash
docker compose -f docker-compose.dev.yml up -d
```

```bash
pnpm dev
```

Danach läuft die App auf <http://localhost:5173>. Vite leitet `/api`, `/m` und `/socket.io`
an den Server auf Port 3000 weiter, der Browser spricht also wie in Produktion nur mit einer
Origin. Der Server spielt die Datenbank-Migrationen beim Start automatisch ein.

Anmelden lokal: Mit `DEV_LOGIN=true` (Standard in `.env.example`) gibt es einen Login nur per
Name, praktisch für mehrere Testspieler in verschiedenen Browserprofilen. Für den echten
Discord-Login die Discord-Variablen in `.env` setzen (siehe [Runbook](docs/runbook.md#1-discord-application-anlegen)).

## Befehle

| Befehl                              | Zweck                                                        |
| ----------------------------------- | ------------------------------------------------------------ |
| `pnpm dev`                          | Server (`tsx watch`) und Web (Vite) parallel starten         |
| `pnpm test`                         | Unit- und Integrationstests aller Pakete (Vitest)            |
| `pnpm lint`                         | ESLint über das ganze Repo                                   |
| `pnpm typecheck`                    | TypeScript-Prüfung aller Pakete                              |
| `pnpm format` / `pnpm format:check` | Prettier anwenden bzw. prüfen                                |
| `pnpm build`                        | Server bündeln (esbuild) und Web bauen (Vite)                |
| `pnpm e2e`                          | Playwright gegen den Produktions-Build (vorher `pnpm build`) |
| `pnpm db:generate`                  | Migration aus `apps/server/src/db/schema.ts` erzeugen        |
| `pnpm db:migrate`                   | Migrationen manuell einspielen                               |

Produktion lokal ausprobieren: Nach `pnpm build` liefert der Server die gebaute SPA selbst aus.

```bash
WEB_DIST_DIR=apps/web/dist DEV_LOGIN=true node apps/server/dist/main.js
```

Die Server-Tests laufen gegen eine echte Datenbank (`quizzer_test`, Adresse über
`TEST_DATABASE_URL` änderbar) und setzen deren Schema bei jedem Lauf zurück.

## Struktur

```
apps/
  server/    Fastify-API: Auth, Quizze, Medien, Live-Editor und Live-Spiele über Socket.IO
  web/       React-SPA im „Bernstein“-Design (Editor, Spiel), Playwright-Tests unter e2e/
packages/
  shared/    zod-Schemas: Quiz-Modell und Ops, Spielkommandos, REST- und Socket-Protokoll
  engine/    Spielregeln als reine Funktion reduce(state, input, ctx), Projektionen, Undo
tools/       legacy-export: Export-Skript für das alte Dinopardy
docker/      Dockerfile, Caddyfile, Backup-Skript, Postgres-Init für die Entwicklung
docs/        Plan, Regeln des Originals, Architektur, Design, Runbook
```

## Sicherheit

- Secrets gehören ausschließlich in `.env` (nie committen, siehe `.gitignore`).
- Die originale Dinopardy-HTML-Datei kommt nicht ins Repository: Sie enthält Klartext-Passwörter
  und eine offene Firebase-Konfiguration. Ist das alte Quiz importiert, sollte das alte
  Firebase-Projekt gesperrt oder gelöscht werden (offene Datenbank).
