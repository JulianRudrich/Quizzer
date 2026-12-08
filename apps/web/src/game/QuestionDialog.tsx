import type { GameView, ViewQuestion, ViewSide } from '@quizzer/engine';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Button } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { useBusy, useGame, useServerNow, useView } from './context';
import { formatDelta } from './format';
import { UndoButton } from './HostBar';
import styles from './QuestionDialog.module.css';
import { QuestionMedia } from './QuestionMedia';
import { SoundControl } from './SoundControl';
import { ClipName } from './SyncedClip';

function contestantName(view: GameView, contestantId: string | null): string {
  return view.contestants.find((c) => c.id === contestantId)?.name ?? '';
}

function playerName(view: GameView, playerId: string | null): string {
  return view.players.find((p) => p.id === playerId)?.name ?? '';
}

/** Who answered: the player, in team mode with their team ("Dora (Team Blau)"). */
function answererName(view: GameView, contestantId: string | null, playerId: string | null) {
  const player = playerName(view, playerId);
  const contestant = contestantName(view, contestantId);
  if (view.mode === 'teams' && player && contestant) return `${player} (${contestant})`;
  return player || contestant;
}

/** A side's text; sides with only an image or a clip need no "(ohne Text)". */
function sideText(side: ViewSide): string {
  const text = side.text.trim();
  if (text) return text;
  return side.image || side.clip ? '' : de.game.question.empty;
}

function promptText(question: ViewQuestion): string {
  return sideText(question.prompt);
}

/** Whether a side shows a picture (an image, or a video with its picture). */
function hasPicture(side: ViewSide | null): boolean {
  if (!side) return false;
  return side.image !== null || (side.clip?.kind === 'video' && !side.clip.hideVideo);
}

function statusText(view: GameView, question: ViewQuestion): string {
  const t = de.game.question;
  if (question.answerTimer?.expired) return view.role === 'host' ? t.timeUpHost : t.timeUp;
  if (question.phase === 'buzz') return t.buzzOpen;
  if (question.phase === 'taken') {
    const player = playerName(view, question.buzzedBy);
    const contestant = contestantName(view, question.by);
    if (view.mode === 'teams' && player && contestant) return t.buzzedFor(player, contestant);
    return t.buzzed(player || contestant);
  }
  return question.by ? t.turnOf(contestantName(view, question.by)) : t.nobody;
}

/** The answer as only hosts see it before the reveal: text, a small image, the clip named. */
function AnswerPreview({ side }: { side: ViewSide }) {
  const t = de.game.question;
  return (
    <div className={styles.hostAnswer}>
      <div className={styles.hostAnswerText}>
        <span className={styles.hostLabel}>{t.hostAnswer}</span>
        {sideText(side)}
        {side.clip && (
          <span className={styles.hostClip}>
            <ClipName clip={side.clip} /> {t.clipWithAnswer}
          </span>
        )}
      </div>
      {side.image && <img className={styles.hostImage} src={side.image.url} alt={t.answerImage} />}
    </div>
  );
}

/** The running countdown: the answer timer, or the buzzer window. */
function TimerBar({ question }: { question: ViewQuestion }) {
  const timer =
    question.phase === 'buzz'
      ? question.buzzWindow
      : question.answerTimer && !question.answerTimer.expired
        ? question.answerTimer
        : null;
  const now = useServerNow(timer !== null);
  if (!timer) return null;
  const left = Math.max(0, timer.endsAt - now);
  const fraction = timer.durationMs > 0 ? Math.min(1, left / timer.durationMs) : 0;
  return (
    <div
      className={styles.bar}
      role="progressbar"
      aria-label={de.game.question.timeLeft}
      aria-valuemin={0}
      aria-valuemax={Math.round(timer.durationMs / 1000)}
      aria-valuenow={Math.ceil(left / 1000)}
      data-low={fraction < 0.25 || undefined}
    >
      <div className={styles.barFill} style={{ width: `${fraction * 100}%` }} />
    </div>
  );
}

