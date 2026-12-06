import { useState } from 'react';
import { de } from '../i18n/de';
import { locateQuestion } from './actions';
import { Board } from './Board';
import { useEditor, useEditorState } from './context';
import styles from './Editor.module.css';
import { AuthorsPanel } from './panels/AuthorsPanel';
import { CheckPanel } from './panels/CheckPanel';
import { QuestionPanel } from './panels/QuestionPanel';
import { SettingsPanel } from './panels/SettingsPanel';
import { RoundBar } from './RoundBar';

const PANELS = ['question', 'settings', 'authors', 'check'] as const;
type PanelKind = (typeof PANELS)[number];

/** Selections are kept by ID; the index is the fallback when the round disappears. */
interface RoundSelection {
  id: string;
  index: number;
}

export function Workspace() {
  const { session } = useEditor();
  const quiz = useEditorState((state) => state.quiz);
  const [roundSelection, setRoundSelection] = useState<RoundSelection | null>(null);
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelKind>('question');
  if (!quiz) return null;

  const { rounds } = quiz.doc;
  let roundIndex = roundSelection ? rounds.findIndex((r) => r.id === roundSelection.id) : 0;
  if (roundIndex === -1) roundIndex = Math.min(roundSelection?.index ?? 0, rounds.length - 1);
  const round = rounds[roundIndex]!;

  const selectRound = (id: string, index: number) => {
    setRoundSelection({ id, index });
    setQuestionId(null);
    session.focus({ kind: 'round', id });
  };
  const selectQuestion = (id: string) => {
    setQuestionId(id);
    setPanel('question');
    session.focus({ kind: 'question', id });
  };
  const openPanel = (kind: PanelKind) => {
    setPanel(kind);
    if (kind === 'settings') session.focus({ kind: 'settings' });
    else if (kind === 'question' && questionId) session.focus({ kind: 'question', id: questionId });
  };
  const showQuestion = (id: string) => {
    const location = locateQuestion(quiz.doc, id);
    if (!location) return;
    setRoundSelection({ id: location.round.id, index: location.roundIndex });
    selectQuestion(id);
  };

  return (
    <div className={styles.workspace}>
      <div className={styles.main}>
        <RoundBar doc={quiz.doc} roundIndex={roundIndex} onSelect={selectRound} />
        <Board round={round} selectedId={questionId} onSelect={selectQuestion} />
      </div>
      <aside className={styles.panel}>
        <div className={styles.panelTabs} role="group">
          {PANELS.map((kind) => (
            <button
              key={kind}
              type="button"
              className={styles.panelTab}
              aria-pressed={panel === kind}
              onClick={() => openPanel(kind)}
            >
              {de.editor.panels[kind]}
            </button>
          ))}
        </div>
        {panel === 'question' && <QuestionPanel doc={quiz.doc} questionId={questionId} />}
        {panel === 'settings' && <SettingsPanel quiz={quiz} />}
        {panel === 'authors' && <AuthorsPanel />}
        {panel === 'check' && <CheckPanel doc={quiz.doc} onShow={showQuestion} />}
      </aside>
    </div>
  );
}
