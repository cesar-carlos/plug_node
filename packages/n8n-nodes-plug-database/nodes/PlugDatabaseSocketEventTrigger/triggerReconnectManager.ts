import { scheduleDeadline, type CancelTimer } from "../../generated/shared/utils/timers";
import { PlugError } from "../../generated/shared/contracts/errors";

import {
  createReconnectCircuitOpenError,
  defaultReconnectFailureWindowMs,
  defaultReconnectInitialDelayMs,
  defaultReconnectMaxDelayMs,
} from "./triggerHelpers";

export interface TriggerReconnectManagerConfig {
  readonly reconnectOnDisconnect: boolean;
  readonly maxReconnectAttempts: number;
  readonly reconnectInitialDelayMs?: number;
  readonly reconnectMaxDelayMs?: number;
  readonly reconnectFailureWindowMs?: number;
  readonly maxReconnectFailuresInWindow: number;
  readonly onFatalError: (error: PlugError) => void;
}

type ConnectionAttempt =
  | { readonly status: "connected" }
  | { readonly status: "stopped"; readonly error: unknown }
  | { readonly status: "retry"; readonly error: PlugError; readonly delayMs: number };

export class TriggerReconnectManager {
  private reconnectAttempts = 0;

  private reconnectFailureTimes: number[] = [];

  private cancelReconnect: CancelTimer | undefined;

  private cancelDelay: CancelTimer | undefined;

  private reconnecting = false;

  /** True while connectWithRetry owns the connect loop (blocks dual scheduleReconnect). */
  private connectLoopActive = false;

  private closed = false;

  private readonly config: TriggerReconnectManagerConfig;

  private readonly reconnectInitialDelayMs: number;

  private readonly reconnectMaxDelayMs: number;

  private readonly reconnectFailureWindowMs: number;

  constructor(config: TriggerReconnectManagerConfig) {
    this.config = config;
    this.reconnectInitialDelayMs =
      config.reconnectInitialDelayMs ?? defaultReconnectInitialDelayMs;
    this.reconnectMaxDelayMs = Math.max(
      this.reconnectInitialDelayMs,
      config.reconnectMaxDelayMs ?? defaultReconnectMaxDelayMs,
    );
    this.reconnectFailureWindowMs =
      config.reconnectFailureWindowMs ?? defaultReconnectFailureWindowMs;
  }

  markClosed(): void {
    this.closed = true;
    this.clearReconnectTimer();
    this.clearDelayTimer();
  }

  clearReconnectTimer(): void {
    if (this.cancelReconnect) {
      this.cancelReconnect();
      this.cancelReconnect = undefined;
    }
  }

  private clearDelayTimer(): void {
    if (this.cancelDelay) {
      this.cancelDelay();
      this.cancelDelay = undefined;
    }
  }

  isReconnecting(): boolean {
    return this.reconnecting;
  }

  isConnectLoopActive(): boolean {
    return this.connectLoopActive;
  }

  resetAttempts(): void {
    this.reconnectAttempts = 0;
    this.reconnectFailureTimes = [];
  }

  getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  private async attemptConnection(
    connect: () => Promise<void>,
  ): Promise<ConnectionAttempt> {
    try {
      await connect();
      this.resetAttempts();
      return { status: "connected" };
    } catch (error: unknown) {
      if (
        !(error instanceof PlugError) ||
        this.closed ||
        !this.config.reconnectOnDisconnect ||
        !error.retryable ||
        (this.config.maxReconnectAttempts > 0 &&
          this.reconnectAttempts >= this.config.maxReconnectAttempts)
      ) {
        return { status: "stopped", error };
      }

      // Count each failed connect once, including runtime reconnect attempts.
      if (this.recordReconnectFailureAndIsCircuitOpen()) {
        return {
          status: "stopped",
          error: createReconnectCircuitOpenError(error.message),
        };
      }
      this.reconnectAttempts += 1;
      return { status: "retry", error, delayMs: this.getReconnectDelayMs() };
    }
  }

