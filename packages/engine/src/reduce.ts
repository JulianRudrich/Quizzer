import type { HostCommand, PlayerCommand } from '@quizzer/shared';
import {
  activePlayers,
  contestantExists,
  contestantName,
  contestantOfPlayer,
  isContestantPresent,
  isPlayerPresent,
  presentContestants,
} from './contestants';
import { initialProgress } from './create';
import { NOOP, type Handler, type HandlerOutput, type HandlerResult } from './handler';
import * as lobby from './lobby';
import { controlMedia, endPlayback, pausedPlayback } from './media';
import { allQuestionIds, clipBounds, locateQuestion } from './quiz';
import { roundPoints } from './scoring';
import { earliestDeadline, openBuzzWindow } from './timers';
import { advanceTurn, reconcile } from './turns';
import type {
  ActorRole,
  EngineContext,
  EngineInput,
  EngineResult,
  GameState,
  Player,
  SystemInput,
} from './types';

type Command<T extends HostCommand['type']> = Extract<HostCommand, { type: T }>;
type PlayerInput<T extends PlayerCommand['type']> = Extract<PlayerCommand, { type: T }>;
type System<T extends SystemInput['type']> = Extract<SystemInput, { type: T }>;

/** Who may send which input. The engine trusts `ctx.actor`; the room derives it from the session. */
const INPUT_ROLES: Record<EngineInput['type'], ActorRole> = {
  setMode: 'host',
  setTeams: 'host',
  shuffleTeams: 'host',
  setTeamPick: 'host',
  reorderSeats: 'host',
  startGame: 'host',
  renameTeam: 'host',
  assignTeam: 'host',
  kick: 'host',
  endGame: 'host',
  openTile: 'host',
  switchRound: 'host',
  setTurn: 'host',
  adjustScore: 'host',
  showFinale: 'host',
  hideFinale: 'host',
  startAnswerTimer: 'host',
  judge: 'host',
  skipBuzzer: 'host',
  reveal: 'host',
  setImageStep: 'host',
  closeQuestion: 'host',
  media: 'host',
  buzz: 'player',
  pickTeam: 'player',
  setCam: 'player',
  mediaReady: 'player',
  connected: 'system',
  disconnected: 'system',
  tick: 'system',
};

/**
 * The game rules as a pure function: same state, input and context, same result. The input
 * is applied to a copy; on error or without a change, the given state is returned untouched.
 */
export function reduce(state: GameState, input: EngineInput, ctx: EngineContext): EngineResult {
  // Own keys only: an input type like "toString" must not reach Object.prototype.
  if (!Object.hasOwn(INPUT_ROLES, input.type)) return { ok: false, code: 'INVALID_PAYLOAD' };
  if (ctx.actor.role !== INPUT_ROLES[input.type]) return { ok: false, code: 'FORBIDDEN' };
  if (state.status === 'finished' || state.status === 'aborted') {
    return input.type === 'tick' || input.type === 'disconnected'
      ? unchanged(state)
      : { ok: false, code: 'INVALID_PHASE' };
  }

  const draft = structuredClone(state);
  const out: HandlerOutput = { fx: [], undo: null };
  const result = handle(draft, input, ctx, out);
  if (result === NOOP) return unchanged(state);
  if (result !== undefined) return { ok: false, code: result };
  reconcile(draft);
  return { ok: true, state: draft, changed: true, fx: out.fx, undo: out.undo };
}

function unchanged(state: GameState): EngineResult {
  return { ok: true, state, changed: false, fx: [], undo: null };
}