/** The open question, for everyone; hosts judge and control it from here. */
export function QuestionDialog() {
  const { presenting } = useGame();
  const view = useView();
  const dialog = useRef<HTMLElement>(null);
  // Focus moves into the dialog when it opens (the board behind it is inert).
  useEffect(() => dialog.current?.focus(), []);
  const question = view.question;
  if (!question) return null;
  const host = view.role === 'host';
  const answer = question.answer;
  const hostAnswer = host && view.question ? view.question.answer : null;
  const revealed = question.revealed && answer !== null;
  // Pictures of question and answer side by side, so that both fit on the screen.
  const paired = revealed && hasPicture(question.prompt) && hasPicture(answer);
  const category =
    question.categoryName.trim() || de.editor.board.categoryFallback(question.categoryIndex + 1);

  return (
    <div className={styles.backdrop}>
      <section
        ref={dialog}
        className={cx(
          styles.dialog,
          host && styles.host,
          revealed && styles.revealed,
          presenting && styles.presenting,
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby="question-meta"
        tabIndex={-1}
      >
        <TimerBar question={question} />
        {/* The presentation has its own sound switch. */}
        {!presenting && (
          <div className={styles.sound}>
            <SoundControl compact />
          </div>
        )}
        {/* What everyone sees; one stable tree before and after the reveal, so that a
            playing clip keeps playing. */}
        <div className={styles.show}>
          <p className={styles.meta} id="question-meta">
            {de.game.question.meta(category, question.points)}
          </p>
          {promptText(question) && <p className={styles.prompt}>{promptText(question)}</p>}
          <div className={cx(styles.stage, paired && styles.paired)}>
            <QuestionMedia
              side={question.prompt}
              slot="prompt"
              imageLabel={de.game.question.promptImage}
              className={styles.promptMedia}
            />
            {revealed && sideText(answer) && (
              <p className={styles.answer} aria-label={de.game.question.answer}>
                {sideText(answer)}
              </p>
            )}
            {revealed && (
              <QuestionMedia
                side={answer}
                slot="answer"
                imageLabel={de.game.question.answerImage}
                className={styles.answerMedia}
              />
            )}
          </div>
          <SoundBlocked />
          {!host && <Progress />}
          {!host && <Buzzer />}
        </div>
        {/* The host's desk: the answer before the reveal, judging and the tools. On wide
            screens it stands next to the stage. */}
        {host && (
          <div className={styles.desk}>
            {!revealed && hostAnswer && <AnswerPreview side={hostAnswer} />}
            <Progress />
            <HostControls />
          </div>
        )}
      </section>
    </div>
  );
}

/** The browser refused to play a clip: one click on the page lets it. */
function SoundBlocked() {
  const { pool } = useGame();
  const blocked = useStore(pool.status, (status) => status.blocked);
  if (!blocked) return null;
  return (
    <div className={styles.soundBlocked} role="alert">
      <span>{de.game.question.soundBlocked}</span>
      <Button variant="gold" size="sm" onClick={() => pool.resume()}>
        {de.game.question.soundOn}
      </Button>
    </div>
  );
}

/** Whose turn it is or who buzzed, and the answers given so far. */
function Progress() {
  const view = useView();
  if (!view.question) return null;
  return (
    <>
      <p className={styles.status} role="status">
        {statusText(view, view.question)}
      </p>
      <Attempts />
    </>
  );
}

function Attempts() {
  const view = useView();
  const attempts = view.question?.attempts ?? [];
  if (attempts.length === 0) return null;
  return (
    <ul className={styles.attempts}>
      {attempts.map((attempt, index) => (
        <li key={index} className={attempt.correct ? styles.right : styles.wrong}>
          {de.game.question.attempt(
            answererName(view, attempt.contestantId, attempt.playerId),
            attempt.correct,
            formatDelta(attempt.delta),
          )}
        </li>
      ))}
    </ul>
  );
}

function Buzzer() {
  const { session } = useGame();
  const view = useView();
  const windowId = view.question?.buzzWindow?.id ?? null;
  const canBuzz = view.role !== 'host' && view.you?.canBuzz === true && windowId !== null;
  const busy = useBusy();
  const [pressed, setPressed] = useState<number | null>(null);
  const waiting = pressed !== null && pressed === windowId;

  const buzz = () => {
    if (!canBuzz || waiting || busy || windowId === null) return;
    setPressed(windowId);
    // Refused: someone was faster (the next view hides the buzzer) or the network failed.
    void session.send({ type: 'buzz', windowId }).then((ok) => ok || setPressed(null));
  };

  // The space bar buzzes too (unless typing or on another button).
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.code !== 'Space' || event.repeat) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('input, textarea, select, button, [contenteditable]')
    ) {
      return;
    }
    event.preventDefault();
    buzz();
  });

  useEffect(() => {
    if (!canBuzz) return;
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [canBuzz]);

  if (!canBuzz && !waiting) return null;
  return (
    <>
      <div className={cx(styles.socket, !waiting && !busy && styles.armed)}>
        <button type="button" className={styles.buzzer} disabled={waiting || busy} onClick={buzz}>
          {waiting ? de.game.question.buzzing : de.game.question.buzzer}
        </button>
      </div>
      {!waiting && <p className={styles.spaceHint}>{de.game.question.spaceHint}</p>}
    </>
  );
}

function HostControls() {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  if (view.role !== 'host' || !view.question) return null;
  const question = view.question;
  const buzzing = question.phase === 'buzz';
  const expired = question.answerTimer?.expired === true;
  const t = de.game.question;

  return (
    <>
      <div className={styles.actions}>
        <Button
          variant="ok"
          className={styles.judge}
          disabled={buzzing || pending}
          onClick={() => void session.send({ type: 'judge', correct: true })}
          aria-label={t.right}
        >
          ✓ {t.right}
        </Button>
        <Button
          variant="bad"
          className={cx(styles.judge, expired && styles.pulse)}
          disabled={buzzing || pending}
          onClick={() => void session.send({ type: 'judge', correct: false })}
          aria-label={t.wrong}
        >
          ✗ {t.wrong}
        </Button>
      </div>
      <div className={styles.tools}>
        {!buzzing && view.answerTimerSec > 0 && (
          <Button
            variant="ghost"
            disabled={question.answerTimer !== null || pending}
            onClick={() => void session.send({ type: 'startAnswerTimer' })}
          >
            {t.timer(view.answerTimerSec)}
          </Button>
        )}
        {!question.revealed && (
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => void session.send({ type: 'reveal' })}
          >
            {t.reveal}
          </Button>
        )}
        {buzzing && (
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => void session.send({ type: 'skipBuzzer' })}
          >
            {t.skip}
          </Button>
        )}
      </div>
      {/* The host bar is behind the dialog: undo is needed here too (a buzz, a judgement). */}
      {view.undo && (
        <div className={styles.undo}>
          <UndoButton className={styles.undoButton} />
        </div>
      )}
      {question.hostNotes.trim() !== '' && (
        <p className={styles.notes}>
          <span className={styles.hostLabel}>{t.notes}</span>
          {question.hostNotes}
        </p>
      )}
      <button
        type="button"
        className={styles.close}
        disabled={pending}
        onClick={() => void session.send({ type: 'closeQuestion' })}
        aria-label={t.close}
        title={t.close}
      >
        ✕
      </button>
    </>
  );
}
