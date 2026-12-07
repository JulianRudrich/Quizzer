import { QUIZ_LIMITS, type QuizCategory, type QuizQuestion, type QuizRound } from '@quizzer/shared';
import type { CSSProperties } from 'react';
import { ArmedButton } from '../components/ArmedButton';
import { Button } from '../components/Button';
import { DraftInput } from '../components/Field';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { addCategory, addRow, removeRow, setRowPoints } from './actions';
import styles from './Board.module.css';
import { useEditor, useOthersOn } from './context';
import { categoryLabel } from './labels';
import { busyStyle, OtherDots } from './Others';

/** Media of a question (either side), as small icons on its tile. */
function mediaOf(question: QuizQuestion): { icon: string; label: string }[] {
  const sides = [question.prompt, question.answer];
  const result: { icon: string; label: string }[] = [];
  if (sides.some((side) => side.image)) result.push({ icon: '▣', label: de.editor.board.hasImage });
  if (sides.some((side) => side.clip?.kind === 'audio')) {
    result.push({ icon: '♪', label: de.editor.board.hasAudio });
  }
  if (sides.some((side) => side.clip && side.clip.kind !== 'audio')) {
    result.push({ icon: '▶', label: de.editor.board.hasVideo });
  }
  return result;
}

const isPoints = (text: string) => /^\d{1,6}$/.test(text) && Number(text) <= QUIZ_LIMITS.points;

/** The board of one round as on the game screen: categories on top, a row per points value. */
export function Board({
  round,
  selectedId,
  onSelect,
}: {
  round: QuizRound;
  selectedId: string | null;
  onSelect: (questionId: string) => void;
}) {
  const { session } = useEditor();
  const columns = round.categories.length;
  const rows = round.rowPoints.length;
  const layout = {
    gridTemplateColumns: `92px repeat(${columns}, minmax(120px, 1fr)) 44px`,
  } as CSSProperties;

  return (
    <div className={styles.scroller}>
      <div className={styles.board} role="group" aria-label={de.editor.board.label} style={layout}>
        <div className={styles.corner}>{de.editor.board.points}</div>
        {round.categories.map((category, index) => (
          <CategoryHeader key={category.id} category={category} index={index} count={columns} />
        ))}
        <button
          type="button"
          className={cx(styles.add, styles.addCategory)}
          style={{ gridColumn: columns + 2, gridRow: `1 / span ${rows + 1}` }}
          disabled={columns >= QUIZ_LIMITS.categories}
          onClick={() => session.edit(addCategory(round), { immediate: true })}
        >
          {de.editor.board.addCategory}
        </button>
        {round.rowPoints.map((points, row) => (
          <Row
            key={row}
            round={round}
            row={row}
            points={points}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        ))}
        <button
          type="button"
          className={cx(styles.add, styles.addRow)}
          style={{ gridColumn: `2 / span ${columns}`, gridRow: rows + 2 }}
          disabled={rows >= QUIZ_LIMITS.rows}
          onClick={() => session.edit(addRow(round), { immediate: true })}
        >
          {de.editor.board.addRow}
        </button>
      </div>
    </div>
  );
}

