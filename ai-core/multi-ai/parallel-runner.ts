/**
 * Bounded Parallel Execution Runner for XQELON Multi-AI System (Stage 5).
 * Enforces strict maxConcurrency cap, per-item timeouts, AbortSignal cancellation,
 * bounded retries, and error isolation. Never allows unbounded fan-out.
 */

export interface ParallelTaskItem<T> {
  id: string;
  timeoutMs: number;
  maxRetries: number;
  execute: (ctx: { attempt: number; signal: AbortSignal }) => Promise<T>;
}

export interface ParallelTaskOutcome<T> {
  id: string;
  status: 'completed' | 'failed' | 'cancelled';
  attempts: number;
  value?: T;
  errorCode?: string;
  errorMessage?: string;
  startedAt: string;
  completedAt: string;
}

export interface ParallelRunnerOptions {
  maxConcurrency: number;
  signal?: AbortSignal;
  isCancelled?: () => Promise<boolean>;
  onProgress?: (outcome: ParallelTaskOutcome<unknown>) => Promise<void>;
  baseBackoffMs?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('ABORTED'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function runSingleWithTimeout<T>(
  item: ParallelTaskItem<T>,
  attempt: number,
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('TIMEOUT'));
  }, item.timeoutMs);

  const forwardAbort = () => controller.abort(new Error('ABORTED'));
  if (parentSignal) {
    if (parentSignal.aborted) {
      clearTimeout(timer);
      throw Object.assign(new Error('Задача отменена.'), { code: 'CANCELLED' });
    }
    parentSignal.addEventListener('abort', forwardAbort, { once: true });
  }

  try {
    return await Promise.race([
      item.execute({ attempt, signal: controller.signal }),
      new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => {
            if (timedOut) {
              reject(
                Object.assign(
                  new Error(`Превышен таймаут подзадачи (${item.timeoutMs} мс).`),
                  { code: 'TIMEOUT' },
                ),
              );
            } else {
              reject(Object.assign(new Error('Подзадача отменена пользователем.'), { code: 'CANCELLED' }));
            }
          },
          { once: true },
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', forwardAbort);
  }
}

export async function runBoundedParallel<T>(
  items: ReadonlyArray<ParallelTaskItem<T>>,
  options: ParallelRunnerOptions,
): Promise<ParallelTaskOutcome<T>[]> {
  if (items.length === 0) return [];

  const maxConcurrency = clamp(options.maxConcurrency, 1, 4);
  const backoffBase = clamp(options.baseBackoffMs ?? 25, 0, 500);
  const outcomes: ParallelTaskOutcome<T>[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = nextIndex;
      if (idx >= items.length) return;
      nextIndex += 1;

      const item = items[idx];
      const startedAt = new Date().toISOString();
      const maxRetries = clamp(item.maxRetries, 0, 2);

      // Check cancellation before starting item
      if (options.signal?.aborted || (options.isCancelled && (await options.isCancelled()))) {
        const cancelledOutcome: ParallelTaskOutcome<T> = {
          id: item.id,
          status: 'cancelled',
          attempts: 0,
          errorCode: 'CANCELLED',
          errorMessage: 'Выполнение отменено до запуска подзадачи.',
          startedAt,
          completedAt: new Date().toISOString(),
        };
        outcomes[idx] = cancelledOutcome;
        await options.onProgress?.(cancelledOutcome);
        continue;
      }

      let lastErr: unknown;
      let attempts = 0;
      let finished: ParallelTaskOutcome<T> | null = null;

      for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
        attempts = attempt;
        if (options.signal?.aborted || (options.isCancelled && (await options.isCancelled()))) {
          finished = {
            id: item.id,
            status: 'cancelled',
            attempts,
            errorCode: 'CANCELLED',
            errorMessage: 'Выполнение отменено пользователем.',
            startedAt,
            completedAt: new Date().toISOString(),
          };
          break;
        }

        try {
          const value = await runSingleWithTimeout(item, attempt, options.signal);
          finished = {
            id: item.id,
            status: 'completed',
            attempts,
            value,
            startedAt,
            completedAt: new Date().toISOString(),
          };
          break;
        } catch (error) {
          lastErr = error;
          const errCode =
            typeof error === 'object' && error !== null && 'code' in error
              ? String((error as { code?: unknown }).code ?? '')
              : '';
          if (errCode === 'CANCELLED' || options.signal?.aborted) {
            finished = {
              id: item.id,
              status: 'cancelled',
              attempts,
              errorCode: 'CANCELLED',
              errorMessage: error instanceof Error ? error.message : 'Отменено.',
              startedAt,
              completedAt: new Date().toISOString(),
            };
            break;
          }
          if (attempt <= maxRetries && backoffBase > 0) {
            try {
              const dummyController = new AbortController();
              await sleepAbortable(backoffBase * attempt, options.signal ?? dummyController.signal);
            } catch {
              finished = {
                id: item.id,
                status: 'cancelled',
                attempts,
                errorCode: 'CANCELLED',
                errorMessage: 'Отменено во время ожидания повтора.',
                startedAt,
                completedAt: new Date().toISOString(),
              };
              break;
            }
          }
        }
      }

      if (!finished) {
        const errCode =
          typeof lastErr === 'object' && lastErr !== null && 'code' in lastErr
            ? String((lastErr as { code?: unknown }).code ?? 'SUBTASK_ERROR')
            : 'SUBTASK_ERROR';
        finished = {
          id: item.id,
          status: 'failed',
          attempts,
          errorCode: errCode || 'SUBTASK_ERROR',
          errorMessage: lastErr instanceof Error ? lastErr.message : String(lastErr),
          startedAt,
          completedAt: new Date().toISOString(),
        };
      }

      outcomes[idx] = finished;
      await options.onProgress?.(finished);
    }
  }

  const workerCount = Math.min(maxConcurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return outcomes;
}
