# Architektur

Überblick über die Bausteine, die über mehrere Pakete hinweg zusammenspielen. Der
vollständige Plan steht in [`plan.md`](plan.md).

## Quiz-Dokument (`packages/shared/src/quiz`)

Ein Quiz ist ein JSON-Dokument (`QuizDoc`, zod-Schema in `schema.ts`), das immer als Ganzes
gelesen wird: Einstellungen plus 1–5 Runden aus Kategorien × Zeilen. Frage- und Antwortseite
sind gleich aufgebaut (Text, optional Bild und Clip). Alle IDs sind dokumentweit eindeutig,
damit die Engine jede Frage allein über ihre ID findet. `createDinopardyTemplate()` liefert
das klassische Format (2 Runden à 6 × 4, Punkte 200–500 bzw. 400–1000).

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
