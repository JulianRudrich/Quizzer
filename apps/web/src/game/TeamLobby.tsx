import type { ViewPlayer, ViewTeam } from '@quizzer/engine';
import { type HostCommand, type PlayerCommand, TEAM_NAME_MAX } from '@quizzer/shared';
import { type CSSProperties, type DragEvent, type KeyboardEvent, useState } from 'react';
import { ArmedButton } from '../components/ArmedButton';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { useBusy, useGame, useView } from './context';
import { PresenceBadge } from './PlayerRow';
import styles from './TeamLobby.module.css';
import { addTeamCommand, canAddTeam, canRemoveTeam, removeTeamCommand, teamMembers } from './teams';

/** Players are dragged between teams with their ID under this type. */
const DRAG_TYPE = 'application/x-quizzer-player';

const t = de.game.lobby;

/**
 * Team mode in the lobby. Hosts build the teams: drag players between them (or use the ⇄
 * picker), shuffle, rename, add and remove teams, and may let players pick their own.
 */
export function TeamLobby() {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const isHost = view.role === 'host';
  const you = view.role === 'player' ? view.you : null;
  const yourTeam = you ? view.players.find((p) => p.id === you.playerId)?.teamId : undefined;
  const send = (cmd: HostCommand | PlayerCommand) => void session.send(cmd);

  const assign = (playerId: string, teamId: string) => {
    const player = view.players.find((p) => p.id === playerId);
    if (player && player.teamId !== teamId) send({ type: 'assignTeam', playerId, teamId });
  };

  const dragOver = (event: DragEvent, teamId: string) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(teamId);
  };

  const dragLeave = (event: DragEvent, teamId: string) => {
    // Moving onto a child of the team is no leaving.
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTarget((current) => (current === teamId ? null : current));
  };

  const drop = (event: DragEvent, teamId: string) => {
    event.preventDefault();
    setDropTarget(null);
    const playerId = event.dataTransfer.getData(DRAG_TYPE);
    if (playerId) assign(playerId, teamId);
  };

  return (
    <div className={styles.teamLobby}>
      {isHost ? (
        <div className={styles.tools}>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending || view.players.length < 2}
            onClick={() => send({ type: 'shuffleTeams' })}
          >
            <span aria-hidden="true">🎲</span> {t.shuffle}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending || !canAddTeam(view)}
            onClick={() => {
              const cmd = addTeamCommand(view);
              if (cmd) send(cmd);
            }}
          >
            {t.addTeam}
          </Button>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={view.teamPickOpen}
              disabled={pending}
              onChange={(event) => send({ type: 'setTeamPick', open: event.target.checked })}
            />
            {t.teamPick}
          </label>
        </div>
      ) : (
        <p className={styles.hint}>
          {view.teamPickOpen ? (you ? t.pickYourTeam : t.playersPick) : t.hostAssigns}
        </p>
      )}

      <ul className={styles.teams}>
        {view.teams.map((team) => {
          const members = teamMembers(view, team.id);
          return (
            <li
              key={team.id}
              className={cx(
                styles.team,
                yourTeam === team.id && styles.yours,
                dropTarget === team.id && styles.over,
              )}
              style={{ '--accent': team.color } as CSSProperties}
              aria-label={team.name}
              onDragOver={isHost ? (event) => dragOver(event, team.id) : undefined}
              onDragLeave={isHost ? (event) => dragLeave(event, team.id) : undefined}
              onDrop={isHost ? (event) => drop(event, team.id) : undefined}
            >
              <div className={styles.head}>
                {isHost ? (
                  <TeamName key={team.name} team={team} />
                ) : (
                  <h3 className={styles.name}>{team.name}</h3>
                )}
                {isHost && canRemoveTeam(view) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      const cmd = removeTeamCommand(view, team.id);
                      if (cmd) send(cmd);
                    }}
                    aria-label={t.removeTeam(team.name)}
                    title={t.removeTeam(team.name)}
                  >
                    ✕
                  </Button>
                )}
              </div>
              <p className={styles.count}>
                {t.memberCount(members.length)}
                {yourTeam === team.id && <span className={styles.yoursTag}>{t.yourTeam}</span>}
              </p>
              {members.length === 0 ? (
                <p className={styles.empty}>{t.emptyTeam}</p>
              ) : (
                <ul className={styles.members}>
                  {members.map((player) => (
                    <Member
                      key={player.id}
                      player={player}
                      teams={view.teams}
                      isHost={isHost}
                      isYou={you?.playerId === player.id}
                      onMove={(teamId) => assign(player.id, teamId)}
                      onKick={() => send({ type: 'kick', playerId: player.id })}
                      onDragEnd={() => setDropTarget(null)}
                    />
                  ))}
                </ul>
              )}
              {you && view.teamPickOpen && yourTeam !== team.id && (
                <Button
                  variant="ghost"
                  size="sm"
                  block
                  className={styles.pick}
                  disabled={pending}
                  onClick={() => send({ type: 'pickTeam', teamId: team.id })}
                  aria-label={t.pickLabel(team.name)}
                >
                  {t.pick}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {isHost && <p className={styles.hint}>{t.dragHint}</p>}
    </div>
  );
}

/** The team's name, edited in place; saved on Enter or when the field loses focus. */
function TeamName({ team }: { team: ViewTeam }) {
  const { session } = useGame();

  const save = (input: HTMLInputElement) => {
    const name = input.value.trim();
    if (name === team.name) return;
    if (name === '') {
      input.value = team.name;
      return;
    }
    void session.send({ type: 'renameTeam', teamId: team.id, name }).then((ok) => {
      if (!ok) input.value = team.name;
    });
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur();
    if (event.key === 'Escape') {
      event.currentTarget.value = team.name;
      event.currentTarget.blur();
    }
  };

  return (
    <input
      className={styles.nameInput}
      defaultValue={team.name}
      maxLength={TEAM_NAME_MAX}
      aria-label={t.teamName(team.name)}
      onBlur={(event) => save(event.currentTarget)}
      onKeyDown={keyDown}
    />
  );
}

function Member({
  player,
  teams,
  isHost,
  isYou,
  onMove,
  onKick,
  onDragEnd,
}: {
  player: ViewPlayer;
  teams: ViewTeam[];
  isHost: boolean;
  isYou: boolean;
  onMove: (teamId: string) => void;
  onKick: () => void;
  onDragEnd: () => void;
}) {
  const pending = useBusy();
  return (
    // Rings in the team's colour (inherited from the team): player colours mean nothing here.
    <li
      className={cx(styles.member, isHost && styles.draggable)}
      draggable={isHost}
      onDragStart={
        isHost
          ? (event) => {
              event.dataTransfer.setData(DRAG_TYPE, player.id);
              event.dataTransfer.effectAllowed = 'move';
            }
          : undefined
      }
      onDragEnd={isHost ? onDragEnd : undefined}
    >
      <Avatar src={player.avatarUrl} name={player.name} size={34} />
      <span className={styles.memberName}>
        {player.name}
        {isYou && <span className={styles.you}> ({de.game.players.you})</span>}
      </span>
      <PresenceBadge presence={player.presence} className={styles.presence} />
      {isHost && (
        <>
          <label className={styles.move} title={t.move}>
            <span aria-hidden="true">⇄</span>
            <select
              aria-label={t.moveLabel(player.name)}
              value={player.teamId ?? ''}
              disabled={pending}
              onChange={(event) => onMove(event.target.value)}
            >
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          <ArmedButton size="sm" onConfirm={onKick} aria-label={de.game.players.kick(player.name)}>
            ✕
          </ArmedButton>
        </>
      )}
    </li>
  );
}