function handle(
  state: GameState,
  input: EngineInput,
  ctx: EngineContext,
  out: HandlerOutput,
): HandlerResult {
  switch (input.type) {
    case 'setMode':
      return lobby.setMode(state, input, ctx, out);
    case 'setTeams':
      return lobby.setTeams(state, input, ctx, out);
    case 'shuffleTeams':
      return lobby.shuffleTeams(state, input, ctx, out);
    case 'setTeamPick':
      return lobby.setTeamPick(state, input, ctx, out);
    case 'reorderSeats':
      return lobby.reorderSeats(state, input, ctx, out);
    case 'renameTeam':
      return lobby.renameTeam(state, input, ctx, out);
    case 'assignTeam':
      return lobby.assignTeam(state, input, ctx, out);
    case 'pickTeam':
      return lobby.pickTeam(state, input, ctx, out);
    case 'startGame':
      return startGame(state, input, ctx, out);
    case 'kick':
      return kick(state, input, ctx, out);
    case 'endGame':
      return endGame(state, input, ctx, out);
    case 'openTile':
      return openTile(state, input, ctx, out);
    case 'switchRound':
      return switchRound(state, input, ctx, out);
    case 'setTurn':
      return setTurn(state, input, ctx, out);
    case 'adjustScore':
      return adjustScore(state, input, ctx, out);
    case 'showFinale':
      return showFinale(state, input, ctx, out);
    case 'hideFinale':
      return hideFinale(state, input, ctx, out);
    case 'startAnswerTimer':
      return startAnswerTimer(state, input, ctx, out);
    case 'judge':
      return judge(state, input, ctx, out);
    case 'skipBuzzer':
      return skipBuzzer(state, input, ctx, out);
    case 'reveal':
      return reveal(state, input, ctx, out);
    case 'setImageStep':
      return setImageStep(state, input, ctx, out);
    case 'closeQuestion':
      return closeQuestion(state, input, ctx, out);
    case 'media':
      return controlMedia(state, input, ctx, out);
    case 'buzz':
      return buzz(state, input, ctx, out);
    case 'setCam':
      return setCam(state, input, ctx, out);
    case 'mediaReady':
      return mediaReady(state, input, ctx, out);
    case 'connected':
      return connected(state, input, ctx, out);
    case 'disconnected':
      return disconnected(state, input, ctx, out);
    case 'tick':
      return tick(state, input, ctx, out);
  }
}

function actorPlayer(state: GameState, ctx: EngineContext): Player | undefined {
  const player = ctx.actor.userId === null ? undefined : state.players[ctx.actor.userId];
  return player && !player.kicked ? player : undefined;
}

/**
 * Ends the open question for good: the tile is used, everyone present counts as a participant,
 * the turn moves on, and once every tile of every round is used the finale starts.
 */
function finishQuestion(state: GameState, ctx: EngineContext, out: HandlerOutput): void {
  const progress = state.progress;
  const question = progress.question;
  if (!question) return;
  progress.tiles[question.questionId] = { finishedAt: ctx.now };
  const participants = new Set(progress.participants);
  for (const player of activePlayers(state))
    if (isPlayerPresent(player)) participants.add(player.id);
  progress.participants = [...participants];
  const correct =
    progress.attempts.findLast((a) => a.questionId === question.questionId && a.correct)
      ?.contestantId ?? null;
  progress.question = null;
  progress.roundAnswered += 1;
  progress.displaced = null;
  advanceTurn(state, ctx.quiz, correct);
  if (progress.finale === null && allQuestionIds(ctx.quiz).every((id) => id in progress.tiles)) {
    progress.finale = { shownAt: ctx.now };
    out.fx.push({ type: 'finale' });
  }
}

// ---------------------------------------------------------------------------------------------
// Game lifecycle

const startGame: Handler<Command<'startGame'>> = (state, _input, ctx) => {
  if (state.status !== 'lobby') return 'INVALID_PHASE';
  const enough =
    state.mode === 'solo' ? activePlayers(state).length > 0 : lobby.finalizeTeams(state);
  if (!enough) return 'NOT_ENOUGH_PLAYERS';
  state.status = 'running';
  state.startedAt = ctx.now;
  state.teamPickOpen = false;
  state.progress = initialProgress();
  // reconcile() draws the start player.
  return undefined;
};

const kick: Handler<Command<'kick'>> = (state, input, _ctx, out) => {
  const player = state.players[input.playerId];
  if (!player || player.kicked) return 'NOT_FOUND';
  player.kicked = true;
  player.presence = 'away';
  player.cam = false;
  state.seatOrder = state.seatOrder.filter((id) => id !== player.id);
  out.fx.push({ type: 'kicked', playerId: player.id });
  return undefined;
};

const endGame: Handler<Command<'endGame'>> = (state, input, ctx, out) => {
  const question = state.progress.question;
  if (question) {
    if (question.wrongs > 0) finishQuestion(state, ctx, out);
    else state.progress.question = null;
  }
  const status = Object.keys(state.progress.tiles).length > 0 ? 'finished' : 'aborted';
  state.status = status;
  state.recorded = status === 'finished' && input.record;
  state.endedAt = ctx.now;
  state.teamPickOpen = false;
  out.fx.push({ type: 'gameEnded', status, recorded: state.recorded });
  return undefined;
};

// ---------------------------------------------------------------------------------------------
// Board

