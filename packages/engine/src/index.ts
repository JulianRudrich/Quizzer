export const ENGINE_VERSION = 1;

export {
  activePlayers,
  contestantIds,
  contestantName,
  contestantOfPlayer,
  isContestantPresent,
  isPlayerPresent,
  presentContestants,
} from './contestants';
export { createGame, type CreateGameOptions } from './create';
export {
  projectHistory,
  type HistoryContext,
  type HistoryMediaUrl,
  type HistoryReport,
} from './history';
export { playbackPosition } from './media';
export {
  projectForHost,
  projectForPlayer,
  type GameView,
  type HostQuestion,
  type HostRoundOverview,
  type HostView,
  type MediaUrlResolver,
  type MediaVariant,
  type PlayerView,
  type ProjectionContext,
  type ViewAttempt,
  type ViewCategory,
  type ViewClip,
  type ViewContestant,
  type ViewImage,
  type ViewPlayer,
  type ViewQuestion,
  type ViewResult,
  type ViewSide,
  type ViewTeam,
  type ViewTile,
} from './project';
export {
  allQuestionIds,
  clipBounds,
  locateQuestion,
  type ClipBounds,
  type QuestionLocation,
} from './quiz';
export { reduce } from './reduce';
export {
  computePlayerResults,
  computeScores,
  computeStandings,
  roundPoints,
  type PlayerResult,
  type Standing,
} from './scoring';
export {
  applyUndo,
  GameSession,
  UNDO_LIMIT,
  type GameSessionOptions,
  type UndoEntry,
} from './session';
export { GRACE_MS, nextDeadline, PLAYBACK_LEAD_MS, restoreGame } from './timers';
export { pickAfter, reconcile } from './turns';
export type * from './types';
