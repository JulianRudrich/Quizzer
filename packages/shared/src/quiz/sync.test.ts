import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { IdFactory } from '../ids';
import {
  editableQuiz,
  type OpIntent,
  opIntent,
  resolveIntent,
  sequentialIds,
  startQuiz,
} from '../testing/quiz';
import { applyOps, applyOpsLenient, type EditableQuiz, type QuizOp } from './ops';
import { type AppliedBatch, type OpBatch, QuizSyncState } from './sync';

const base = editableQuiz();
const firstCategory = base.doc.rounds[0]!.categories[0]!;
const qid = (row: number) => firstCategory.questions[row]!.id;
const setPrompt = (questionId: string, text: string): QuizOp => ({
  type: 'setQuestion',
  questionId,
  prompt: { text },
});

function promptText(quiz: EditableQuiz, questionId: string): string | undefined {
  for (const round of quiz.doc.rounds) {
    for (const category of round.categories) {
      const question = category.questions.find((q) => q.id === questionId);
      if (question) return question.prompt.text;
    }
  }
  return undefined;
}

function applied(batch: OpBatch, version: number, clientId = 'client-a'): AppliedBatch {
  return { version, ops: batch.ops, clientId, batchId: batch.id };
}

describe('QuizSyncState', () => {
  it('shows edits at once and confirms them when the server applied them', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    expect(sync.edit(setPrompt(qid(0), 'Hallo'))).toBe(true);
    expect(promptText(sync.view, qid(0))).toBe('Hallo');
    expect(promptText(sync.confirmed, qid(0))).toBe('');
    expect(sync.dirty).toBe(true);

    const batch = sync.takeBatch()!;
    expect(batch).toEqual({ id: 1, ops: [setPrompt(qid(0), 'Hallo')] });
    expect(sync.takeBatch()).toBeNull();
    expect(sync.applied(applied(batch, 1))).toBe('ok');
    expect(sync.dirty).toBe(false);
    expect(sync.version).toBe(1);
    expect(promptText(sync.confirmed, qid(0))).toBe('Hallo');
  });

  it('merges keystrokes into one op per field', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    const rename = (name: string): QuizOp => ({
      type: 'renameCategory',
      categoryId: firstCategory.id,
      name,
    });
    sync.edit(setPrompt(qid(0), 'H'));
    sync.edit(setPrompt(qid(0), 'Ha'));
    sync.edit({ type: 'setQuestion', questionId: qid(0), answer: { text: 'A' } });
    sync.edit(rename('M'));
    sync.edit(rename('Mu'));
    sync.edit(setPrompt(qid(0), 'Hal'));
    expect(sync.takeBatch()?.ops).toEqual([
      { type: 'setQuestion', questionId: qid(0), prompt: { text: 'Ha' }, answer: { text: 'A' } },
      rename('Mu'),
      setPrompt(qid(0), 'Hal'),
    ]);
  });

  it('merges the fields of a side, removals included', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    const image = { mediaId: 'img', reveal: 'none' as const, steps: 4 };
    sync.edit({ type: 'setQuestion', questionId: qid(0), prompt: { image } });
    sync.edit(setPrompt(qid(0), 'Wer ist das?'));
    expect(sync.takeBatch()?.ops).toEqual([
      { type: 'setQuestion', questionId: qid(0), prompt: { image, text: 'Wer ist das?' } },
    ]);
    sync.edit({ type: 'setQuestion', questionId: qid(0), prompt: { image } });
    sync.edit({ type: 'setQuestion', questionId: qid(0), prompt: { image: null } });
    expect(sync.takeBatch()?.ops).toEqual([
      { type: 'setQuestion', questionId: qid(0), prompt: { image: null } },
    ]);
  });

  it('refuses invalid edits and edits that do not fit', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    expect(sync.edit(setPrompt('gone', 'x'))).toBe(false);
    expect(sync.edit({ type: 'setMeta', title: '   ' })).toBe(false);
    expect(sync.dirty).toBe(false);
  });

  it('keeps a trailing space in the title while typing', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    sync.edit({ type: 'setMeta', title: 'Mein ' });
    expect(sync.view.title).toBe('Mein ');
  });

  it("replays local edits on top of other authors' batches", () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    sync.edit(setPrompt(qid(0), 'mine'));
    const mine = sync.takeBatch()!;
    sync.edit(setPrompt(qid(1), 'typing'));

    const theirs: AppliedBatch = {
      version: 1,
      ops: [{ type: 'setMeta', title: 'Remote' }, setPrompt(qid(0), 'theirs')],
      clientId: 'client-b',
      batchId: 1,
    };
    expect(sync.applied(theirs)).toBe('ok');
    expect(sync.view.title).toBe('Remote');
    // Our edit reaches the server after theirs, so it wins in the view as it will there.
    expect(promptText(sync.view, qid(0))).toBe('mine');
    expect(promptText(sync.confirmed, qid(0))).toBe('theirs');

    expect(sync.applied(applied(mine, 2))).toBe('ok');
    expect(promptText(sync.confirmed, qid(0))).toBe('mine');
    expect(promptText(sync.view, qid(1))).toBe('typing');
    expect(sync.dirty).toBe(true);
  });

  it('drops local edits of things another author removed', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    sync.edit(setPrompt(qid(0), 'mine'));
    const removal: AppliedBatch = {
      version: 1,
      ops: [{ type: 'removeCategory', categoryId: firstCategory.id }],
      clientId: 'client-b',
      batchId: 1,
    };
    expect(sync.applied(removal)).toBe('ok');
    expect(promptText(sync.view, qid(0))).toBeUndefined();
    expect(sync.edit(setPrompt(qid(0), 'more'))).toBe(false);
  });

  it('ignores batches it already has and asks for a resync after a gap', () => {
    const sync = new QuizSyncState(base, 5, 'client-a');
    const remote = (version: number): AppliedBatch => ({
      version,
      ops: [],
      clientId: 'client-b',
      batchId: version,
    });
    expect(sync.applied(remote(5))).toBe('ok');
    expect(sync.applied(remote(7))).toBe('resync');
    expect(sync.version).toBe(5);
  });

  it('asks for a resync when a batch does not fit the confirmed quiz', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    const stale: AppliedBatch = {
      version: 1,
      ops: [setPrompt('gone', 'x')],
      clientId: 'client-b',
      batchId: 1,
    };
    expect(sync.applied(stale)).toBe('resync');
    expect(sync.version).toBe(0);
  });

  it('a confirmed own batch settles the pending ones before it', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    sync.edit(setPrompt(qid(0), 'one'));
    sync.takeBatch();
    sync.edit(setPrompt(qid(1), 'two'));
    const two = sync.takeBatch()!;
    // Batch 1 was refused, and the answer was lost with the connection.
    expect(sync.applied(applied(two, 1))).toBe('ok');
    expect(sync.pendingBatches).toEqual([]);
    expect(promptText(sync.view, qid(0))).toBe('');
    expect(promptText(sync.view, qid(1))).toBe('two');
  });

  it('asks for a resync when an own batch is unknown', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    expect(sync.applied({ version: 1, ops: [], clientId: 'client-a', batchId: 4 })).toBe('resync');
  });

  it('discards refused batches', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    sync.edit(setPrompt(qid(0), 'refused'));
    const batch = sync.takeBatch()!;
    sync.discard(99);
    expect(promptText(sync.view, qid(0))).toBe('refused');
    sync.discard(batch.id);
    expect(promptText(sync.view, qid(0))).toBe('');
    expect(sync.dirty).toBe(false);
  });

  it('reset keeps unsent edits and the batches the server has not applied', () => {
    const sync = new QuizSyncState(base, 0, 'client-a');
    sync.edit(setPrompt(qid(0), 'one'));
    const one = sync.takeBatch()!;
    sync.edit(setPrompt(qid(1), 'two'));
    const two = sync.takeBatch()!;
    sync.edit(setPrompt(qid(2), 'three'));

    // Reloaded after a reconnect: the server had applied batch 1 and someone else's edit.
    const reloaded = applyOps(base, [...one.ops, { type: 'setMeta', title: 'Remote' }]);
    if (!reloaded.ok) throw new Error('fixture');
    sync.reset(reloaded.quiz, 2, one.id);

    expect(sync.version).toBe(2);
    expect(sync.pendingBatches).toEqual([two]);
    expect(sync.view.title).toBe('Remote');
    expect(['one', 'two', 'three'].map((_, row) => promptText(sync.view, qid(row)))).toEqual([
      'one',
      'two',
      'three',
    ]);
    expect(sync.takeBatch()?.id).toBe(3);
  });
});

