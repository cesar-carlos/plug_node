export type CancelTimer = () => void;

function manageTimer(timer: NodeJS.Timeout, unref?: boolean): CancelTimer {
  if (unref) timer.unref?.();
  // Node shares Timeout handles and cancellation for one-shot and repeating timers.
  return () => clearTimeout(timer);
}

// Socket deadlines must fire in the timer callback, before a later response
// can settle the same request. Background checks must not keep Node alive.
export function scheduleDeadline(
  onTimeout: () => void,
  delayMs: number,
  options?: { readonly unref?: boolean },
): CancelTimer {
  return manageTimer(setTimeout(onTimeout, delayMs), options?.unref);
}

export function startPeriodicCheck(
  check: () => void,
  intervalMs: number,
  options?: { readonly unref?: boolean },
): CancelTimer {
  return manageTimer(setInterval(check, intervalMs), options?.unref);
}
