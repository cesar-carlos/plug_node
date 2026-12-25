import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleDeadline, startPeriodicCheck } from "../../shared/utils/timers";

describe("Socket timer lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("should fire a deadline once and allow cancellation from its own callback", () => {
    const expired = vi.fn();
    const cancel = scheduleDeadline(() => {
      cancel();
      expired();
    }, 10);
    vi.advanceTimersByTime(9);
    expect(expired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(expired).toHaveBeenCalledOnce();
    cancel();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("should release pending and recurring checks without affecting other calls", () => {
    const pending = vi.fn();
    const tick = vi.fn();
    const cancel = scheduleDeadline(pending, 40);
    const stop = startPeriodicCheck(tick, 10);
    vi.advanceTimersByTime(20);
    cancel();
    cancel();
    vi.advanceTimersByTime(20);
    stop();
    stop();
    vi.advanceTimersByTime(20);
    expect(tick).toHaveBeenCalledTimes(4);
    expect(pending).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("should unref only background probes and idle checks", () => {
    const timeout = vi.spyOn(globalThis, "setTimeout");
    const interval = vi.spyOn(globalThis, "setInterval");
    const active = scheduleDeadline(vi.fn(), 200);
    const probe = scheduleDeadline(vi.fn(), 200, { unref: true });
    const idle = startPeriodicCheck(vi.fn(), 100, { unref: true });
    expect(timeout.mock.results[0].value.hasRef()).toBe(true);
    expect(timeout.mock.results[1].value.hasRef()).toBe(false);
    expect(interval.mock.results[0].value.hasRef()).toBe(false);
    active();
    probe();
    idle();
    expect(vi.getTimerCount()).toBe(0);
  });
});
