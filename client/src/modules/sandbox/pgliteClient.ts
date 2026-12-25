import PGWorker from './pglite.worker.ts?worker';
import type {
  SandboxBenchmarkRequest,
  SynthesizeExecutionPlan,
  WorkerAction,
  WorkerRequestMap,
  WorkerResponseMap,
  WorkerRpcRequest,
  WorkerRpcResponse,
} from './types';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export class SandboxWorkerResetError extends Error {
  readonly restarted: boolean;

  constructor(message: string, restarted = true) {
    super(message);
    this.name = 'SandboxWorkerResetError';
    this.restarted = restarted;
  }
}

export class SandboxTimeoutError extends SandboxWorkerResetError {
  constructor(message: string, restarted = true) {
    super(message, restarted);
    this.name = 'SandboxTimeoutError';
  }
}

/**
 * Main-thread RPC controller for the dedicated PGlite Web Worker.
 * Supports clean timeout aborts (terminate + restart), fatal worker crash
 * recovery, and manual sandbox resets so accidental cross-join bombs or
 * WASM OOM errors never freeze the React UI or leave a dead worker behind.
 */
export class PGliteSandboxClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();

  private spawnWorker(): Worker {
    const worker = new PGWorker();
    worker.onmessage = (event: MessageEvent<WorkerRpcResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error ?? 'PGlite worker request failed.'));
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      const message =
        event.message ||
        'PGlite Web Worker encountered a fatal runtime error. The local Postgres WASM engine has been restarted.';
      this.terminateAndRespawn(new SandboxWorkerResetError(message, true));
    };

    this.worker = worker;
    return worker;
  }

  private getWorker(): Worker {
    return this.worker ?? this.spawnWorker();
  }

  private rejectAllPending(err: Error): void {
    for (const entry of this.pending.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      entry.reject(err);
    }
    this.pending.clear();
  }

  private call<K extends WorkerAction>(
    action: K,
    payload: WorkerRequestMap[K],
    timeoutMs?: number
  ): Promise<WorkerResponseMap[K]> {
    const worker = this.getWorker();
    const id = this.nextId++;

    return new Promise<WorkerResponseMap[K]>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;

      if (timeoutMs && timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id);
          const timeoutErr = new SandboxTimeoutError(
            `Operation timed out after ${Math.round(timeoutMs / 1000)}s. The local Postgres WASM worker was safely terminated and restarted. Re-apply your schema to continue.`,
            true
          );
          this.terminateAndRespawn(
            new SandboxWorkerResetError(
              'Sandbox worker was restarted after another operation timed out.',
              true
            )
          );
          reject(timeoutErr);
        }, timeoutMs);
      }

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      const req: WorkerRpcRequest<K> = { id, action, payload };
      worker.postMessage(req);
    });
  }

  private terminateAndRespawn(reason?: Error): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.rejectAllPending(
      reason ?? new SandboxWorkerResetError('Sandbox worker was reset.', true)
    );
    this.spawnWorker();
  }

  async init(): Promise<{ postgresVersion: string }> {
    return this.call('init', undefined, 30_000);
  }

  async applySchema(ddl: string) {
    return this.call('applySchema', { ddl }, 20_000);
  }

  async introspect() {
    return this.call('introspect', undefined, 15_000);
  }

  async synthesize(plan: SynthesizeExecutionPlan) {
    return this.call('synthesize', { plan }, 60_000);
  }

  async execIndexDdl(sql: string) {
    return this.call('execIndexDdl', { sql }, 30_000);
  }

  async dropIndex(schema: string, indexName: string) {
    return this.call('dropIndex', { schema, indexName }, 15_000);
  }

  async runAnalyze() {
    return this.call('runAnalyze', undefined, 20_000);
  }

  async benchmark(request: SandboxBenchmarkRequest, timeoutMs = 20_000) {
    return this.call('benchmark', request, timeoutMs);
  }

  async reset(): Promise<{ postgresVersion: string }> {
    this.terminateAndRespawn();
    return this.init();
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.rejectAllPending(new Error('Sandbox client disposed.'));
  }
}
