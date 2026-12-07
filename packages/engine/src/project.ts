import {
  type ImageReveal,
  type QuizClip,
  type QuizDoc,
  type QuizImage,
  type QuizSide,
  type RevealVariant,
  revealVariant,
} from '@quizzer/shared';
import {
  activePlayers,
  contestantColor,
  contestantIds,
  contestantName,
  contestantOfPlayer,
  isContestantPresent,
  isPlayerPresent,
  membersOf,
} from './contestants';
import { clipBounds, locateQuestion } from './quiz';
import { computeScores, computeStandings, type Standing } from './scoring';
import type {
  AnswerTimer,
  Attempt,
  BuzzWindow,
  GameMode,
  GameState,
  GameStatus,
  MediaInfo,
  MediaSlot,
  OpenQuestion,
  Playback,
  Presence,
  QuestionPhase,
  UndoLabel,
} from './types';

/**
 * Role-specific views of the game state. Players and spectators never get unopened questions,
 * answers before the reveal, host notes, media of other questions, the full image of a
 * step-by-step reveal or categories of other rounds. Every field is copied explicitly; nothing
 * from the quiz is spread into a view.
 */

export type MediaVariant = 'main' | 'thumb' | 'poster' | RevealVariant;

/** Turns a media ID into a (signed) URL. */
export type MediaUrlResolver = (mediaId: string, variant: MediaVariant) => string;

export interface ProjectionContext {
  quiz: QuizDoc;
  mediaUrl: MediaUrlResolver;
  media?: MediaInfo;
}

export interface ViewPlayer {
  id: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  presence: Presence;
  cam: boolean;
  teamId: string | null;
  contestantId: string | null;
}

export interface ViewTeam {
  id: string;
  name: string;
  color: string;
  memberIds: string[];
}

export interface ViewContestant {
  id: string;
  name: string;
  color: string;
  score: number;
  present: boolean;
}

export interface ViewTile {
  points: number;
  used: boolean;
}

export interface ViewCategory {
  name: string;
  tiles: ViewTile[];
}

export interface ViewImage {
  /** What players see right now: an obscured stage, or the full image once revealed. */
  url: string;
  reveal: ImageReveal;
  step: number;
  steps: number;
  final: boolean;
  /** The full image; only in the host view. */
  fullUrl: string | null;
}

export type ViewClip =
  | { kind: 'audio'; url: string; startMs: number; endMs: number | null }
  | {
      kind: 'video';
      url: string;
      /** Omitted for sound-only videos, where a frame could give the answer away. */
      posterUrl: string | null;
      startMs: number;
      endMs: number | null;
      hideVideo: boolean;
    }
  | { kind: 'youtube'; videoId: string; startMs: number; endMs: number | null; hideVideo: boolean };

export interface ViewSide {
  text: string;
  image: ViewImage | null;
  clip: ViewClip | null;
  playback: Playback | null;
}

export type ViewAttempt = Pick<Attempt, 'contestantId' | 'playerId' | 'kind' | 'correct' | 'delta'>;

export interface ViewQuestion {
  roundIndex: number;
  categoryIndex: number;
  rowIndex: number;
  categoryName: string;
  points: number;
  phase: QuestionPhase;
  by: string | null;
  buzzedBy: string | null;
  attempted: string[];
  wrongs: number;
  attempts: ViewAttempt[];
  answerTimer: AnswerTimer | null;
  buzzWindow: BuzzWindow | null;
  revealed: boolean;
  /** When the question was opened; players name it when they report loaded clips. */
  openedAt: number;
  prompt: ViewSide;
  /** null for players until the host reveals the answer. */
  answer: ViewSide | null;
}

export interface HostQuestion extends ViewQuestion {
  questionId: string;
  answer: ViewSide;
  hostNotes: string;
  /** Players whose browsers have loaded the clip of each slot. */
  ready: Record<MediaSlot, string[]>;
}

export interface ViewResult {
  status: 'finished' | 'aborted';
  recorded: boolean;
  standings: Standing[];
}

interface ViewBase {
  status: GameStatus;
  mode: GameMode;
  maxPlayers: number;
  roundIndex: number;
  roundCount: number;
  roundName: string;
  board: ViewCategory[];
  players: ViewPlayer[];
  teams: ViewTeam[];
  contestants: ViewContestant[];
  turn: string | null;
  teamPickOpen: boolean;
  finale: { standings: Standing[] } | null;
  result: ViewResult | null;
}

