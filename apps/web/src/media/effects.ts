/**
 * Short sound effects, synthesized with the Web Audio API: no files to load and no licences
 * to check. The audio context may only start after a click on the page (autoplay rules), so
 * `unlock()` runs on the first gesture; until then effects stay silent.
 */

export type EffectName = 'buzz' | 'right' | 'wrong' | 'timeUp' | 'finale';

interface Tone {
  type: OscillatorType;
  /** Hz; with `to` the pitch slides there. */
  from: number;
  to?: number;
  /** Seconds after the effect starts. */
  at: number;
  duration: number;
  gain: number;
  /** Low-pass filter in Hz, softens harsh waveforms. */
  filter?: number;
}

const note = (semitonesFromA4: number) => 440 * 2 ** (semitonesFromA4 / 12);
const C5 = note(3);
const E5 = note(7);
const G5 = note(10);
const C6 = note(15);
const G4 = note(-2);

const RECIPES: Record<EffectName, Tone[]> = {
  // A bright two-voice "bzzt".
  buzz: [
    { type: 'sawtooth', from: 196, at: 0, duration: 0.3, gain: 0.32, filter: 1600 },
    { type: 'square', from: 392, at: 0, duration: 0.3, gain: 0.1, filter: 2400 },
    { type: 'sine', from: 880, to: 1320, at: 0, duration: 0.09, gain: 0.18 },
  ],
  // A rising major arpeggio.
  right: [
    { type: 'triangle', from: C5, at: 0, duration: 0.22, gain: 0.32 },
    { type: 'triangle', from: E5, at: 0.09, duration: 0.22, gain: 0.32 },
    { type: 'triangle', from: G5, at: 0.18, duration: 0.24, gain: 0.32 },
    { type: 'triangle', from: C6, at: 0.27, duration: 0.42, gain: 0.3 },
  ],
  // Two falling, muffled tones.
  wrong: [
    { type: 'sawtooth', from: 311, to: 294, at: 0, duration: 0.24, gain: 0.3, filter: 900 },
    { type: 'sawtooth', from: 233, to: 208, at: 0.24, duration: 0.42, gain: 0.3, filter: 800 },
  ],
  // Three beeps, the last one longer.
  timeUp: [
    { type: 'square', from: 880, at: 0, duration: 0.1, gain: 0.14, filter: 3000 },
    { type: 'square', from: 880, at: 0.18, duration: 0.1, gain: 0.14, filter: 3000 },
    { type: 'square', from: 660, at: 0.36, duration: 0.34, gain: 0.16, filter: 2400 },
  ],
  // A short fanfare.
  finale: [
    { type: 'triangle', from: G4, at: 0, duration: 0.16, gain: 0.3 },
    { type: 'triangle', from: C5, at: 0.14, duration: 0.16, gain: 0.3 },
    { type: 'triangle', from: E5, at: 0.28, duration: 0.16, gain: 0.3 },
    { type: 'triangle', from: G5, at: 0.42, duration: 0.7, gain: 0.32 },
    { type: 'square', from: G5 / 2, at: 0.42, duration: 0.7, gain: 0.06, filter: 1800 },
  ],
};

export class SoundEffects {
  private context: AudioContext | null = null;

  /** Creates or resumes the audio context; call it from a click or key press. */
  unlock(): void {
    if (typeof AudioContext === 'undefined') return;
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') void this.context.resume().catch(() => undefined);
  }

  /** Plays an effect, `delay` seconds from now. */
  play(name: EffectName, volume: number, delay = 0): void {
    const context = this.context;
    if (!context || context.state !== 'running' || volume <= 0) return;
    const output = context.createGain();
    output.gain.value = volume;
    output.connect(context.destination);
    const start = context.currentTime + 0.01 + delay;
    for (const tone of RECIPES[name]) playTone(context, output, tone, start);
  }

  close(): void {
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }
}

function playTone(context: AudioContext, output: AudioNode, tone: Tone, start: number): void {
  const begin = start + tone.at;
  const end = begin + tone.duration;
  const oscillator = context.createOscillator();
  oscillator.type = tone.type;
  oscillator.frequency.setValueAtTime(tone.from, begin);
  if (tone.to !== undefined) oscillator.frequency.exponentialRampToValueAtTime(tone.to, end);

  // A quick attack and an exponential fade avoid clicks.
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, begin);
  envelope.gain.exponentialRampToValueAtTime(tone.gain, begin + 0.012);
  envelope.gain.exponentialRampToValueAtTime(0.0001, end);

  let last: AudioNode = oscillator;
  if (tone.filter !== undefined) {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = tone.filter;
    last.connect(filter);
    last = filter;
  }
  last.connect(envelope);
  envelope.connect(output);
  oscillator.start(begin);
  oscillator.stop(end + 0.05);
}
