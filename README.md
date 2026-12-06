# Quizzer

**Dinopardy!** als richtige Multi-User-Web-App: Jeder im Discord-Server baut eigene
Jeopardy-artige Quizze, und an jedem Abend hostet ein anderer sein Quiz live im
Voice-Channel. Gespielt wird im Browser mit Buzzer, Timer, Medien, Teams und Leaderboard.

Der vollständige Plan steht in [`docs/plan.md`](docs/plan.md), die Regeln des ursprünglichen
Spiels in [`docs/legacy-rules.md`](docs/legacy-rules.md), der Aufbau von Quiz-Modell und
Spiel-Engine sowie das gemeinsame Bearbeiten in [`docs/architecture.md`](docs/architecture.md), Installation und Betrieb auf dem
VPS in [`docs/runbook.md`](docs/runbook.md).

## Stand

| Meilenstein | Inhalt                                                                            | Status |
| ----------- | --------------------------------------------------------------------------------- | ------ |
| M0          | Fundament: Monorepo, TypeScript, Lint, Tests, CI, Server- und Web-Skelett         | ✅     |
| M1          | Discord-Login mit Server-Prüfung, Sessions, Deploy-Skelett                        | ✅     |
| M2          | Spiel-Engine (Einzel + Team)                                                      | ✅     |
| M3          | Quiz-Editor mit Co-Autoren                                                        | ✅     |
| M4          | Live-Spiel (erster echter Abend)                                                  | ⏳     |
| M5–M12      | Teams-UI, Medien, Sync-Wiedergabe, Import, Statistiken, YouTube, Webcams, Härtung | –      |

## Tech-Stack

- **pnpm-Workspace** mit TypeScript (strict, ESM). Interne Pakete exportieren TS-Quellcode direkt.
- **Web** (`apps/web`): React 19, Vite, React Router, TanStack Query, Zustand, CSS Modules.
- **Server** (`apps/server`): Node, Fastify 5, Socket.IO, zod, pino, PostgreSQL mit Drizzle.
- **Geteilt** (`packages/shared`): zod-Schemas und Protokoll-Typen für Client und Server.
- **Engine** (`packages/engine`): reine, deterministische Spiellogik ohne I/O.
- **Qualität**: ESLint (typescript-eslint mit Typinformationen), Prettier, Vitest, Playwright,
  GitHub Actions.

## Loslegen

Voraussetzungen: Node.js ≥ 22 (empfohlen 24, siehe `.nvmrc`), pnpm 10 über Corepack und
Docker für die lokale Datenbank (PostgreSQL 17 inkl. Testdatenbank).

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
  server/    Fastify-API, Socket.IO, später Auth, Quizze, Medien, Spiele
  web/       React-SPA im Dinopardy-Look, Playwright-Tests unter e2e/
packages/
  shared/    zod-Schemas: Quiz-Modell, Spielkommandos, REST-Protokoll, später Ops und Import
  engine/    Spielregeln als reine Funktion reduce(state, input, ctx), Projektionen, Undo
docker/      Dockerfile, Caddyfile, Backup-Skript, Postgres-Init für die Entwicklung
docs/        Plan, Regeln des Originals, Runbook
```

## Sicherheit

- Secrets gehören ausschließlich in `.env` (nie committen, siehe `.gitignore`).
- Die originale Dinopardy-HTML-Datei kommt nicht ins Repository: Sie enthält Klartext-Passwörter
  und eine offene Firebase-Konfiguration.
