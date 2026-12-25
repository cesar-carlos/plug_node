export type CancelTimer = () => void;

// Socket deadlines must fire in the timer callback, before a later response
// can settle the same request. Background checks must not keep Node alive.
export function scheduleDeadline(
  onTimeout: () => void,
  delayMs: number,
  options?: { readonly unref?: boolean },
): CancelTimer {
  const timer = setTimeout(onTimeout, delayMs);
  if (options?.unref) timer.unref?.();
  return () => clearTimeout(timer);
}

export function startPeriodicCheck(
  check: () => void,
  intervalMs: number,
  options?: { readonly unref?: boolean },
): CancelTimer {
  const timer = setInterval(check, intervalMs);
  if (options?.unref) timer.unref?.();
  return () => clearInterval(timer);
}
