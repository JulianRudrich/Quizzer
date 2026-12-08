# Design: „Bernstein“

Dinopardy! sieht aus wie eine Spielshow bei Nacht im Dschungel. Die Bühne ist tiefes
Nachtgrün, Hauptfarbe ist leuchtender Bernstein (das fossile Harz aus der Dino-Saga), Text
steht in warmem Knochenweiß. Alle Werte stehen als CSS-Variablen in
[`apps/web/src/styles/tokens.css`](../apps/web/src/styles/tokens.css), jede Komponente hat ihr
eigenes CSS-Modul daneben.

## Farben

| Gruppe        | Variablen                                    | Wofür                                    |
| ------------- | -------------------------------------------- | ---------------------------------------- |
| Nacht         | `--night-950` … `--night-500`                | Bühne und Flächen, dunkel bis erhaben    |
| Linien        | `--line`, `--line-strong`                    | 1-px-Kanten statt harter Rahmen          |
| Knochen       | `--bone`, `--bone-dim`, `--bone-faint`       | Text: Haupttext, Nebentext, Hinweise     |
| Bernstein     | `--amber-100` … `--amber-700`, `--amber-ink` | Hauptaktion, Punkte, wer dran ist, Fokus |
| Verläufe      | `--amber-gradient`, `--amber-button`         | Zahlen und Logo bzw. goldene Knöpfe      |
| Farn / Lava   | `--fern-*`, `--lava-*`                       | richtig / falsch, verbunden / getrennt   |
| Spielerfarben | `PLAYER_COLORS` in `packages/shared`         | Licht, Ring und Punkt eines Spielers     |

## Schrift

- **Bricolage Grotesque** (variabel in Gewicht, optischer Größe und Breite) für Logo,
  Überschriften, Kategorien und Punkte. Zahlen laufen schmal (`font-stretch` 80–88 %) und mit
  Tabellenziffern, damit Punktestände nicht springen.
- **Inter** (variabel) für Bedienelemente und Fließtext.
- Beide sind über `@fontsource-variable` selbst gehostet. Beim Start wartet die App bis zu
  1,5 s auf die Schriften, damit nichts in einer Ersatzschrift aufblitzt (`styles/fonts.ts`).

## Motive

- **T-Rex-Kopf** als Logo und Favicon (`components/Logo.tsx`, `public/favicon.svg`).
- **Spielbrett:** Kategorien als Leuchtschilder mit Bernsteinkante, Felder als Glaskacheln mit
  Bernstein-Zahlen. Gespielte Felder sinken ein und tragen einen Fossil-Fußabdruck
  (`public/footprint.svg` als Maske).
- **Podeste:** Jede Spielerkarte ist eine 4:3-Bühne (Platz für die Webcam ab M11) im Licht der
  Spielerfarbe, der Punktestand steht auf einer Platte darunter. Wer dran ist, steht im
  Bernstein-Spotlight und trägt die Plakette „Ist dran“.
- **Buzzer:** roter Arcade-Knopf in einer Fassung, die pulsiert, sobald gebuzzert werden darf.
  Erscheint er, rücken Bilder sofort zusammen (ohne Animation), damit er nicht wandert.
- **Clip-Konsole:** dunkle Mulde unter dem Bild mit Zustandsplakette (bereit, läuft, pausiert),
  Fortschrittsbalken und, solange Ton läuft, vier hüpfenden Balken. Hosts bekommen einen runden
  Bernstein-Knopf für Abspielen/Pause, „Von vorn“, einen Schieber und die Plakette „2/3 bereit“.
- **Bild in Stufen:** Die Stufen blenden ineinander über, eine Plakette mit Punkten zeigt
  „2/4“. Hosts sehen das ganze Bild klein im Eck und darunter die Knöpfe „Eine Stufe zurück“,
  „Schärfer“/„Feiner“ und „Ganz zeigen“. Im Editor stehen alle Stufen als Filmstreifen
  nebeneinander, die letzte mit Bernsteinrand („ganz“).
- **YouTube-Clip:** Der Player liegt in einem 16:9-Rahmen unter einer Abdeckung aus Nachtgrün
  mit feinen Diagonalen und einem Bernstein-Ring (▶, bei „nur Ton“ ♪, der beim Abspielen
  pulsiert). Läuft das Video, wird die Abdeckung durchsichtig, nur ein schwarzes Band oben
  bleibt. Fehler färben Ring und Plakette Lava, darunter steht in einer Lava-Box, was los ist.
  Im Editor zeigt die Vorschau YouTubes Vorschaubild mit rundem Bernstein-Knopf.
- **Fragedialog:** oben links der Ton (Lautstärke, Soundeffekte), oben rechts für Hosts das
  Schließen. Ab 960 px Breite steht das Host-Pult rechts neben der Bühne.
- **Lobby und Finale:** Der Beitrittscode steht als Buchstaben-Kacheln da. Die Siegerehrung
  hat einen Strahlenkranz, Konfetti und Rang-Plaketten in Gold, Silber und Bronze.