export interface PlayerView extends ViewBase {
  role: 'player' | 'spectator';
  question: ViewQuestion | null;
  you: { playerId: string; contestantId: string | null; canBuzz: boolean } | null;
}

export interface HostRoundOverview {
  name: string;
  categories: { name: string; tiles: { questionId: string; points: number; used: boolean }[] }[];
}

export interface HostView extends ViewBase {
  role: 'host';
  question: HostQuestion | null;
  displaced: string | null;
  roundAnswered: number;
  rounds: HostRoundOverview[];
  /** What undo would take back; the undo stack lives in the game session, not in the state. */
  undo: UndoLabel | null;
  /** Length of the answer timer the host can start; 0 when the quiz has none. */
  answerTimerSec: number;
}

export type GameView = PlayerView | HostView;

function projectImage(
  image: QuizImage,
  step: number,
  ctx: ProjectionContext,
  forHost: boolean,
): ViewImage {
  const mode = image.reveal;
  const final = mode === 'none' || step >= image.steps;
  const shownStep = final ? image.steps : Math.max(0, step);
  return {
    url: ctx.mediaUrl(
      image.mediaId,
      final ? 'main' : revealVariant({ mode, steps: image.steps, stage: shownStep }),
    ),
    reveal: image.reveal,
    step: shownStep,
    steps: image.steps,
    final,
    fullUrl: forHost ? ctx.mediaUrl(image.mediaId, 'main') : null,
  };
}

function projectClip(clip: QuizClip, ctx: ProjectionContext): ViewClip {
  const { startMs, endMs } = clipBounds(clip, ctx.media);
  switch (clip.kind) {
    case 'audio':
      return { kind: 'audio', url: ctx.mediaUrl(clip.mediaId, 'main'), startMs, endMs };
    case 'video':
      return {
        kind: 'video',
        url: ctx.mediaUrl(clip.mediaId, 'main'),
        posterUrl: clip.hideVideo ? null : ctx.mediaUrl(clip.mediaId, 'poster'),
        startMs,
        endMs,
        hideVideo: clip.hideVideo,
      };
    case 'youtube':
      return { kind: 'youtube', videoId: clip.videoId, startMs, endMs, hideVideo: clip.hideVideo };
  }
}

function projectSide(
  side: QuizSide,
  imageStep: number,
  playback: Playback | undefined,
  ctx: ProjectionContext,
  forHost: boolean,
): ViewSide {
  return {
    text: side.text,
    image: side.image ? projectImage(side.image, imageStep, ctx, forHost) : null,
    clip: side.clip ? projectClip(side.clip, ctx) : null,
    playback: side.clip && playback ? { ...playback } : null,
  };
}

function projectQuestion(
  state: GameState,
  question: OpenQuestion,
  ctx: ProjectionContext,
  forHost: boolean,
) {
  const location = locateQuestion(ctx.quiz, question.questionId);
  const quizQuestion = location?.question;
  const emptySide: QuizSide = { text: '' };
  const category = ctx.quiz.rounds[question.roundIndex]?.categories[question.categoryIndex];
  const showAnswer = forHost || question.revealed;
  const view: ViewQuestion = {
    roundIndex: question.roundIndex,
    categoryIndex: question.categoryIndex,
    rowIndex: question.rowIndex,
    categoryName: category?.name ?? '',
    points: question.points,
    phase: question.phase,
    by: question.by,
    buzzedBy: question.buzzedBy,
    attempted: [...question.attempted],
    wrongs: question.wrongs,
    attempts: state.progress.attempts
      .filter((attempt) => attempt.questionId === question.questionId)
      .map(({ contestantId, playerId, kind, correct, delta }) => ({
        contestantId,
        playerId,
        kind,
        correct,
        delta,
      })),
    answerTimer: question.answerTimer ? { ...question.answerTimer } : null,
    buzzWindow: question.buzzWindow ? { ...question.buzzWindow } : null,
    revealed: question.revealed,
    openedAt: question.openedAt,
    prompt: projectSide(
      quizQuestion?.prompt ?? emptySide,
      question.imageStep,
      question.playback.prompt,
      ctx,
      forHost,
    ),
    answer: showAnswer
      ? projectSide(
          quizQuestion?.answer ?? emptySide,
          Infinity,
          question.playback.answer,
          ctx,
          forHost,
        )
      : null,
  };
  return { view, quizQuestion };
}

