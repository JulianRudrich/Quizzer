import type { GameMode } from '@quizzer/shared';
import type { CSSProperties } from 'react';
import { ArmedButton } from '../components/ArmedButton';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { useBusy, useGame, useView } from './context';
import { joinAddress } from './format';
import styles from './Lobby.module.css';
import { PresenceBadge } from './PlayerRow';
import { TeamLobby } from './TeamLobby';
import { canStart } from './teams';

const MODES: readonly GameMode[] = ['solo', 'teams'];

export function Lobby() {
  const { session, presenting } = useGame();
  const view = useView();
  const pending = useBusy();
  const isHost = view.role === 'host';
  const teams = view.mode === 'teams';
  const t = de.game.lobby;

  return (
    <main className={cx(styles.lobby, teams && styles.wide, presenting && styles.presenting)}>
      <section className={styles.invite} aria-labelledby="lobby-code">
        <p className={styles.codeLabel} id="lobby-code">
          {presenting ? de.game.present.joinWithCode : de.game.code}
        </p>
        <p className={styles.code}>
          <span className="visually-hidden">{session.code}</span>
          {[...session.code].map((letter, index) => (
            <span key={index} className={styles.letter} aria-hidden="true">
              {letter}
            </span>
          ))}
        </p>
        {presenting ? (
          // On the stream nobody can click: the address to type.
          <p className={styles.hint}>
            {de.game.present.orLink}{' '}
            <span className={styles.address}>{joinAddress(session.code)}</span>
          </p>
        ) : (
          <p className={styles.hint}>{t.invite}</p>
        )}
      </section>

      <section className={styles.players} aria-labelledby="lobby-players">
        <div className={styles.head}>
          <h2 id="lobby-players" className={styles.heading}>
            {t.players(view.players.length, view.maxPlayers)}
          </h2>
          {isHost ? <ModeSwitch /> : teams && <span className={styles.modeTag}>{t.teams}</span>}
        </div>
        {teams ? <TeamLobby /> : <SoloList />}
      </section>

      <div className={styles.actions}>
        {isHost ? (
          <>
            <Button
              onClick={() => void session.send({ type: 'startGame' })}
              disabled={!canStart(view) || pending}
            >
              {t.start}
            </Button>
            {teams && !canStart(view) && <p className={styles.startHint}>{t.needTeams}</p>}
          </>
        ) : (
          <p className={styles.waiting}>
            {view.role === 'spectator' && !presenting ? t.watching : t.waiting}
          </p>
        )}
      </div>
    </main>
  );
}

/** Solo or teams; only in the lobby, only for hosts. */
function ModeSwitch() {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  const t = de.game.lobby;
  return (
    <div className={styles.modes} role="group" aria-label={t.mode}>
      {MODES.map((mode) => (
        <button
          key={mode}
          type="button"
          className={styles.mode}
          aria-pressed={view.mode === mode}
          disabled={pending}
          onClick={() => {
            if (view.mode !== mode) void session.send({ type: 'setMode', mode });
          }}
        >
          {mode === 'solo' ? t.solo : t.teams}
        </button>
      ))}
    </div>
  );
}

function SoloList() {
  const { session } = useGame();
  const view = useView();
  const isHost = view.role === 'host';
  const you = view.role === 'host' ? null : view.you;

  if (view.players.length === 0) return <p className={styles.hint}>{de.game.lobby.noPlayers}</p>;
  return (
    <ul className={styles.list}>
      {view.players.map((player) => (
        <li
          key={player.id}
          className={styles.player}
          style={{ '--accent': player.color } as CSSProperties}
          aria-label={player.name}
        >
          <Avatar src={player.avatarUrl} name={player.name} size={44} />
          <span className={styles.name}>
            {player.name}
            {you?.playerId === player.id && (
              <span className={styles.you}> ({de.game.players.you})</span>
            )}
          </span>
          <PresenceBadge presence={player.presence} className={styles.presence} />
          {isHost && (
            <ArmedButton
              size="sm"
              onConfirm={() => void session.send({ type: 'kick', playerId: player.id })}
              aria-label={de.game.players.kick(player.name)}
            >
              ✕
            </ArmedButton>
          )}
        </li>
      ))}
    </ul>
  );
}
