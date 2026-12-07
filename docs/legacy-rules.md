# Regeln des alten Dinopardy (Referenz)

Dieses Dokument hält fest, wie das ursprüngliche Dinopardy (eine einzelne HTML-Datei mit
Vanilla JS und Firebase Realtime DB) funktioniert. Es ist die fachliche Grundlage für
`packages/engine` und den Import (`packages/shared/src/import`).

Die Originaldatei liegt **bewusst nicht** im Repository: Sie enthält Klartext-Passwörter und
eine Firebase-Konfiguration. Zeilenangaben („Alt Z. …“) beziehen sich auf diese Datei.

## Rollen

- **Gamemaster** (ein fester Account): wählt Felder, bewertet Antworten, startet Timer, deckt
  Antworten auf, wechselt das Board, löst die Siegerehrung aus. Sein Browser ist faktisch der
  Server: Er hält den Spielstand und veröffentlicht ihn über Firebase.
- **Spieler** (bis zu 6, Alt Z. 1030): sehen Board, offene Frage und Punkte, können buzzern.
  Antworten werden mündlich im Discord-Voice-Channel gegeben.

## Spielfeld

- Zwei Boards mit je 6 Kategorien × 4 Fragen.
- Basispunkte `[200, 300, 400, 500]`, Board 2 verdoppelt sie (`MULT = [1, 2]`, Alt Z. 464–465).
- Leere Kategorienamen werden als „Kategorie N“ angezeigt (Alt Z. 498).
- Standard-Kategorien: Board 1 „Geschichte, Geografie, Wissenschaft, Film & TV, Musik, Sport“,
  Board 2 „Allgemeinwissen, Natur, Technik, Kunst, Essen, Reisen“.
- Gespielte Felder werden ausgegraut und sind nicht mehr wählbar.

## Zugreihenfolge

- **Startspieler zufällig**, solange in diesem Board noch keine Frage beendet wurde
  (`answered == 0`), also bei Spielbeginn und nach jedem Board-Wechsel (Alt Z. 617–658).
- Danach **strikt reihum** ab dem aktuellen Zuginhaber (`pickAfter`, Alt Z. 617–624).
- **Verdrängt (displaced):** Verlässt der Zuginhaber das Spiel, geht der Zug an den Nächsten.
  Kommt er zurück, bevor jemand ein neues Feld geöffnet hat, ist er wieder dran
  (Alt Z. 626–653).
- Läuft gerade eine Frage, wird die Reihenfolge erst danach angepasst (Alt Z. 629).

## Ablauf einer Frage

1. **Feld öffnen** (Gamemaster): Phase `answer`, der Zuginhaber ist dran (`by = turn`) und gilt
   als „hat es versucht“ (Alt Z. 820–847).
2. **Antwort-Timer** (optional, Gamemaster startet ihn): 30 s. Bei Ablauf wird die Frage nur
   als „Zeit abgelaufen“ markiert, der Gamemaster bestätigt mit ✗ (Alt Z. 807–819, 755–766).
3. **Richtig** (Alt Z. 883–888): +Punktwert, nach einem Buzz nur +½ Punktwert. Frage beendet.
4. **Falsch** (Alt Z. 889–904): −½ Punktwert, nach einem Buzz −¼ Punktwert. Hat noch jemand
   nicht versucht, öffnet sich das **Buzzer-Fenster** (30 s), sonst ist die Frage beendet.
5. **Buzzer** (Alt Z. 905–927): Alle, die es noch nicht versucht haben, können buzzern. Der
   früheste Buzz gewinnt (Phase `taken`). Im Original zählte die **Uhr des Spielers**
   (`Date.now()` im Client), was manipulierbar und ungenau war.
6. Auch nach einer Fehlantwort per Buzz geht es mit einem neuen Buzzer-Fenster weiter, bis alle
   es versucht haben.