function projectBase(state: GameState, ctx: ProjectionContext): ViewBase {
  const progress = state.progress;
  const round = ctx.quiz.rounds[progress.roundIndex];
  const scores = computeScores(state);
  const ended = state.status === 'finished' || state.status === 'aborted';
  return {
    status: state.status,
    mode: state.mode,
    maxPlayers: ctx.quiz.settings.maxPlayers,
    roundIndex: progress.roundIndex,
    roundCount: ctx.quiz.rounds.length,
    roundName: round?.name ?? '',
    board: (round?.categories ?? []).map((category) => ({
      name: category.name,
      tiles: category.questions.map((question, row) => ({
        points: round?.rowPoints[row] ?? 0,
        used: question.id in progress.tiles,
      })),
    })),
    players: activePlayers(state).map((player) => ({
      id: player.id,
      name: player.name,
      avatarUrl: player.avatarUrl,
      color: player.color,
      presence: player.presence,
      cam: player.cam,
      teamId: state.mode === 'teams' ? player.teamId : null,
      contestantId: contestantOfPlayer(state, player.id),
    })),
    teams:
      state.mode === 'teams'
        ? state.teams.map((team) => ({
            id: team.id,
            name: team.name,
            color: team.color,
            memberIds: membersOf(state, team.id).map((p) => p.id),
          }))
        : [],
    contestants: contestantIds(state).map((id) => ({
      id,
      name: contestantName(state, id),
      color: contestantColor(state, id),
      score: scores.get(id) ?? 0,
      present: isContestantPresent(state, id),
    })),
    turn: progress.turn,
    teamPickOpen: state.teamPickOpen,
    finale: progress.finale && !ended ? { standings: computeStandings(state) } : null,
    result:
      state.status === 'finished' || state.status === 'aborted'
        ? { status: state.status, recorded: state.recorded, standings: computeStandings(state) }
        : null,
  };
}

function readyPlayers(state: GameState, question: OpenQuestion, slot: MediaSlot): string[] {
  return activePlayers(state)
    .filter(
      (player) =>
        player.mediaReady?.openedAt === question.openedAt && player.mediaReady.slots.includes(slot),
    )
    .map((player) => player.id);
}

/** View for a player (`viewerId` is their user ID) or a spectator (`viewerId` null). */
export function projectForPlayer(
  state: GameState,
  ctx: ProjectionContext,
  viewerId: string | null,
): PlayerView {
  const base = projectBase(state, ctx);
  const question = state.progress.question;
  const player = viewerId === null ? undefined : state.players[viewerId];
  const isPlayer = player !== undefined && !player.kicked;
  let you: PlayerView['you'] = null;
  if (isPlayer) {
    const contestantId = contestantOfPlayer(state, player.id);
    const canBuzz =
      state.status === 'running' &&
      question?.phase === 'buzz' &&
      question.buzzWindow !== null &&
      contestantId !== null &&
      !question.attempted.includes(contestantId) &&
      isPlayerPresent(player);
    you = { playerId: player.id, contestantId, canBuzz };
  }
  return {
    ...base,
    role: isPlayer ? 'player' : 'spectator',
    question:
      question && state.status === 'running'
        ? projectQuestion(state, question, ctx, false).view
        : null,
    you,
  };
}

/** View for hosts and co-hosts: additionally answers, notes and the boards of all rounds. */
export function projectForHost(
  state: GameState,
  ctx: ProjectionContext,
  undo: UndoLabel | null = null,
): HostView {
  const base = projectBase(state, ctx);
  const question = state.progress.question;
  let hostQuestion: HostQuestion | null = null;
  if (question && state.status === 'running') {
    const { view, quizQuestion } = projectQuestion(state, question, ctx, true);
    hostQuestion = {
      ...view,
      questionId: question.questionId,
      answer: view.answer ?? { text: '', image: null, clip: null, playback: null },
      hostNotes: quizQuestion?.hostNotes ?? '',
      ready: {
        prompt: readyPlayers(state, question, 'prompt'),
        answer: readyPlayers(state, question, 'answer'),
      },
    };
  }
  return {
    ...base,
    role: 'host',
    question: hostQuestion,
    displaced: state.progress.displaced,
    roundAnswered: state.progress.roundAnswered,
    rounds: ctx.quiz.rounds.map((round) => ({
      name: round.name,
      categories: round.categories.map((category) => ({
        name: category.name,
        tiles: category.questions.map((q, row) => ({
          questionId: q.id,
          points: round.rowPoints[row] ?? 0,
          used: q.id in state.progress.tiles,
        })),
      })),
    })),
    undo,
    answerTimerSec: ctx.quiz.settings.answerTimerSec,
  };
}
