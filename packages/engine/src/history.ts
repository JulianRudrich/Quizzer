import type {
  HistoryAdjustment,
  HistoryAttempt,
  HistoryClip,
  HistoryImage,
  HistoryRound,
  HistorySide,
  HistoryStanding,
  QuizClip,
  QuizDoc,
  QuizSide,
} from '@quizzer/shared';
import { contestantColor, contestantName, membersOf } from './contestants';
import { clipBounds } from './quiz';
import { computeStandings } from './scoring';
import type { Attempt, GameState, MediaInfo } from './types';

/** Signed URL of a file variant, or null when the file is not available (any more). */
export type HistoryMediaUrl = (
  mediaId: string,
  variant: 'main' | 'thumb' | 'poster',
) => string | null;

export interface HistoryContext {
  /** The quiz as played (the game's snapshot). */
  quiz: QuizDoc;
  mediaUrl: HistoryMediaUrl;
  media?: MediaInfo;
}

/** The report of an ended game, for the history page. */
export interface HistoryReport {
  standings: HistoryStanding[];
  rounds: HistoryRound[];
  adjustments: HistoryAdjustment[];
}

function historyImage(mediaId: string, ctx: HistoryContext): HistoryImage | null {
  const url = ctx.mediaUrl(mediaId, 'main');
  const thumbUrl = ctx.mediaUrl(mediaId, 'thumb');
  return url && thumbUrl ? { url, thumbUrl } : null;
}

function historyClip(clip: QuizClip, ctx: HistoryContext): HistoryClip | null {
  const bounds = clipBounds(clip, ctx.media);
  switch (clip.kind) {
    case 'audio': {
      const url = ctx.mediaUrl(clip.mediaId, 'main');
      return url ? { kind: 'audio', url, ...bounds } : null;
    }
    case 'video': {
      const url = ctx.mediaUrl(clip.mediaId, 'main');
      if (!url) return null;
      const posterUrl = ctx.mediaUrl(clip.mediaId, 'poster');
      return { kind: 'video', url, posterUrl, hideVideo: clip.hideVideo, ...bounds };
    }
    case 'youtube':
      return { kind: 'youtube', videoId: clip.videoId, hideVideo: clip.hideVideo, ...bounds };
  }
}

function historySide(side: QuizSide, ctx: HistoryContext): HistorySide {
  return {
    text: side.text,
    image: side.image ? historyImage(side.image.mediaId, ctx) : null,
    clip: side.clip ? historyClip(side.clip, ctx) : null,
  };
}

/**
 * What everyone may see of an ended game: the standings, every played question with both
 * sides and the judged answers, and the corrections. Questions nobody played keep their content
 * (an author may still use them in another game), and of rounds without a played question
 * nothing is shown. Host notes never appear.
 */
export function projectHistory(state: GameState, ctx: HistoryContext): HistoryReport {
  const name = (contestantId: string) => contestantName(state, contestantId);
  const color = (contestantId: string) => contestantColor(state, contestantId);
  const played = (questionId: string) => Object.hasOwn(state.progress.tiles, questionId);

  const attempts = new Map<string, Attempt[]>();
  for (const attempt of state.progress.attempts) {
    const list = attempts.get(attempt.questionId) ?? [];
    list.push(attempt);
    attempts.set(attempt.questionId, list);
  }
  const toAttempt = (attempt: Attempt): HistoryAttempt => ({
    contestant: name(attempt.contestantId),
    player:
      state.mode === 'teams' && attempt.playerId !== null
        ? (state.players[attempt.playerId]?.name ?? null)
        : null,
    color: color(attempt.contestantId),
    kind: attempt.kind,
    correct: attempt.correct,
    delta: attempt.delta,
  });

  const rounds = ctx.quiz.rounds.map((round): HistoryRound => {
    if (!round.categories.some((category) => category.questions.some((q) => played(q.id)))) {
      return { name: null, categories: null };
    }
    return {
      name: round.name,
      categories: round.categories.map((category) => ({
        name: category.name,
        questions: category.questions.map((question, row) => {
          const points = round.rowPoints[row] ?? 0;
          if (!played(question.id)) {
            return { points, played: false, prompt: null, answer: null, attempts: [] };
          }
          return {
            points,
            played: true,
            prompt: historySide(question.prompt, ctx),
            answer: historySide(question.answer, ctx),
            attempts: (attempts.get(question.id) ?? []).map(toAttempt),
          };
        }),
      })),
    };
  });

  return {
    standings: computeStandings(state).map((standing) => ({
      name: standing.name,
      color: standing.color,
      score: standing.score,
      rank: standing.rank,
      winner: standing.winner,
      members:
        state.mode === 'teams'
          ? membersOf(state, standing.contestantId).map((player) => player.name)
          : [],
    })),
    rounds,
    adjustments: state.progress.adjustments.map((adjustment) => ({
      contestant: name(adjustment.contestantId),
      color: color(adjustment.contestantId),
      delta: adjustment.delta,
    })),
  };
}
