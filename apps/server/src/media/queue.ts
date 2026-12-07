/**
 * Runs tasks one after another in the order they were added. Media processing goes through
 * one of these, so a small server never transcodes two videos at once.
 */
export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  /** Adds a task; its errors are the task's own business (they are swallowed here). */
  push(task: () => Promise<void>): void {
    this.pending += 1;
    this.tail = this.tail
      .then(task)
      .catch(() => undefined)
      .finally(() => {
        this.pending -= 1;
      });
  }

  get size(): number {
    return this.pending;
  }

  /** Settles once every task added so far, and every task they added, has run. */
  async idle(): Promise<void> {
    while (this.pending > 0) await this.tail;
  }
}