- **Import:** drei Schritte als Karten mit Bernstein-Nummer (erledigt: Farn-Haken), eine
  gestrichelte Ablagefläche für die Datei, die Vorschau als Mini-Brett (gestrichelt = leeres
  Feld, Symbole für Bild und MP3). Hinweise stehen in Bernstein, Fehler in Lava.
- **Leaderboard:** Wer vorne liegt, steht im Bernstein-Spotlight (Avatar mit Ring, Name in
  Gold). Die Rangliste besteht aus Pillen mit Rang-Plaketten in Gold, Silber und Bronze, die
  eigene Zeile ist warm hinterlegt. Auf Telefonen bleibt nur die Spalte Siege; Abende und
  Punkte stehen dann unter dem Namen.
- **Vergangene Abende:** Jeder Abend ist ein Kalenderblatt (Wochentag auf Bernsteinband, darunter
  der Tag) mit Quiz, Host und den Siegern hinter einem Pokal. Monate trennen Überschriften mit
  Linie.
- **Spielbericht:** Siegerbox mit Pokal neben dem Endstand (Farbpunkt je Spieler oder Team). Pro
  Runde das Brett am Ende: Farn mit ✓ = richtig beantwortet, Lava mit ✗ = niemand lag richtig,
  gestrichelt = nicht gespielt. Darunter die Fragen als Karten (Frage | Antwort, die Antwort mit
  Bernsteinkante), wer geantwortet hat als Chips mit ✓/✗ und Punkten.
- **Präsentation:** die Bühne ohne Seitenrand, randvoll im Fenster. Der Kopf ist schmal: Logo,
  ein Strich, Quiz und Runde, rechts eine Bernstein-Pille „Mitspielen“ mit der Adresse, der Code
  in Display-Schrift. In der Lobby stehen die Code-Kacheln groß und immer in einer Reihe (Größe
  aus Container-Einheiten), darunter die Adresse zum Abtippen. Spielerkarten, Frage und Antwort
  sind größer gesetzt, Videos füllen den Dialog in 16 : 9. Vor dem Start liegt eine Karte im
  Bernstein-Spotlight über der Bühne (T-Rex, Quiztitel, „Mit Ton“ in Gold, „Ohne Ton“ als
  Ghost, Tasten als `kbd`). Ton und Vollbild sitzen in einer Glas-Pille oben rechts, die mit dem
  Mauszeiger verschwindet, wenn die Maus ruht; eingeschaltet sind sie Bernstein.
- **Bühnenlicht:** kühles Licht von oben und feines Korn (`public/grain.svg`) im Hintergrund.

## Bausteine

| Baustein    | Varianten und Regeln                                                                                                                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`    | Pillen. `gold` für die Hauptaktion (eine pro Ansicht), `ghost` für alles andere, `ok`/`bad` zum Bewerten, `discord` für den Login, `size="sm"` für Werkzeuge. Deaktiviert neutral grau statt verblasster Farbe. |
| `Card`      | Fläche `--surface`, 1-px-Linie, Radius `--r-xl`                                                                                                                                                                 |
| `Field`     | dunkle Mulde (`--field-*`), Bernstein-Fokusring                                                                                                                                                                 |
| `RankBadge` | runde Rang-Plakette: Gold, Silber, Bronze für die ersten drei, sonst dunkel. Größe per `size` oder `--rank-size` der Umgebung.                                                                                  |
| Radien      | `--r-sm` 9 px, `--r-md` 13 px, `--r-lg` 18 px, `--r-xl` 26 px, Pillen 999 px                                                                                                                                    |

## Regeln

- **Bernstein ist das Highlight:** Hauptaktion, Punkte, wer dran ist, Tastaturfokus. Keine
  großen Bernsteinflächen und kein Bernstein-Fließtext.
- **Spielerfarben nur als Akzent** (Licht, Ring, Punkt), Namen bleiben in Knochenweiß.
- **Farbe nie allein:** Zustände tragen zusätzlich Text, Form oder Position („Ist dran“,
  ✓/✗, Minus vor negativen Punkten). Farn und Lava unterscheiden sich auch in der Helligkeit.
- **Kontrast:** Text hält auf seiner Fläche mindestens 4,5 : 1 ein (WCAG AA), auch der
  schwächste Ton `--bone-faint` auf den Glaskacheln.
- **Bewegung** nur mit Zweck (Aufdecken, Ankommen in der Lobby, Buzzer scharf).
  `prefers-reduced-motion` schaltet Animationen ab.
- **Logo:** Seiten setzen seine Größe selbst; die Vorgabe im Logo steht in `:where()` und hat
  damit keine Spezifität, egal in welcher Reihenfolge die Stylesheets laden. Im Kopf der Seite
  richtet sich die Größe nach dem freien Platz (Container-Einheiten): Der Name bricht nie um,
  auf schmalen Bildschirmen entfällt der Anzeigename neben dem Avatar.
- **Bildschirme:** Ab 900 × 560 px passt das Spiel ohne Scrollen auf den Bildschirm
  (Klasse `.fit`). Auf Telefonen scrollt das Brett notfalls seitlich, die Podeste stehen in
  Dreierreihen.