7. **Buzzer-Fenster abgelaufen** oder **„Buzzer überspringen“**: Frage beendet (Alt Z. 755–766, 964).
8. **Schließen ohne Fehlantwort**: Das Feld bleibt offen, der Zug bleibt unverändert
   (Alt Z. 871–882). Gab es schon eine Fehlantwort, gilt Schließen als Beenden.
9. **Aufdecken**: Der Gamemaster zeigt allen die Antwort; die Frage wird klein, die Antwort
   groß dargestellt (Alt Z. 956).

### Beenden einer Frage (Alt Z. 849–869)

- Feld gilt als gespielt.
- Alle anwesenden Spieler werden als Teilnehmer des Spiels vermerkt (`parts`).
- `answered++`, `displaced` wird geleert, der Zug geht an den Nächsten.
- Sind alle Felder beider Boards gespielt, startet die Siegerehrung automatisch.

### Punkte

| Ereignis              | Faktor            |
| --------------------- | ----------------- |
| Richtig (eigener Zug) | +1 × Punktwert    |
| Falsch (eigener Zug)  | −0,5 × Punktwert  |
| Richtig nach Buzz     | +0,5 × Punktwert  |
| Falsch nach Buzz      | −0,25 × Punktwert |

Punkte bleiben pro Account erhalten, auch wenn jemand kurz das Spiel verlässt.

## Board-Wechsel (Alt Z. 1932–1958)

- Nur ohne offene Frage, mit „Sicher? Nochmal klicken“-Bestätigung.
- Punkte bleiben, `answered = 0`, der Startspieler wird neu ausgelost.

## Siegerehrung (Alt Z. 1301–1314)

- Rangliste aller Teilnehmer nach Punkten.
- **Sieger** sind alle mit dem Bestwert, aber nur wenn mindestens 2 Spieler gezählt wurden und
  der Bestwert > 0 ist.
- Kann auch manuell vom Gamemaster ausgelöst werden. Konfetti, respektiert
  `prefers-reduced-motion`.

## Spiel zurücksetzen und Leaderboard (Alt Z. 1263–1300, 1898–1918)

- „Spiel zurücksetzen“ wertet das Spiel: Jeder Teilnehmer bekommt +1 Spiel, Sieger +1 Sieg.
  Danach Board 1, alle Felder frei, Punkte auf 0.
- Leaderboard auf der Login-Seite, sortiert nach Siegen, dann Spielen, dann Name.
- „Leaderboard leeren“ löscht alles (entfällt in der neuen App).

## Anwesenheit (Alt Z. 1260, 1389–1400)

- Herzschlag alle 10 s, wer 35 s lang keinen sendet, gilt als weg.
- Spielerreihenfolge ergab sich aus der Firebase-Sortierung und war damit faktisch alphabetisch.

## Medien

- **Bilder** pro Frage als Data-URL in `localStorage` (an Spieler nur bis ~240 KB, Alt Z. 841).
- **MP3** pro Frage (max. 3 MB) in IndexedDB beim Gamemaster. Beim Öffnen der Frage wurde die
  Datei als Base64 über Firebase an alle verteilt. Der Gamemaster steuerte Play/Pause/Neustart,
  die Spieler hörten synchron mit eigener Lautstärke (in `localStorage` gespeichert).
- Ein Stille-Clip beim Anmelden schaltet Autoplay frei (Alt Z. 665).
- Antworttext optional pro Frage, nur der Gamemaster sieht ihn bis zum Aufdecken.

## Gespeicherte Formate (für den Import)

| Ort                       | Schlüssel           | Inhalt                                                                                                                                                         |
| ------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `localStorage`            | `quiz-board-data`   | `{ boards: [{ cats: string[6], q: {key: text}, a: {key: text}, aud: {key: {name, size}} }, …] }`. Älteres Format: `{ cats: string[6], q: {…} }` (nur Board 1). |
| `localStorage`            | `quiz-board-images` | `{ boards: [{key: dataURL}, …] }`. Älteres Format: flache Map `{key: dataURL}` (nur Board 1).                                                                  |
| IndexedDB `quiz-board` v1 | Store `audio`       | Blob unter dem Schlüssel `"${board}:${key}"` (Alt Z. 1845)                                                                                                     |
| `localStorage`            | `quiz-board-game`   | laufender Spielstand (wird nicht importiert)                                                                                                                   |

