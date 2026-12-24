const MIN_INTERVAL_MS = 550;
const DEFAULT_COOLDOWN_MS = 60_000;

type RequestState = {
  tail: Promise<void>;
  nextRequestAt: number;
  blockedUntil: number;
};

declare global {
  var __cafe24AdminRequestState: RequestState | undefined;
}

const state = globalThis.__cafe24AdminRequestState ??= {
  tail: Promise.resolve(),
  nextRequestAt: 0,
  blockedUntil: 0,
};

export class Cafe24RateLimitError extends Error {
  constructor(readonly retryAt: number) {
    super("카페24 요청 한도가 초과되어 조회를 잠시 중단했습니다.");
  }
}

export function getCafe24RetryAt() {
  return state.blockedUntil;
}

export function noteCafe24RateLimit(headers: Headers) {
  const now = Date.now();
  const seconds = ["X-Cafe24-Call-Remain", "X-Cafe24-Time-Remain"].map(
    (header) => Number(headers.get(header)) * 1000
  );
  const retryAfter = headers.get("Retry-After");
  const retryDelay = retryAfter === null ? 0
    : Number.isFinite(Number(retryAfter)) ? Number(retryAfter) * 1000
      : Date.parse(retryAfter) - now;
  const delay = Math.max(0, ...[...seconds, retryDelay].filter(Number.isFinite));
  state.blockedUntil = Math.max(state.blockedUntil, now + (delay || DEFAULT_COOLDOWN_MS) + 1000);
  return new Cafe24RateLimitError(state.blockedUntil);
}

export function scheduleCafe24Request<T>(request: () => Promise<T>): Promise<T> {
  if (Date.now() < state.blockedUntil) {
    return Promise.reject(new Cafe24RateLimitError(state.blockedUntil));
  }
  const result = state.tail.then(async () => {
    const delay = state.nextRequestAt - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    if (Date.now() < state.blockedUntil) throw new Cafe24RateLimitError(state.blockedUntil);
    state.nextRequestAt = Date.now() + MIN_INTERVAL_MS;
    return request();
  });
  state.tail = result.then(() => undefined, () => undefined);
  return result;
}