function CategoryHeader({
  category,
  index,
  count,
}: {
  category: QuizCategory;
  index: number;
  count: number;
}) {
  const { session } = useEditor();
  const others = useOthersOn({ kind: 'category', id: category.id });
  const move = (toIndex: number) =>
    session.edit({ type: 'moveCategory', categoryId: category.id, toIndex }, { immediate: true });

  return (
    <div
      className={cx(styles.category, others.length > 0 && styles.busy)}
      style={busyStyle(others)}
    >
      <input
        className={styles.categoryName}
        value={category.name}
        title={category.name}
        maxLength={QUIZ_LIMITS.name}
        placeholder={de.editor.board.categoryFallback(index + 1)}
        aria-label={de.editor.board.categoryName(index + 1)}
        onFocus={() => session.focus({ kind: 'category', id: category.id })}
        onChange={(event) =>
          session.edit({
            type: 'renameCategory',
            categoryId: category.id,
            name: event.target.value,
          })
        }
      />
      <div className={styles.tools}>
        <Button
          variant="ghost"
          size="sm"
          title={de.editor.board.moveLeft}
          aria-label={`${de.editor.board.moveLeft}: ${categoryLabel(category, index)}`}
          disabled={index === 0}
          onClick={() => move(index - 1)}
        >
          ◀
        </Button>
        <Button
          variant="ghost"
          size="sm"
          title={de.editor.board.moveRight}
          aria-label={`${de.editor.board.moveRight}: ${categoryLabel(category, index)}`}
          disabled={index === count - 1}
          onClick={() => move(index + 1)}
        >
          ▶
        </Button>
        <ArmedButton
          size="sm"
          title={de.editor.board.removeCategory}
          aria-label={`${de.editor.board.removeCategory}: ${categoryLabel(category, index)}`}
          disabled={count <= 1}
          onConfirm={() =>
            session.edit({ type: 'removeCategory', categoryId: category.id }, { immediate: true })
          }
        >
          ✕
        </ArmedButton>
      </div>
      <OtherDots users={others} className={styles.badges} />
    </div>
  );
}

function Row({
  round,
  row,
  points,
  selectedId,
  onSelect,
}: {
  round: QuizRound;
  row: number;
  points: number;
  selectedId: string | null;
  onSelect: (questionId: string) => void;
}) {
  const { session } = useEditor();
  const remove = () => {
    const op = removeRow(round, row);
    if (op) session.edit(op, { immediate: true });
  };

  return (
    <>
      <div className={styles.rowHeader}>
        <DraftInput
          className={styles.points}
          value={String(points)}
          inputMode="numeric"
          aria-label={de.editor.board.rowPoints(row + 1)}
          isValid={isPoints}
          onCommit={(text) => session.edit(setRowPoints(round, row, Number(text)))}
        />
        <ArmedButton
          size="sm"
          title={de.editor.board.removeRow}
          aria-label={`${de.editor.board.removeRow} ${row + 1}`}
          disabled={round.rowPoints.length <= 1}
          onConfirm={remove}
        >
          ✕
        </ArmedButton>
      </div>
      {round.categories.map((category, index) => {
        const question = category.questions[row];
        return question ? (
          <Tile
            key={question.id}
            question={question}
            label={de.editor.board.tile(categoryLabel(category, index), points)}
            points={points}
            selected={question.id === selectedId}
            onSelect={() => onSelect(question.id)}
          />
        ) : null;
      })}
    </>
  );
}

function Tile({
  question,
  label,
  points,
  selected,
  onSelect,
}: {
  question: QuizQuestion;
  label: string;
  points: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const others = useOthersOn({ kind: 'question', id: question.id });
  const prompt = question.prompt.text.trim();
  const media = mediaOf(question);
  const fallback = question.prompt.image
    ? de.editor.board.imageOnly
    : question.prompt.clip
      ? de.editor.board.clipOnly
      : de.editor.board.empty;
  const empty = !prompt && !question.prompt.image && !question.prompt.clip;
  return (
    <button
      type="button"
      className={cx(styles.tile, empty && styles.empty, others.length > 0 && styles.busy)}
      style={busyStyle(others)}
      aria-pressed={selected}
      aria-label={[label, ...media.map((m) => m.label)].join(', ')}
      onClick={onSelect}
    >
      <span className={styles.tilePoints}>{points}</span>
      <span className={styles.snippet}>{prompt || fallback}</span>
      {media.length > 0 && (
        <span className={styles.mediaIcons} aria-hidden="true">
          {media.map((m) => (
            <span key={m.label} title={m.label}>
              {m.icon}
            </span>
          ))}
        </span>
      )}
      {question.answer.text.trim() !== '' && (
        <span className={styles.answered} title={de.editor.board.answered}>
          ✓
        </span>
      )}
      <OtherDots users={others} className={styles.badges} />
    </button>
  );
}