Dabei ist `key = "${spalte}-${basispunkte}"`, also z. B. `"3-400"` für Spalte 4, dritte Zeile.
Die Basispunkte sind auch auf Board 2 die einfachen Werte `[200, 300, 400, 500]`. Ein Board
lädt das Original nur, wenn es genau 6 Kategorien hat.

Das Export-Skript (`tools/legacy-export/export-snippet.js`) liest genau diese drei Quellen; wie
sie ins neue Format kommen, steht in [`architecture.md`](architecture.md#import-des-alten-dinopardy).

## Bekannte Schwächen des Originals

Diese Punkte behebt die neue App bewusst:

- Passwörter im Klartext im Client, Firebase-DB ohne Auth beschreibbar.
- Buzzer-Reihenfolge nach Client-Uhr statt nach Ankunft am Server.
- Der Browser des Gamemasters ist der Server: Schließt er den Tab, steht das Spiel.
- Spieler bekamen den Original-Dateinamen des MP3 (`aud.name`, Alt Z. 839) und damit oft die
  Lösung.
- Bei offener Frage konnte ein Rejoin den Startspieler neu auslosen (Alt Z. 629–650).
- Genau ein Quiz pro Gamemaster-Browser, nicht teilbar, keine Historie.

## Bewusste Abweichungen in `packages/engine`

Die Engine übernimmt die Regeln oben. Wo sie davon abweicht, ist das Absicht:

| Thema                      | Original                                                         | Neu                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Buzzer-Reihenfolge         | Uhr des Spielers                                                 | Ankunft am Server; jeder Buzz nennt sein Buzzer-Fenster, ein verspäteter Buzz landet nie im nächsten                                 |
| Startspieler               | Neu ausgelost bei jeder Änderung der Spielerliste (`answered=0`) | Ausgelost beim Spielstart (Lobby) und beim Rundenwechsel; neu nur, wenn der Zuginhaber geht, solange in der Runde nichts beendet ist |
| Offene Frage               | Rejoin konnte den Startspieler neu auslosen (Alt Z. 629–650)     | Bei offener Frage ändert sich der Zug nie, angepasst wird erst danach                                                                |
| Sitzreihenfolge            | faktisch alphabetisch (Firebase-Sortierung)                      | Beitrittsreihenfolge, in der Lobby vom Host änderbar                                                                                 |
| Anwesenheit                | 35 s ohne Herzschlag                                             | Socket-Verbindung; nach einem Abbruch 15 s Gnadenfrist („verbindet …“), nach einem Server-Neustart für alle neu                      |
| Niemand mehr da            | Zug blieb beim abwesenden Spieler hängen                         | kein Zug; wer zuerst zurückkommt, ist als Nächster nach dem verdrängten Zuginhaber dran                                              |
| Spiel beenden              | „Spiel zurücksetzen“ wertet immer                                | Host entscheidet, ob gewertet wird; ohne beendete Frage gilt das Spiel als abgebrochen                                               |
| Offene Frage bei Spielende | –                                                                | zählt als gespielt, wenn es schon eine Fehlantwort gab (wie beim Schließen)                                                          |
| Format und Punkte          | 2 Boards à 6 × 4, feste Faktoren                                 | 1–5 Runden, je 1–8 Kategorien × 1–8 Zeilen, Faktoren und Timer pro Quiz einstellbar, optional „wer richtig antwortet, wählt“         |
| Team-Modus                 | –                                                                | Teams sind Contestants: gleiche Regeln, jedes Mitglied kann für sein Team buzzern, jedes Team einmal pro Frage                       |