  async connectWithRetry(connect: () => Promise<void>): Promise<void> {
    this.connectLoopActive = true;
    try {
      for (;;) {
        const attempt = await this.attemptConnection(connect);
        if (attempt.status === "connected") return;
        if (attempt.status === "stopped" || this.closed) throw attempt.error;
        await this.delay(attempt.delayMs);
        if (this.closed) throw attempt.error;
      }
    } finally {
      this.connectLoopActive = false;
    }
  }

  scheduleReconnect(error: PlugError, connect: () => Promise<void>): void {
    if (this.closed || !this.config.reconnectOnDisconnect || !error.retryable) {
      this.reconnecting = false;
      this.config.onFatalError(error);
      return;
    }

    if (
      this.config.maxReconnectAttempts > 0 &&
      this.reconnectAttempts >= this.config.maxReconnectAttempts
    ) {
      this.reconnecting = false;
      this.config.onFatalError(
        new PlugError("Plug socket reconnect attempts were exhausted.", {
          code: "SOCKET_RECONNECT_EXHAUSTED",
          description:
            "Increase Max Reconnect Attempts or restart the workflow after checking the Plug server.",
          retryable: true,
          technicalMessage: error.message,
        }),
      );
      return;
    }

    this.clearReconnectTimer();
    this.cancelReconnect = scheduleDeadline(() => {
      this.cancelReconnect = undefined;
      this.reconnecting = false;
      this.connectWithRetry(connect).catch((connectError: unknown) => {
        const plugError =
          connectError instanceof PlugError
            ? connectError
            : new PlugError("Plug socket reconnect failed.", {
                code: "SOCKET_RECONNECT_FAILED",
                technicalMessage:
                  connectError instanceof Error ? connectError.message : undefined,
                retryable: true,
              });

        if (plugError.code === "SOCKET_RECONNECT_CIRCUIT_OPEN") {
          this.config.onFatalError(plugError);
          return;
        }

        void this.handleRuntimeError(plugError, connect, async () => undefined);
      });
    }, this.getReconnectDelayMs());
  }

  async handleRuntimeError(
    error: PlugError,
    connect: () => Promise<void>,
    closeSession: () => Promise<void>,
  ): Promise<void> {
    // Suppress dual reconnect when connectWithRetry already owns the attempt
    // (e.g. disconnect during subscribe rejects both onFatalError and connect()).
    if (this.closed || this.reconnecting || this.connectLoopActive) {
      return;
    }

    this.reconnecting = true;
    try {
      await closeSession();
    } finally {
      this.scheduleReconnect(error, connect);
    }
  }

  private getReconnectDelayMs(): number {
    const exponentialDelay = Math.min(
      this.reconnectMaxDelayMs,
      this.reconnectInitialDelayMs * 2 ** Math.min(this.reconnectAttempts, 8),
    );
    const jitter = 0.8 + Math.random() * 0.4;
    return Math.max(100, Math.round(exponentialDelay * jitter));
  }

  private recordReconnectFailureAndIsCircuitOpen(): boolean {
    if (this.config.maxReconnectFailuresInWindow <= 0) {
      return false;
    }

    const now = Date.now();
    const cutoff = now - this.reconnectFailureWindowMs;
    this.reconnectFailureTimes = this.reconnectFailureTimes
      .filter((timestamp) => timestamp >= cutoff)
      .concat(now);

    return this.reconnectFailureTimes.length > this.config.maxReconnectFailuresInWindow;
  }

  private delay(durationMs: number): Promise<void> {
    return new Promise((resolve) => {
      this.clearDelayTimer();
      const cancelTimeout = scheduleDeadline(() => {
        this.cancelDelay = undefined;
        resolve();
      }, durationMs);
      this.cancelDelay = () => {
        cancelTimeout();
        resolve();
      };
    });
  }
}
