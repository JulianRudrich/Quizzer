# Quizzer

**Dinopardy!** als richtige Multi-User-Web-App: Jeder im Discord-Server baut eigene
Jeopardy-artige Quizze, und an jedem Abend hostet ein anderer sein Quiz live im
Voice-Channel. Gespielt wird im Browser mit Buzzer, Timer, Medien, Teams und Leaderboard.

Der vollständige Plan steht in [`docs/plan.md`](docs/plan.md), die Regeln des ursprünglichen
Spiels in [`docs/legacy-rules.md`](docs/legacy-rules.md).

## Stand

| Meilenstein | Inhalt                                                                            | Status |
| ----------- | --------------------------------------------------------------------------------- | ------ |
| M0          | Fundament: Monorepo, TypeScript, Lint, Tests, CI, Server- und Web-Skelett         | ✅     |
| M1          | Discord-Login mit Server-Prüfung, Sessions, Deploy-Skelett                        | ⏳     |
| M2          | Spiel-Engine (Einzel + Team)                                                      | –      |
| M3          | Quiz-Editor mit Co-Autoren                                                        | –      |
| M4          | Live-Spiel (erster echter Abend)                                                  | –      |
| M5–M12      | Teams-UI, Medien, Sync-Wiedergabe, Import, Statistiken, YouTube, Webcams, Härtung | –      |

## Tech-Stack

- **pnpm-Workspace** mit TypeScript (strict, ESM). Interne Pakete exportieren TS-Quellcode direkt.
- **Web** (`apps/web`): React 19, Vite, React Router, TanStack Query, Zustand, CSS Modules.
- **Server** (`apps/server`): Node, Fastify 5, Socket.IO, zod, pino, später PostgreSQL mit Drizzle.
- **Geteilt** (`packages/shared`): zod-Schemas und Protokoll-Typen für Client und Server.
- **Engine** (`packages/engine`): reine, deterministische Spiellogik ohne I/O.
- **Qualität**: ESLint (typescript-eslint mit Typinformationen), Prettier, Vitest, Playwright,
  GitHub Actions.

## Loslegen

Voraussetzungen: Node.js ≥ 22 (empfohlen 24, siehe `.nvmrc`), pnpm 10 über Corepack und
Docker für die lokale Datenbank (ab M1).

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
Origin.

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

Produktion lokal ausprobieren: Nach `pnpm build` liefert der Server die gebaute SPA selbst aus.

```bash
WEB_DIST_DIR=apps/web/dist NODE_ENV=production node apps/server/dist/main.js
```

## Struktur

```
apps/
  server/    Fastify-API, Socket.IO, später Auth, Quizze, Medien, Spiele
  web/       React-SPA im Dinopardy-Look, Playwright-Tests unter e2e/
packages/
  shared/    zod-Schemas, Protokoll, später Quiz-Modell, Ops und Import
  engine/    Spielregeln als reine Funktion reduce(state, input, ctx)
docker/      Container-Konfiguration (Postgres-Init, später Dockerfile, Caddy, coturn)
docs/        Plan und Regeln des Originals
```

## Sicherheit

- Secrets gehören ausschließlich in `.env` (nie committen, siehe `.gitignore`).
- Die originale Dinopardy-HTML-Datei kommt nicht ins Repository: Sie enthält Klartext-Passwörter
  und eine offene Firebase-Konfiguration.
