import type { QuizDoc } from '@quizzer/shared';
import { activePlayers, isContestantPresent, presentContestants } from '../contestants';
import type { PlayerView } from '../project';
import { allQuestionIds, locateQuestion } from '../quiz';
import { computeScores } from '../scoring';
import { nextDeadline } from '../timers';
import type { GameState } from '../types';

/** Returns every violated invariant of a game state (empty when all hold). */
export function invariantViolations(state: GameState, quiz: QuizDoc): string[] {
  const problems: string[] = [];
  const fail = (message: string) => problems.push(message);
  const progress = state.progress;
  const question = progress.question;
  const questionIds = new Set(allQuestionIds(quiz));

  // Roster
  const active = activePlayers(state).map((p) => p.id);
  const notKicked = Object.values(state.players)
    .filter((p) => !p.kicked)
    .map((p) => p.id);
  if (new Set(state.seatOrder).size !== state.seatOrder.length) fail('seat order has duplicates');
  if ([...notKicked].sort().join() !== [...active].sort().join())
    fail('seat order does not match active players');
  for (const player of Object.values(state.players)) {
    if (player.kicked && player.presence !== 'away') fail(`kicked ${player.id} is not away`);
    if (player.presence === 'reconnecting' && player.disconnectedAt === null)
      fail(`${player.id} lacks disconnectedAt`);
    if (
      state.mode === 'teams' &&
      !player.kicked &&
      !state.teams.some((t) => t.id === player.teamId)
    ) {
      fail(`${player.id} has no team`);
    }
  }

  // Turn: always someone present, or nobody when nobody is there (checked outside questions)
  if (state.status === 'running' && !question) {
    if (progress.turn !== null && !isContestantPresent(state, progress.turn))
      fail(`turn holder ${progress.turn} absent`);
    if (progress.turn === null && presentContestants(state).length > 0) fail('nobody has the turn');
  }

  // Tiles and attempts
  for (const id of Object.keys(progress.tiles))
    if (!questionIds.has(id)) fail(`unknown tile ${id}`);
  const finishedInRound = Object.keys(progress.tiles).filter(
    (id) => locateQuestion(quiz, id)?.roundIndex === progress.roundIndex,
  ).length;
  if (progress.roundAnswered > finishedInRound)
    fail('roundAnswered exceeds finished tiles of the round');
  const triesPerQuestion = new Map<string, Set<string>>();
  for (const attempt of progress.attempts) {
    if (!(attempt.questionId in progress.tiles) && attempt.questionId !== question?.questionId) {
      fail(`attempt for unplayed question ${attempt.questionId}`);
    }
    const tries = triesPerQuestion.get(attempt.questionId) ?? new Set();
    if (tries.has(attempt.contestantId))
      fail(`${attempt.contestantId} answered ${attempt.questionId} twice`);
    tries.add(attempt.contestantId);
    triesPerQuestion.set(attempt.questionId, tries);
  }

  // Open question
  if (question) {
    if (state.status !== 'running') fail('question open outside a running game');
    if (question.questionId in progress.tiles) fail('open question is already used');
    if (locateQuestion(quiz, question.questionId)?.roundIndex !== progress.roundIndex)
      fail('question from another round');
    if (new Set(question.attempted).size !== question.attempted.length)
      fail('attempted has duplicates');
    if (question.by !== null && !question.attempted.includes(question.by))
      fail('answering contestant not in attempted');
    if ((question.phase === 'buzz') !== (question.buzzWindow !== null))
      fail('buzz window does not match phase');
    if (question.phase === 'buzz' && (question.by !== null || question.answerTimer !== null))
      fail('buzz phase with answerer or timer');
    if (question.phase === 'taken' && (question.by === null || question.buzzedBy === null))
      fail('taken without buzzer');
    for (const attempt of progress.attempts) {
      if (
        attempt.questionId === question.questionId &&
        !question.attempted.includes(attempt.contestantId)
      ) {
        fail(`attempt by ${attempt.contestantId} not marked as attempted`);
      }
    }
  }

  // Scores are exactly the deltas plus the corrections
  const scores = computeScores(state);
  const total = [...scores.values()].reduce((sum, score) => sum + score, 0);
  const deltas =
    progress.attempts.reduce((sum, a) => sum + a.delta, 0) +
    progress.adjustments.reduce((sum, a) => sum + a.delta, 0);
  if (total !== deltas) fail(`scores (${total}) differ from deltas (${deltas})`);

  const deadline = nextDeadline(state);
  if (deadline !== null && !Number.isFinite(deadline)) fail('deadline is not finite');
  return problems;
}

/**
 * Searches a player or spectator view for anything that must stay hidden, using the tokens of
 * the test fixtures (see fixtures.ts).
 */
export function secrecyLeaks(view: PlayerView, state: GameState, quiz: QuizDoc): string[] {
  const json = JSON.stringify(view);
  const leaks: string[] = [];
  const open = state.status === 'running' ? state.progress.question : null;
  if (json.includes('«N:')) leaks.push('host notes');

  quiz.rounds.forEach((round, roundIndex) => {
    if (roundIndex === state.progress.roundIndex) return;
    if (json.includes(`«R:${round.id}»`)) leaks.push(`name of round ${round.id}`);
    for (const category of round.categories) {
      if (json.includes(`«C:${category.id}»`))
        leaks.push(`category ${category.id} of another round`);
    }
  });

  for (const id of allQuestionIds(quiz)) {
    const question = locateQuestion(quiz, id)?.question;
    if (!question) continue;
    if (open?.questionId !== id) {
      // Unopened or finished: not even the ID (it is part of every token and media ID).
      if (json.includes(id)) leaks.push(`question ${id} is not open`);
      continue;
    }
    if (!open.revealed) {
      if (json.includes(`«A:${id}»`)) leaks.push(`answer text of ${id}`);
      if (json.includes(`img-a-${id}`) || json.includes(`aud-a-${id}`))
        leaks.push(`answer media of ${id}`);
    }
    const image = question.prompt.image;
    if (
      image &&
      image.reveal !== 'none' &&
      open.imageStep < image.steps &&
      json.includes(`/m/${image.mediaId}/main`)
    ) {
      leaks.push(`full image of ${id} before the end of the reveal`);
    }
    if (
      question.prompt.clip?.kind === 'video' &&
      question.prompt.clip.hideVideo &&
      json.includes('/poster')
    ) {
      leaks.push(`poster of sound-only video ${id}`);
    }
  }
  return leaks;
}
