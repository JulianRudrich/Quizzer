import type { UndoLabel } from '@quizzer/engine';
import { de } from '../i18n/de';

const MINUS = '−';

/** Points with a real minus sign, e.g. "−50". */
export function formatPoints(points: number): string {
  return points < 0 ? `${MINUS}${Math.abs(points)}` : String(points);
}

/** A change of points with its sign, e.g. "+100" or "−50". */
export function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : formatPoints(delta);
}

/** Where to join a game, as people type it: "dinopardy.example/play/K7QM2X". */
export function joinAddress(code: string): string {
  return `${window.location.host}/play/${code}`;
}

export function roundName(name: string, index: number): string {
  return name.trim() || de.game.round(index + 1);
}

/** What the undo button takes back, e.g. "Ben falsch (−50)". */
export function undoText(label: UndoLabel): string {
  const t = de.game.undo;
  switch (label.kind) {
    case 'openTile':
      return t.openTile(
        label.categoryName.trim() || de.editor.board.categoryFallback(label.categoryIndex + 1),
        label.points,
      );
    case 'judge':
      return t.judge(label.name ?? t.nobody, label.correct, formatDelta(label.delta));
    case 'buzz':
      return t.buzz(label.name);
    case 'skipBuzzer':
      return t.skipBuzzer;
    case 'timeUp':
      return t.timeUp;
    case 'closeQuestion':
      return t.closeQuestion;
    case 'switchRound':
      return t.switchRound(roundName(label.roundName, label.roundIndex));
    case 'setTurn':
      return t.setTurn(label.name);
    case 'adjustScore':
      return t.adjustScore(label.name, formatDelta(label.delta));
  }
}
