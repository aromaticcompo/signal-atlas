// Polling-interval policy. Pure functions (unit tested).
//
// effective = max(operator override ?? provider default,
//                 provider policy floor,          // terms / documented rate limit
//                 provider-signalled minimum)     // RSS ttl, Cache-Control, Retry-After
// After failures the next poll backs off exponentially (capped at 6 h), never
// sooner than the effective interval.

export interface IntervalInputs {
  defaultSeconds: number;
  minSeconds: number;
  overrideSeconds?: number | null;
  providerMinSeconds?: number | null;
}

export function effectiveIntervalSeconds(i: IntervalInputs): number {
  const requested = i.overrideSeconds ?? i.defaultSeconds;
  return Math.max(requested, i.minSeconds, i.providerMinSeconds ?? 0, 60);
}

export function nextRunDelaySeconds(effective: number, consecutiveFailures: number, retryAfterSeconds?: number | null): number {
  if (consecutiveFailures <= 0) return effective;
  const backoff = Math.min(6 * 3600, effective * 2 ** Math.min(consecutiveFailures, 6));
  return Math.max(backoff, retryAfterSeconds ?? 0, effective);
}

/** 0–10% upward jitter so sources don't poll in lockstep; never below the floor. */
export function jitter(seconds: number, rand = Math.random()): number {
  return Math.ceil(seconds * (1 + rand * 0.1));
}
