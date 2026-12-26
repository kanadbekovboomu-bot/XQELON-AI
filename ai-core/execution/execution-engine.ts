/**
 * Task Execution Engine for XQELON AI Core (Stage 3).
 * Implements retry policy, per-step timeouts, cooperative cancellation,
 * fallback recovery hooks, and execution lifecycle state handling.
 */

export class StepTimeoutError extends Error {
  readonly code = 'STEP_TIMEOUT';
  constructor(timeoutMs: number) {
    super(`Превышено время ожидания выполнения подзадачи (${timeoutMs} мс).`);
    this.name = 'StepTimeoutError';
  }
}

export class TaskCancelledError extends Error {
  readonly code = 'TASK_CANCELLED';
  constructor(message = 'Задача отменена пользователем.') {
    super(message);
    this.name = 'TaskCancelledError';
  }
}

export interface RetryExecutionOptions {
  maxRetries: number;
  timeoutMs: number;
  baseBackoffMs?: number;
  isCancelled?: () => Promise<boolean> | boolean;
  onAttempt?: (attempt: number) => Promise<void> | void;
  onRetry?: (attempt: number, error: unknown) => Promise<void> | void;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new StepTimeoutError(timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function executeWithRetryAndTimeout<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryExecutionOptions,
): Promise<{ result: T; attempts: number }> {
  const maxAttempts = Math.max(1, options.maxRetries + 1);
  const baseBackoffMs = options.baseBackoffMs ?? 60;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.isCancelled && (await options.isCancelled())) {
      throw new TaskCancelledError();
    }

    if (options.onAttempt) {
      await options.onAttempt(attempt);
    }

    try {
      const result = await runWithTimeout(() => operation(attempt), options.timeoutMs);
      return { result, attempts: attempt };
    } catch (error) {
      lastError = error;
      if (error instanceof TaskCancelledError) {
        throw error;
      }
      if (attempt < maxAttempts) {
        if (options.onRetry) {
          await options.onRetry(attempt, error);
        }
        await delay(baseBackoffMs * attempt);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? 'Execution failed'));
}