const openTile: Handler<Command<'openTile'>> = (state, input, ctx, out) => {
  const progress = state.progress;
  if (state.status !== 'running' || progress.question) return 'INVALID_PHASE';
  const location = locateQuestion(ctx.quiz, input.questionId);
  if (!location) return 'NOT_FOUND';
  if (location.roundIndex !== progress.roundIndex || input.questionId in progress.tiles)
    return 'INVALID_PHASE';

  const promptClip = location.question.prompt.clip;
  progress.finale = null;
  progress.question = {
    questionId: input.questionId,
    roundIndex: location.roundIndex,
    categoryIndex: location.categoryIndex,
    rowIndex: location.rowIndex,
    points: location.points,
    phase: 'answer',
    by: progress.turn,
    buzzedBy: null,
    attempted: progress.turn === null ? [] : [progress.turn],
    wrongs: 0,
    answerTimer: null,
    buzzWindow: null,
    revealed: false,
    imageStep: 0,
    playback: promptClip
      ? { prompt: pausedPlayback(clipBounds(promptClip, ctx.media).startMs) }
      : {},
    openedAt: ctx.now,
  };
  const category = ctx.quiz.rounds[location.roundIndex]?.categories[location.categoryIndex];
  out.undo = {
    kind: 'openTile',
    categoryName: category?.name ?? '',
    categoryIndex: location.categoryIndex,
    points: location.points,
  };
  return undefined;
};

const switchRound: Handler<Command<'switchRound'>> = (state, input, ctx, out) => {
  const progress = state.progress;
  if (state.status !== 'running' || progress.question) return 'INVALID_PHASE';
  const round = ctx.quiz.rounds[input.roundIndex];
  if (!round) return 'NOT_FOUND';
  if (input.roundIndex === progress.roundIndex) return NOOP;
  // Scores stay; the start player of the new round is drawn at random.
  progress.roundIndex = input.roundIndex;
  progress.roundAnswered = 0;
  progress.turn = null;
  progress.displaced = null;
  progress.finale = null;
  out.undo = { kind: 'switchRound', roundIndex: input.roundIndex, roundName: round.name };
  return undefined;
};

const setTurn: Handler<Command<'setTurn'>> = (state, input, _ctx, out) => {
  const progress = state.progress;
  if (state.status !== 'running' || progress.question) return 'INVALID_PHASE';
  if (!contestantExists(state, input.contestantId)) return 'NOT_FOUND';
  if (!isContestantPresent(state, input.contestantId)) return 'INVALID_PHASE';
  if (progress.turn === input.contestantId && progress.displaced === null) return NOOP;
  progress.turn = input.contestantId;
  progress.displaced = null;
  out.undo = { kind: 'setTurn', name: contestantName(state, input.contestantId) };
  return undefined;
};

const adjustScore: Handler<Command<'adjustScore'>> = (state, input, ctx, out) => {
  if (state.status !== 'running') return 'INVALID_PHASE';
  if (!contestantExists(state, input.contestantId)) return 'NOT_FOUND';
  if (!Number.isInteger(input.delta) || input.delta === 0 || Math.abs(input.delta) > 1_000_000) {
    return 'INVALID_PAYLOAD';
  }
  state.progress.adjustments.push({
    contestantId: input.contestantId,
    delta: input.delta,
    at: ctx.now,
  });
  out.undo = {
    kind: 'adjustScore',
    name: contestantName(state, input.contestantId),
    delta: input.delta,
  };
  return undefined;
};

const showFinale: Handler<Command<'showFinale'>> = (state, _input, ctx, out) => {
  if (state.status !== 'running' || state.progress.question) return 'INVALID_PHASE';
  if (state.progress.finale) return NOOP;
  state.progress.finale = { shownAt: ctx.now };
  out.fx.push({ type: 'finale' });
  return undefined;
};

const hideFinale: Handler<Command<'hideFinale'>> = (state) => {
  if (state.status !== 'running') return 'INVALID_PHASE';
  if (!state.progress.finale) return NOOP;
  state.progress.finale = null;
  return undefined;
};

// ---------------------------------------------------------------------------------------------
// Open question

const startAnswerTimer: Handler<Command<'startAnswerTimer'>> = (state, _input, ctx) => {
  const question = state.progress.question;
  if (
    state.status !== 'running' ||
    !question ||
    question.phase === 'buzz' ||
    question.answerTimer
  ) {
    return 'INVALID_PHASE';
  }
  const durationMs = ctx.quiz.settings.answerTimerSec * 1000;
  if (durationMs <= 0) return 'INVALID_PHASE';
  question.answerTimer = { endsAt: ctx.now + durationMs, durationMs, expired: false };
  return undefined;
};