// Convergence ------------------------------------------------------------------------------------

/**
 * A server as the real one behaves, in memory: batches in arrival order, applied leniently,
 * one version each, broadcast to every connected editor (the author included), deduplicated
 * by the last batch ID per client. Connections deliver in order; a lost connection delivers a
 * prefix of what was in flight, possibly late (interleaved with the new connection).
 */
type ClientEvent =
  | { kind: 'applied'; batch: AppliedBatch }
  | { kind: 'ack'; batchId: number; outcome: 'ok' | 'duplicate' | 'refused' };

interface SimClient {
  index: number;
  sync: QuizSyncState;
  newId: IdFactory;
  connected: boolean;
  epoch: number;
  inbox: ClientEvent[];
  /** Messages in flight to the server, per connection. */
  inFlight: Map<number, OpBatch[]>;
}

type Action =
  | { kind: 'edit'; client: number; intent: OpIntent }
  | { kind: 'flush'; client: number }
  | { kind: 'deliver'; client: number; queue: number }
  | { kind: 'receive'; client: number }
  | { kind: 'disconnect'; client: number; keep: number }
  | { kind: 'reconnect'; client: number }
  | { kind: 'fail'; client: number };

const CLIENTS = 3;

const action: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('edit' as const),
      client: fc.nat(),
      intent: opIntent,
    }),
  },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('flush' as const), client: fc.nat() }) },
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant('deliver' as const),
      client: fc.nat(),
      queue: fc.nat(),
    }),
  },
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('receive' as const), client: fc.nat() }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('disconnect' as const),
      client: fc.nat(),
      keep: fc.nat(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('reconnect' as const), client: fc.nat() }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('fail' as const), client: fc.nat() }) },
);

