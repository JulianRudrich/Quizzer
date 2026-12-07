import type { GameMode, HostCommand, MediaSlot, PlayerCommand, QuizDoc } from '@quizzer/shared';

export type { GameMode, MediaSlot };

export type GameStatus = 'lobby' | 'running' | 'finished' | 'aborted';

/**
 * `reconnecting`: the socket dropped less than the grace period ago; the player still counts
 * as present (turn, buzzer, participation). `away`: the grace period ran out.
 */
export type Presence = 'online' | 'reconnecting' | 'away';

export interface Player {
  /** User ID. */
  id: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  presence: Presence;
  disconnectedAt: number | null;
  cam: boolean;
  /** Team in team mode; kept when switching back to solo. */
  teamId: string | null;
  /** Removed by a host: no longer a contestant and cannot rejoin this game. */
  kicked: boolean;
  joinedAt: number;
  /** Clips the player's browser has loaded; missing in games saved before it existed. */
  mediaReady?: MediaReadiness | null;
}

/** The slots whose clips a player has loaded, for the question opened at `openedAt`. */
export interface MediaReadiness {
  openedAt: number;
  slots: MediaSlot[];
}

export interface Team {
  id: string;
  name: string;
  color: string;
}

/** One judged answer. Scores are the sum of all deltas plus adjustments, never stored. */
export interface Attempt {
  questionId: string;
  contestantId: string;
  /** The player who buzzed, or in solo mode the player whose turn it was. */
  playerId: string | null;
  kind: 'turn' | 'buzz';
  correct: boolean;
  delta: number;
  at: number;
}

export interface Adjustment {
  contestantId: string;
  delta: number;
  at: number;
}

/**
 * Synchronized playback of a clip. While playing, the position at time t is
 * `posMs + (t - anchorAt)`; `anchorAt` lies slightly in the future so all clients start together.
 */
export interface Playback {
  status: 'playing' | 'paused';
  posMs: number;
  anchorAt: number | null;
  /** Server deadline for the end of the clip while playing. */
  endsAt: number | null;
  ended: boolean;
}

export type QuestionPhase = 'answer' | 'buzz' | 'taken';

export interface AnswerTimer {
  endsAt: number;
  durationMs: number;
  /** Time is up; the host confirms with "wrong". */
  expired: boolean;
}

export interface BuzzWindow {
  id: number;
  endsAt: number;
  durationMs: number;
}

export interface OpenQuestion {
  questionId: string;
  roundIndex: number;
  categoryIndex: number;
  rowIndex: number;
  points: number;
  /** `answer`: the picker answers; `buzz`: buzzer open; `taken`: someone buzzed and answers. */
  phase: QuestionPhase;
  /** Contestant who answers right now. */
  by: string | null;
  /** Player who won the buzz (phase `taken`). */
  buzzedBy: string | null;
  /** Contestants who already had their try. */
  attempted: string[];
  wrongs: number;
  answerTimer: AnswerTimer | null;
  buzzWindow: BuzzWindow | null;
  revealed: boolean;
  /** Stage of a blurred/pixelated prompt image; equal to the image's `steps` when fully shown. */
  imageStep: number;
  playback: Partial<Record<MediaSlot, Playback>>;
  openedAt: number;
}

/** Everything undo restores. Presence and the roster are deliberately not part of it. */
export interface Progress {
  roundIndex: number;
  /** Questions finished in the current round; while 0, the next turn is drawn at random. */
  roundAnswered: number;
  /** Contestant whose turn it is to pick. */
  turn: string | null;
  /** Turn holder who went away; gets the turn back if they return before the next question ends. */
  displaced: string | null;
  /** Players present when at least one question was finished. */
  participants: string[];
  /** Finished questions; a key means the tile is used. */
  tiles: Record<string, { finishedAt: number }>;
  attempts: Attempt[];
  adjustments: Adjustment[];
  question: OpenQuestion | null;
  finale: { shownAt: number } | null;
}

export interface GameState {
  v: 1;
  status: GameStatus;
  mode: GameMode;
  /** mulberry32 state. */
  rng: number;
  /** Counter for buzzer window IDs. */
  seq: number;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Counts for leaderboard and history. */
  recorded: boolean;
  players: Record<string, Player>;
  /** Join order of active players; turn order in solo mode. */
  seatOrder: string[];
  /** Turn order in team mode. */
  teams: Team[];
  teamPickOpen: boolean;
  nextTeamNo: number;
  progress: Progress;
}

/** Duration in ms per media ID, for the end of clips without an explicit end. */
export type MediaInfo = Readonly<Record<string, { durationMs: number | null }>>;

export type ActorRole = 'host' | 'player' | 'system';

export interface Actor {
  role: ActorRole;
  userId: string | null;
}

export interface EngineContext {
  now: number;
  actor: Actor;
  /** The quiz snapshot the game is played with. */
  quiz: QuizDoc;
  media?: MediaInfo;
}

export interface JoiningPlayer {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/** Inputs the game room produces itself. */
export type SystemInput =
  | { type: 'connected'; player: JoiningPlayer }
  | { type: 'disconnected'; playerId: string }
  /** Process every deadline that has passed (timers, buzzer window, clip end, grace period). */
  | { type: 'tick' };

export type EngineInput = HostCommand | PlayerCommand | SystemInput;

export type EngineErrorCode =
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_PAYLOAD'
  | 'INVALID_PHASE'
  /** Refers to a buzzer window that is already over. */
  | 'STALE'
  | 'GAME_FULL'
  | 'NOT_ENOUGH_PLAYERS';

export type Effect =
  | { type: 'buzzWon'; playerId: string; contestantId: string }
  | { type: 'judged'; contestantId: string; correct: boolean; delta: number }
  | { type: 'timeUp'; kind: 'answer' | 'buzz' }
  | { type: 'finale' }
  | { type: 'kicked'; playerId: string }
  | { type: 'gameEnded'; status: 'finished' | 'aborted'; recorded: boolean };

/** What an undo would take back; names are captured when the action happens. */
export type UndoLabel =
  | { kind: 'openTile'; categoryName: string; categoryIndex: number; points: number }
  | { kind: 'judge'; name: string | null; correct: boolean; delta: number }
  | { kind: 'buzz'; name: string }
  | { kind: 'skipBuzzer' }
  | { kind: 'timeUp' }
  | { kind: 'closeQuestion' }
  | { kind: 'switchRound'; roundIndex: number; roundName: string }
  | { kind: 'setTurn'; name: string }
  | { kind: 'adjustScore'; name: string; delta: number };

export type EngineResult =
  | {
      ok: true;
      /** The previous state object itself when nothing changed. */
      state: GameState;
      changed: boolean;
      fx: Effect[];
      /** Set when the previous progress belongs on the undo stack. */
      undo: UndoLabel | null;
    }
  | { ok: false; code: EngineErrorCode };