const judge: Handler<Command<'judge'>> = (state, input, ctx, out) => {
  const progress = state.progress;
  const question = progress.question;
  if (state.status !== 'running' || !question || question.phase === 'buzz') return 'INVALID_PHASE';

  const scoring = ctx.quiz.settings.scoring;
  const viaBuzz = question.phase === 'taken';
  const factor = input.correct
    ? viaBuzz
      ? scoring.buzzCorrect
      : scoring.correct
    : viaBuzz
      ? scoring.buzzWrong
      : scoring.wrong;
  const delta = question.by === null ? 0 : roundPoints(question.points * factor);
  if (question.by !== null) {
    progress.attempts.push({
      questionId: question.questionId,
      contestantId: question.by,
      playerId: viaBuzz ? question.buzzedBy : state.mode === 'solo' ? question.by : null,
      kind: viaBuzz ? 'buzz' : 'turn',
      correct: input.correct,
      delta,
      at: ctx.now,
    });
    out.fx.push({ type: 'judged', contestantId: question.by, correct: input.correct, delta });
  }
  out.undo = {
    kind: 'judge',
    name: question.by === null ? null : contestantName(state, question.by),
    correct: input.correct,
    delta,
  };

  if (input.correct) {
    finishQuestion(state, ctx, out);
    return undefined;
  }
  question.wrongs += 1;
  question.answerTimer = null;
  const remaining = presentContestants(state).filter((id) => !question.attempted.includes(id));
  if (!ctx.quiz.settings.buzzer.enabled || remaining.length === 0) {
    finishQuestion(state, ctx, out);
    return undefined;
  }
  question.phase = 'buzz';
  question.by = null;
  question.buzzedBy = null;
  question.buzzWindow = openBuzzWindow(state, ctx.quiz, ctx.now);
  return undefined;
};

const skipBuzzer: Handler<Command<'skipBuzzer'>> = (state, _input, ctx, out) => {
  const question = state.progress.question;
  if (state.status !== 'running' || question?.phase !== 'buzz') return 'INVALID_PHASE';
  out.undo = { kind: 'skipBuzzer' };
  finishQuestion(state, ctx, out);
  return undefined;
};

const reveal: Handler<Command<'reveal'>> = (state, _input, ctx) => {
  const question = state.progress.question;
  if (state.status !== 'running' || !question) return 'INVALID_PHASE';
  if (question.revealed) return NOOP;
  question.revealed = true;
  const location = locateQuestion(ctx.quiz, question.questionId);
  const image = location?.question.prompt.image;
  if (image) question.imageStep = image.steps;
  const answerClip = location?.question.answer.clip;
  if (answerClip && !question.playback.answer) {
    question.playback.answer = pausedPlayback(clipBounds(answerClip, ctx.media).startMs);
  }
  return undefined;
};

const setImageStep: Handler<Command<'setImageStep'>> = (state, input, ctx) => {
  const question = state.progress.question;
  if (state.status !== 'running' || !question) return 'INVALID_PHASE';
  const image = locateQuestion(ctx.quiz, question.questionId)?.question.prompt.image;
  if (!image || image.reveal === 'none') return 'INVALID_PHASE';
  if (!Number.isInteger(input.step) || input.step < 0 || input.step > image.steps)
    return 'INVALID_PAYLOAD';
  if (question.imageStep === input.step) return NOOP;
  question.imageStep = input.step;
  return undefined;
};

/** Without a wrong answer the tile stays open and the turn unchanged; otherwise it ends the question. */
const closeQuestion: Handler<Command<'closeQuestion'>> = (state, _input, ctx, out) => {
  const question = state.progress.question;
  if (state.status !== 'running' || !question) return 'INVALID_PHASE';
  out.undo = { kind: 'closeQuestion' };
  if (question.wrongs > 0) finishQuestion(state, ctx, out);
  else state.progress.question = null;
  return undefined;
};

// ---------------------------------------------------------------------------------------------
// Players

/** The first valid buzz to reach the server wins (the original trusted the players' clocks). */
const buzz: Handler<PlayerInput<'buzz'>> = (state, input, ctx, out) => {
  const player = actorPlayer(state, ctx);
  if (!player) return 'FORBIDDEN';
  const question = state.progress.question;
  if (state.status !== 'running' || question?.phase !== 'buzz' || !question.buzzWindow)
    return 'INVALID_PHASE';
  if (input.windowId !== question.buzzWindow.id || ctx.now >= question.buzzWindow.endsAt)
    return 'STALE';
  const contestantId = contestantOfPlayer(state, player.id);
  if (contestantId === null || !isPlayerPresent(player)) return 'FORBIDDEN';
  if (question.attempted.includes(contestantId)) return 'INVALID_PHASE';

  question.phase = 'taken';
  question.by = contestantId;
  question.buzzedBy = player.id;
  question.attempted.push(contestantId);
  question.buzzWindow = null;
  question.answerTimer = null;
  out.fx.push({ type: 'buzzWon', playerId: player.id, contestantId });
  out.undo = { kind: 'buzz', name: player.name };
  return undefined;
};

