import type { Presence, ViewContestant, ViewPlayer } from '@quizzer/engine';
import { type CSSProperties, type FormEvent, useId, useState } from 'react';
import { ArmedButton } from '../components/ArmedButton';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { useBusy, useGame, useView } from './context';
import { formatPoints } from './format';
import styles from './PlayerRow.module.css';

export function PresenceBadge({ presence, className }: { presence: Presence; className?: string }) {
  if (presence === 'online') return null;
  return (
    <span className={cx(styles.badge, presence === 'away' && styles.away, className)}>
      {presence === 'away' ? de.game.players.away : de.game.players.reconnecting}
    </span>
  );
}

/** Contestants with their scores; the one whose turn it is glows. */
export function PlayerRow() {
  const view = useView();
  if (view.contestants.length === 0) {
    return <p className={styles.empty}>{de.game.players.none}</p>;
  }
  return (
    <section className={styles.row} aria-label={de.game.players.label}>
      {view.contestants.map((contestant) => (
        <ContestantCard
          key={contestant.id}
          contestant={contestant}
          members={view.players.filter((player) => player.contestantId === contestant.id)}
        />
      ))}
    </section>
  );
}

function ContestantCard({
  contestant,
  members,
}: {
  contestant: ViewContestant;
  members: ViewPlayer[];
}) {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  const [adjusting, setAdjusting] = useState(false);
  const active = view.turn === contestant.id;
  const team = view.mode === 'teams';
  const solo = team ? undefined : members[0];
  const isYou =
    view.role !== 'host' && view.you !== null && view.you.contestantId === contestant.id;
  const isHost = view.role === 'host';
  const accent = { '--accent': contestant.color } as CSSProperties;

  return (
    <article
      className={cx(
        styles.card,
        team && styles.team,
        active && styles.active,
        !contestant.present && styles.absent,
      )}
      style={accent}
      aria-label={`${contestant.name}: ${formatPoints(contestant.score)}${active ? `, ${de.game.players.turn}` : ''}`}
    >
      {active && (
        <span className={styles.turn} aria-hidden="true">
          {de.game.players.turn}
        </span>
      )}
      <div className={styles.box}>
        {solo && <Avatar src={solo.avatarUrl} name={solo.name} size={46} />}
        {team && (
          <ul className={styles.faces} aria-hidden="true">
            {members.map((member) => (
              <li key={member.id} className={cx(member.presence !== 'online' && styles.gone)}>
                <Avatar src={member.avatarUrl} name={member.name} size={32} />
              </li>
            ))}
          </ul>
        )}
        <span className={styles.name}>
          {contestant.name}
          {isYou && (
            <span className={styles.you}>
              {' '}
              ({team ? de.game.players.yourTeam : de.game.players.you})
            </span>
          )}
        </span>
        {team && (
          <ul className={styles.members}>
            {members.map((member) => (
              <li key={member.id} className={cx(member.presence !== 'online' && styles.gone)}>
                {member.name}
              </li>
            ))}
          </ul>
        )}
        {solo && <PresenceBadge presence={solo.presence} />}
      </div>
      <p className={cx(styles.score, contestant.score < 0 && styles.negative)}>
        {formatPoints(contestant.score)}
      </p>
      {isHost && (
        <div className={styles.tools}>
          <Button
            variant="ghost"
            size="sm"
            disabled={active || !contestant.present || view.question !== null || pending}
            onClick={() => void session.send({ type: 'setTurn', contestantId: contestant.id })}
            aria-label={de.game.players.setTurn(contestant.name)}
            title={de.game.players.setTurn(contestant.name)}
          >
            ▶
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={adjusting}
            onClick={() => setAdjusting((open) => !open)}
            aria-label={de.game.players.adjust(contestant.name)}
            title={de.game.players.adjust(contestant.name)}
          >
            ±
          </Button>
          {solo && (
            <ArmedButton
              size="sm"
              onConfirm={() => void session.send({ type: 'kick', playerId: solo.id })}
              aria-label={de.game.players.kick(solo.name)}
            >
              ✕
            </ArmedButton>
          )}
        </div>
      )}
      {isHost && adjusting && (
        <AdjustForm contestantId={contestant.id} onDone={() => setAdjusting(false)} />
      )}
    </article>
  );
}

function AdjustForm({ contestantId, onDone }: { contestantId: string; onDone: () => void }) {
  const { session } = useGame();
  const id = useId();
  const [value, setValue] = useState('');
  const delta = Number(value.replace('−', '-'));
  const valid = value.trim() !== '' && Number.isInteger(delta) && delta !== 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    void session.send({ type: 'adjustScore', contestantId, delta }).then((ok) => ok && onDone());
  };

  return (
    <form className={styles.adjust} onSubmit={submit}>
      <label htmlFor={id} className="visually-hidden">
        {de.game.players.adjustBy}
      </label>
      <input
        id={id}
        className={styles.adjustInput}
        inputMode="numeric"
        placeholder="+100"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        // Opened on purpose to type a number.
        autoFocus
      />
      <Button type="submit" size="sm" disabled={!valid}>
        {de.game.players.apply}
      </Button>
    </form>
  );
}