class Simulation {
  quiz: EditableQuiz;
  version = 0;
  readonly lastBatch = new Map<string, number>();
  readonly appliedKeys = new Set<string>();
  readonly clients: SimClient[];
  resyncs = 0;
  stats = { applied: 0, duplicates: 0, refused: 0, opsSkipped: 0 };

  constructor(
    start: EditableQuiz,
    /** Batches the server refuses every time it sees them (e.g. failing validation). */
    private readonly poisoned: (client: number, batchId: number) => boolean,
  ) {
    this.quiz = start;
    this.clients = Array.from({ length: CLIENTS }, (_, index) => ({
      index,
      sync: new QuizSyncState(start, 0, `client-${index}`),
      newId: sequentialIds(`c${index}-`),
      connected: true,
      epoch: 0,
      inbox: [],
      inFlight: new Map([[0, []]]),
    }));
  }

  private queue(client: SimClient): OpBatch[] {
    let queue = client.inFlight.get(client.epoch);
    if (!queue) client.inFlight.set(client.epoch, (queue = []));
    return queue;
  }

  run(step: Action): void {
    const client = this.clients[step.client % CLIENTS]!;
    switch (step.kind) {
      case 'edit':
        client.sync.edit(resolveIntent(client.sync.view, step.intent, client.newId));
        return;
      case 'flush':
        this.flush(client);
        return;
      case 'deliver':
        this.deliver(client, step.queue);
        return;
      case 'receive':
        this.receive(client);
        return;
      case 'disconnect':
        if (!client.connected) return;
        this.disconnect(client, step.keep);
        return;
      case 'reconnect':
        if (!client.connected) this.connect(client);
        return;
      case 'fail': {
        // An internal error on the next message: the server closes the connection.
        const queue = this.queue(client);
        if (!client.connected || queue.length === 0) return;
        this.disconnect(client, 0);
        return;
      }
    }
  }

  flush(client: SimClient): boolean {
    if (!client.connected) return false;
    const batch = client.sync.takeBatch();
    if (batch) this.queue(client).push(batch);
    return batch !== null;
  }

