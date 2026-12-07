import { spawn } from 'node:child_process';

/** `exit`: the program ran and failed (e.g. it could not read the file). */
export type ProcessFailure = 'spawn' | 'exit' | 'timeout' | 'aborted';

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
    readonly kind: ProcessFailure,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

const STDERR_TAIL = 4000;

/**
 * Runs a program with an argument array (no shell, so file names cannot inject anything)
 * and resolves with its stdout. Killed after `timeoutMs` or when `signal` aborts.
 */
export function run(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ProcessError(`${command} aborted`, '', 'aborted'));
      return;
    }
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    let stderr = '';
    let stopped: 'timeout' | 'aborted' | null = null;
    const stop = (reason: 'timeout' | 'aborted') => {
      stopped ??= reason;
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    const onAbort = () => stop('aborted');
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
    });
    child.on('error', (error) => {
      done();
      reject(
        new ProcessError(`${command} could not be started: ${error.message}`, stderr, 'spawn'),
      );
    });
    child.on('close', (code) => {
      done();
      if (stopped === 'timeout')
        reject(new ProcessError(`${command} timed out`, stderr, 'timeout'));
      else if (stopped === 'aborted')
        reject(new ProcessError(`${command} aborted`, stderr, 'aborted'));
      else if (code !== 0)
        reject(new ProcessError(`${command} exited with ${code}`, stderr, 'exit'));
      else resolve(Buffer.concat(stdout).toString());
    });
  });
}
