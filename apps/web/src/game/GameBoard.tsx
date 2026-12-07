import type { CSSProperties } from 'react';
import { de } from '../i18n/de';
import { useBusy, useGame, useView } from './context';
import styles from './GameBoard.module.css';

/** The board of the current round; hosts open questions from here. */
export function GameBoard() {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  const round = view.role === 'host' ? view.rounds[view.roundIndex] : undefined;
  const canOpen = view.role === 'host' && view.question === null && !pending;
  const rows = Math.max(0, ...view.board.map((category) => category.tiles.length));
  const grid = {
    gridTemplateColumns: `repeat(${view.board.length}, minmax(0, 1fr))`,
    gridTemplateRows: `minmax(64px, auto) repeat(${rows}, minmax(0, 1fr))`,
    '--columns': view.board.length,
  } as CSSProperties;

  return (
    <section className={styles.scroller} aria-label={de.game.board.label}>
      <div className={styles.board} style={grid}>
        {view.board.map((category, c) => {
          const name = category.name.trim() || de.editor.board.categoryFallback(c + 1);
          return [
            <div key={`category-${c}`} className={styles.category} style={{ gridColumn: c + 1 }}>
              {name}
            </div>,
            ...category.tiles.map((tile, r) => {
              const questionId = round?.categories[c]?.tiles[r]?.questionId;
              return (
                <button
                  key={`tile-${c}-${r}`}
                  type="button"
                  className={styles.tile}
                  style={{ gridColumn: c + 1, gridRow: r + 2 }}
                  data-used={tile.used || undefined}
                  disabled={!canOpen || tile.used || questionId === undefined}
                  aria-label={
                    tile.used
                      ? de.game.board.used(name, tile.points)
                      : de.game.board.tile(name, tile.points)
                  }
                  onClick={() => {
                    if (questionId) void session.send({ type: 'openTile', questionId });
                  }}
                >
                  {!tile.used && <span className={styles.points}>{tile.points}</span>}
                </button>
              );
            }),
          ];
        })}
      </div>
    </section>
  );
}
