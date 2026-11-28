export type JsonResult =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status?: number; error: string };

// Never throws, so one bad Data_Source answer cannot abort the whole scan.
export async function getJson(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<JsonResult> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
  if (res.status < 200 || res.status > 299) {
    return { ok: false, status: res.status, error: `HTTP ${res.status}` };
  }
  try {
    // Reading the body can also hit the timeout, so it stays inside the try.
    const text = await res.text();
    return { ok: true, status: res.status, data: JSON.parse(text) as unknown };
  } catch (err) {
    return { ok: false, status: res.status, error: errorMessage(err) };
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

export function limit(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  const max = Math.max(1, Math.floor(n));
  let active = 0;
  const queue: (() => void)[] = [];

  const next = (): void => {
    if (active >= max) return;
    const start = queue.shift();
    if (start) start();
  };

  return <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        active++;
        // Wrapping in Promise.resolve().then also catches a task that throws synchronously.
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
}