const setCam: Handler<PlayerInput<'setCam'>> = (state, input, ctx) => {
  const player = actorPlayer(state, ctx);
  if (!player) return 'FORBIDDEN';
  if (player.cam === input.on) return NOOP;
  player.cam = input.on;
  return undefined;
};

/** The player's browser reports a loaded (or lost) clip; hosts see who is ready to play. */
const mediaReady: Handler<PlayerInput<'mediaReady'>> = (state, input, ctx) => {
  const player = actorPlayer(state, ctx);
  if (!player) return 'FORBIDDEN';
  const question = state.progress.question;
  if (state.status !== 'running' || !question) return 'INVALID_PHASE';
  if (input.openedAt !== question.openedAt) return 'STALE';
  if (input.slot === 'answer' && !question.revealed) return 'INVALID_PHASE';
  const current = player.mediaReady?.openedAt === question.openedAt ? player.mediaReady.slots : [];
  if (current.includes(input.slot) === input.ready) return NOOP;
  player.mediaReady = {
    openedAt: question.openedAt,
    slots: input.ready ? [...current, input.slot] : current.filter((slot) => slot !== input.slot),
  };
  return undefined;
};

// ---------------------------------------------------------------------------------------------
// System

const MAX_NAME_LENGTH = 64;

/** A player's (first) socket connected: joins the game or comes back. */
const connected: Handler<System<'connected'>> = (state, input, ctx) => {
  const info = input.player;
  const name = info.name.trim().slice(0, MAX_NAME_LENGTH);
  if (!info.id || !name) return 'INVALID_PAYLOAD';
  const existing = state.players[info.id];
  if (existing?.kicked) return 'FORBIDDEN';
  if (existing) {
    if (
      existing.presence === 'online' &&
      existing.name === name &&
      existing.avatarUrl === info.avatarUrl
    ) {
      return NOOP;
    }
    existing.presence = 'online';
    existing.disconnectedAt = null;
    existing.name = name;
    existing.avatarUrl = info.avatarUrl;
    return undefined;
  }
  if (activePlayers(state).length >= ctx.quiz.settings.maxPlayers) return 'GAME_FULL';
  const player: Player = {
    id: info.id,
    name,
    avatarUrl: info.avatarUrl,
    color: lobby.nextPlayerColor(state),
    presence: 'online',
    disconnectedAt: null,
    cam: false,
    teamId: null,
    kicked: false,
    joinedAt: ctx.now,
    mediaReady: null,
  };
  state.players[player.id] = player;
  state.seatOrder.push(player.id);
  if (state.mode === 'teams') player.teamId = lobby.smallestTeam(state)?.id ?? null;
  return undefined;
};

/** A player's last socket closed; they stay present for the grace period. */
const disconnected: Handler<System<'disconnected'>> = (state, input, ctx) => {
  const player = state.players[input.playerId];
  if (!player || player.kicked || player.presence !== 'online') return NOOP;
  player.presence = 'reconnecting';
  player.disconnectedAt = ctx.now;
  player.cam = false;
  // A reloaded page loads its clips again and reports them anew.
  player.mediaReady = null;
  return undefined;
};

/** Processes every deadline up to `now`, in chronological order. */
const tick: Handler<System<'tick'>> = (state, _input, ctx, out) => {
  let changed = false;
  for (let guard = 0; guard < 1000; guard++) {
    const deadline = earliestDeadline(state);
    if (!deadline || deadline.at > ctx.now) break;
    changed = true;
    const question = state.progress.question;
    switch (deadline.kind) {
      case 'answerTimer':
        if (question?.answerTimer) question.answerTimer.expired = true;
        out.fx.push({ type: 'timeUp', kind: 'answer' });
        break;
      case 'buzzWindow':
        out.fx.push({ type: 'timeUp', kind: 'buzz' });
        out.undo = { kind: 'timeUp' };
        finishQuestion(state, ctx, out);
        break;
      case 'playback': {
        const playback = question?.playback[deadline.slot];
        if (playback) endPlayback(playback);
        break;
      }
      case 'grace': {
        const player = state.players[deadline.playerId];
        if (player) player.presence = 'away';
        break;
      }
    }
  }
  return changed ? undefined : NOOP;
};
