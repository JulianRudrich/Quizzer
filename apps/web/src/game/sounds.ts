import type { Effect } from '@quizzer/engine';
import { useEffect } from 'react';
import type { EffectName } from '../media/effects';
import type { MediaPool } from '../media/pool';
import { soundSettings } from '../media/settings';
import type { GameSession } from './session';

/** Seconds between sounds that arrive together (the last answer, then the finale). */
export const SOUND_GAP_S = 0.75;

/** The sounds of the game's effects, in order. */
export function effectSounds(fx: Effect[]): EffectName[] {
  const names: EffectName[] = [];
  for (const effect of fx) {
    switch (effect.type) {
      case 'buzzWon':
        names.push('buzz');
        break;
      case 'judged':
        names.push(effect.correct ? 'right' : 'wrong');
        break;
      case 'timeUp':
        names.push('timeUp');
        break;
      case 'finale':
        names.push('finale');
        break;
      default:
        break;
    }
  }
  return names;
}

/** Plays the game's sound effects (unless switched off on this device). */
export function useGameSounds(session: GameSession, pool: MediaPool): void {
  useEffect(
    () =>
      session.onEffects((fx) => {
        const { effects, volume } = soundSettings.getState();
        if (!effects) return;
        effectSounds(fx).forEach((name, index) =>
          pool.effects.play(name, volume, index * SOUND_GAP_S),
        );
      }),
    [session, pool],
  );
}

/**
 * Every click or key press on the game page lets the page play sound: browsers allow audio
 * only after a gesture, and Safari only on elements that were started from one.
 */
export function useMediaUnlock(pool: MediaPool): void {
  useEffect(() => {
    const unlock = () => pool.unlock();
    // pointerdown counts as a gesture for mice, pointerup for touch.
    const events = ['pointerdown', 'pointerup', 'keydown'] as const;
    for (const type of events) window.addEventListener(type, unlock, true);
    return () => {
      for (const type of events) window.removeEventListener(type, unlock, true);
    };
  }, [pool]);
}