  private disconnect(client: SimClient, keep: number): void {
    client.connected = false;
    client.inbox = [];
    const queue = this.queue(client);
    queue.splice(keep % (queue.length + 1));
  }

  connect(client: SimClient): void {
    client.connected = true;
    client.epoch += 1;
    client.inbox = [];
    const clientId = client.sync.clientId;
    client.sync.reset(this.quiz, this.version, this.lastBatch.get(clientId) ?? 0);
    this.queue(client).push(...client.sync.pendingBatches);
  }

  deliver(client: SimClient, pick: number): boolean {
    const queues = [...client.inFlight.entries()].filter(([, queue]) => queue.length > 0);
    if (queues.length === 0) return false;
    const [epoch, queue] = queues[pick % queues.length]!;
    const batch = queue.shift()!;
    const clientId = client.sync.clientId;
    const answer = (outcome: 'ok' | 'duplicate' | 'refused') => {
      if (client.connected && client.epoch === epoch) {
        client.inbox.push({ kind: 'ack', batchId: batch.id, outcome });
      }
    };

    if (batch.id <= (this.lastBatch.get(clientId) ?? 0)) {
      this.stats.duplicates++;
      answer('duplicate');
      return true;
    }
    if (this.poisoned(client.index, batch.id)) {
      this.stats.refused++;
      answer('refused');
      return true;
    }
    const key = `${clientId}:${batch.id}`;
    if (this.appliedKeys.has(key)) throw new Error(`batch ${key} applied twice`);
    this.appliedKeys.add(key);

    const result = applyOpsLenient(this.quiz, batch.ops);
    this.stats.applied++;
    this.stats.opsSkipped += batch.ops.length - result.applied.length;
    this.quiz = result.quiz;
    this.version += 1;
    this.lastBatch.set(clientId, batch.id);
    const event: ClientEvent = {
      kind: 'applied',
      batch: { version: this.version, ops: result.applied, clientId, batchId: batch.id },
    };
    for (const other of this.clients) if (other.connected) other.inbox.push(event);
    answer('ok');
    return true;
  }

  receive(client: SimClient): boolean {
    const event = client.inbox.shift();
    if (!event) return false;
    if (event.kind === 'applied') {
      if (client.sync.applied(event.batch) === 'resync') this.resyncs++;
    } else if (event.outcome !== 'ok') {
      client.sync.discard(event.batchId);
    }
    return true;
  }

  /** Reconnects everyone and lets all messages through. */
  drain(): void {
    for (const client of this.clients) if (!client.connected) this.connect(client);
    let progress = true;
    while (progress) {
      progress = false;
      for (const client of this.clients) {
        while (this.flush(client)) progress = true;
        while (this.deliver(client, 0)) progress = true;
        while (this.receive(client)) progress = true;
      }
    }
  }
}

describe('several authors editing at once', () => {
  it('converge to the server state, apply no batch twice and never need a resync', () => {
    const totals = { applied: 0, duplicates: 0, refused: 0, opsSkipped: 0 };
    fc.assert(
      fc.property(
        startQuiz,
        fc.array(action, { minLength: 60, maxLength: 200, size: 'max' }),
        fc.nat(6),
        (makeStart, actions, seed) => {
          const sim = new Simulation(
            makeStart(),
            (client, batchId) => (batchId * 5 + client + seed) % 7 === 0,
          );
          for (const step of actions) sim.run(step);
          sim.drain();

          expect(sim.resyncs).toBe(0);
          for (const client of sim.clients) {
            expect(client.sync.dirty).toBe(false);
            expect(client.sync.version).toBe(sim.version);
            expect(client.sync.view).toEqual(sim.quiz);
          }
          for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
            totals[key] += sim.stats[key];
          }
        },
      ),
      { numRuns: 300 },
    );
    // The runs really exercise resends, refusals and conflicting edits.
    expect(totals.applied).toBeGreaterThan(1000);
    expect(totals.duplicates).toBeGreaterThan(10);
    expect(totals.refused).toBeGreaterThan(10);
    expect(totals.opsSkipped).toBeGreaterThan(10);
  });
});
