import type { CSSProperties } from 'react';
import { ArmedButton } from '../components/ArmedButton';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { de } from '../i18n/de';
import { useBusy, useGame, useView } from './context';
import styles from './Lobby.module.css';
import { PresenceBadge } from './PlayerRow';

export function Lobby() {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  const isHost = view.role === 'host';
  const you = view.role === 'host' ? null : view.you;

  return (
    <main className={styles.lobby}>
      <section className={styles.invite} aria-labelledby="lobby-code">
        <p className={styles.codeLabel} id="lobby-code">
          {de.game.code}
        </p>
        <p className={styles.code}>
          <span className="visually-hidden">{session.code}</span>
          {[...session.code].map((letter, index) => (
            <span key={index} className={styles.letter} aria-hidden="true">
              {letter}
            </span>
          ))}
        </p>
        <p className={styles.hint}>{de.game.lobby.invite}</p>
      </section>

      <section className={styles.players} aria-labelledby="lobby-players">
        <h2 id="lobby-players" className={styles.heading}>
          {de.game.lobby.players(view.players.length, view.maxPlayers)}
        </h2>
        {view.players.length === 0 ? (
          <p className={styles.hint}>{de.game.lobby.noPlayers}</p>
        ) : (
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
                <PresenceBadge presence={player.presence} />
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
        )}
      </section>

      <div className={styles.actions}>
        {isHost ? (
          <Button
            onClick={() => void session.send({ type: 'startGame' })}
            disabled={view.players.length === 0 || pending}
          >
            {de.game.lobby.start}
          </Button>
        ) : (
          <p className={styles.waiting}>
            {view.role === 'spectator' ? de.game.lobby.watching : de.game.lobby.waiting}
          </p>
        )}
      </div>
    </main>
  );
}
