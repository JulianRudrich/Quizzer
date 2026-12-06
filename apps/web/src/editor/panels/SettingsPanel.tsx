import {
  type EditableQuiz,
  MAX_PLAYERS_LIMIT,
  QUIZ_LIMITS,
  type SettingsPatch,
  type TurnRule,
} from '@quizzer/shared';
import { Checkbox, NumberField, TextArea } from '../../components/Field';
import { de } from '../../i18n/de';
import { useEditor } from '../context';
import styles from './Panel.module.css';

const FACTORS = ['correct', 'wrong', 'buzzCorrect', 'buzzWrong'] as const;
const TURN_RULES: readonly TurnRule[] = ['roundRobin', 'correctPicks'];

export function SettingsPanel({ quiz }: { quiz: EditableQuiz }) {
  const { session } = useEditor();
  const { settings } = quiz.doc;
  const patch = (changes: SettingsPatch) => session.edit({ type: 'setSettings', patch: changes });

  return (
    <div onFocus={() => session.focus({ kind: 'settings' })}>
      <TextArea
        label={de.editor.settings.description}
        hint={de.editor.settings.descriptionHint}
        value={quiz.description}
        maxLength={QUIZ_LIMITS.description}
        onValue={(description) => session.edit({ type: 'setMeta', description })}
      />
      <div className={styles.pair}>
        <NumberField
          label={de.editor.settings.maxPlayers}
          value={settings.maxPlayers}
          min={2}
          max={MAX_PLAYERS_LIMIT}
          onValue={(maxPlayers) => patch({ maxPlayers })}
        />
        <NumberField
          label={de.editor.settings.answerTimer}
          value={settings.answerTimerSec}
          min={0}
          max={300}
          onValue={(answerTimerSec) => patch({ answerTimerSec })}
        />
      </div>
      <Checkbox
        label={de.editor.settings.buzzer}
        checked={settings.buzzer.enabled}
        onChange={(enabled) => patch({ buzzer: { enabled } })}
      />
      {settings.buzzer.enabled && (
        <NumberField
          label={de.editor.settings.buzzerWindow}
          value={settings.buzzer.windowSec}
          min={3}
          max={120}
          onValue={(windowSec) => patch({ buzzer: { windowSec } })}
        />
      )}
      <fieldset className={styles.group}>
        <legend>{de.editor.settings.scoring}</legend>
        <div className={styles.pair}>
          {FACTORS.map((factor) => (
            <NumberField
              key={factor}
              label={de.editor.settings[factor]}
              value={settings.scoring[factor]}
              min={-10}
              max={10}
              step={0.05}
              onValue={(value) => patch({ scoring: { [factor]: value } })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>{de.editor.settings.turnRule}</legend>
        {TURN_RULES.map((rule) => (
          <label key={rule} className={styles.radio}>
            <input
              type="radio"
              name="turnRule"
              checked={settings.turnRule === rule}
              onChange={() => patch({ turnRule: rule })}
            />
            {de.editor.settings[rule]}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
