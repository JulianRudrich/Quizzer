import { type AppSocket, pingClock } from './socket';

interface Sample {
  rtt: number;
  offset: number;
}

const INITIAL_PINGS = 5;
const MAX_SAMPLES = 10;
export const RESYNC_MS = 60_000;

type ClockSocket = Pick<AppSocket, 'timeout' | 'connected' | 'on' | 'off'>;

/**
 * Estimates the server's time, so countdowns end at the same moment on every screen. Each
 * ping gives `offset = ts − (t0 + rtt / 2)`; the sample with the shortest round trip is the
 * most precise one. Five pings after connecting, then one per minute.
 */
export class ServerClock {
  private samples: Sample[] = [];
  private offset = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  /** Bumped on stop and reconnect: answers to older pings are dropped. */
  private generation = 0;

  constructor(
    private readonly socket: ClockSocket,
    private readonly now: () => number = () => Date.now(),
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.socket.on('connect', this.onConnect);
    if (this.socket.connected) void this.burst();
    this.timer = setInterval(() => void this.sample(), RESYNC_MS);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.generation += 1;
    this.socket.off('connect', this.onConnect);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The server's current time in ms since the epoch, as well as it is known. */
  serverNow(): number {
    return this.now() + this.offset;
  }

  private readonly onConnect = () => {
    // Another route to the server may have another delay.
    this.generation += 1;
    this.samples = [];
    void this.burst();
  };

  private async burst(): Promise<void> {
    const generation = this.generation;
    for (let i = 0; i < INITIAL_PINGS && this.running && generation === this.generation; i++) {
      await this.sample();
    }
  }

  private async sample(): Promise<void> {
    if (!this.running || !this.socket.connected) return;
    const generation = this.generation;
    const t0 = this.now();
    try {
      const pong = await pingClock(this.socket, t0, 5000);
      if (generation !== this.generation || pong.t0 !== t0) return;
      const rtt = Math.max(0, this.now() - t0);
      this.samples.push({ rtt, offset: pong.ts - (t0 + rtt / 2) });
      if (this.samples.length > MAX_SAMPLES) this.samples.shift();
      let best = this.samples[0]!;
      for (const sample of this.samples) if (sample.rtt < best.rtt) best = sample;
      this.offset = best.offset;
    } catch {
      // No answer in time: keep the estimate we have.
    }
  }
}
