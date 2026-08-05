import streamDeck from "@elgato/streamdeck";

import {
  CodexAppServerClient,
  CodexAppServerRequestError,
  CodexAppServerTimeoutError,
  CodexAppServerUnavailableError,
  CodexCliNotFoundError,
  CodexNotSignedInError,
} from "./usage-api.js";
import { selectWeeklyLimit, type ErrorViewKind } from "../ui/views.js";
import type { StatusUpdate, UsageSnapshot } from "../types.js";

/** Polling remains authoritative because separate app-server processes do not
 * necessarily forward each other's account notifications. */
const POLL_MS = 5 * 60_000;

/** Prevent accidental press/touch spam while keeping manual refresh useful. */
const MIN_REFRESH_MS = 5_000;

export class WeeklyLimitUnavailableError extends Error {
  constructor() {
    super("Codex did not return a seven-day rate-limit window");
    this.name = "WeeklyLimitUnavailableError";
  }
}

export type UsageState =
  | { kind: "loading" }
  | { kind: "ok"; snapshot: UsageSnapshot }
  | { kind: "error"; error: Error; lastSnapshot: UsageSnapshot | null };

type Subscriber = (state: UsageState) => void;

/**
 * One process, one polling timer, and one in-flight request are shared by all
 * placed actions. Only the normalized weekly value is retained in memory.
 */
class UsageServiceImpl {
  private readonly client = new CodexAppServerClient();
  private readonly subscribers = new Set<Subscriber>();
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private state: UsageState = { kind: "loading" };
  private lastAttemptAt = 0;
  private lastFetchAt = 0;
  private consecutiveFailures = 0;
  private generation = 0;

  constructor() {
    // Notifications are only an extra refresh hint; the five-minute poll is
    // still required for changes originating in other Codex processes.
    this.client.setRateLimitsUpdatedHandler(() => {
      if (
        this.subscribers.size > 0 &&
        Date.now() - this.lastAttemptAt >= MIN_REFRESH_MS
      ) {
        void this.runFetch();
      }
    });
  }

  subscribe(callback: Subscriber): () => void {
    this.subscribers.add(callback);
    callback(this.state);
    this.ensurePolling();

    return () => {
      this.subscribers.delete(callback);
      if (this.subscribers.size === 0) this.stopPolling();
    };
  }

  async forceRefresh(): Promise<void> {
    if (this.subscribers.size === 0) return;
    if (Date.now() - this.lastAttemptAt < MIN_REFRESH_MS) return;
    await this.runFetch();
  }

  getState(): UsageState {
    return this.state;
  }

  getStatus(): StatusUpdate {
    const lastFetchAt = this.lastFetchAt > 0 ? this.lastFetchAt : null;
    const diagnostics = {
      lastFetchAt,
      lastAttemptAt: this.lastAttemptAt > 0 ? this.lastAttemptAt : null,
      consecutiveFailures: this.consecutiveFailures,
      appServerStarts: this.client.getSessionStartCount(),
    };
    switch (this.state.kind) {
      case "loading":
        return {
          kind: "loading",
          message: "Loading Codex limits...",
          ...diagnostics,
        };
      case "ok":
        return {
          kind: "ok",
          message: `Connected - refreshed ${formatAgo(this.state.snapshot.fetchedAt)}`,
          ...diagnostics,
        };
      case "error":
        return {
          kind: "error",
          message: friendlyErrorMessage(this.state.error),
          ...diagnostics,
        };
    }
  }

  private ensurePolling(): void {
    if (this.timer !== null) return;
    void this.runFetch();
    this.timer = setInterval(() => void this.runFetch(), POLL_MS);
    this.timer.unref?.();
  }

  private stopPolling(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.generation += 1;
    // The abandoned promise will settle after client.stop(); clearing the
    // slot lets a rapidly reappearing action begin a fresh request at once.
    this.inFlight = null;
    this.client.stop();
    this.state = { kind: "loading" };
    this.lastAttemptAt = 0;
    this.lastFetchAt = 0;
    this.consecutiveFailures = 0;
  }

  private runFetch(): Promise<void> {
    if (this.inFlight !== null) return this.inFlight;

    const generation = this.generation;
    const request = this.performFetch(generation).finally(() => {
      if (this.inFlight === request) this.inFlight = null;
    });
    this.inFlight = request;
    return request;
  }

  private async performFetch(generation: number): Promise<void> {
    this.lastAttemptAt = Date.now();
    try {
      const response = await this.client.readRateLimits();
      const weekly = selectWeeklyLimit(response);
      if (weekly === null) throw new WeeklyLimitUnavailableError();
      if (generation !== this.generation || this.subscribers.size === 0) return;

      const fetchedAt = Date.now();
      this.lastFetchAt = fetchedAt;
      const recovered =
        this.consecutiveFailures > 0 || this.client.getLastReadAttemptCount() > 1;
      this.consecutiveFailures = 0;
      if (recovered) {
        streamDeck.logger.info(
          "Codex usage refresh recovered with a fresh app-server session",
        );
      } else {
        streamDeck.logger.debug("Codex usage refresh succeeded");
      }
      this.setState({ kind: "ok", snapshot: { weekly, fetchedAt } });
    } catch (error) {
      if (generation !== this.generation || this.subscribers.size === 0) return;
      const normalizedError =
        error instanceof Error ? error : new CodexAppServerUnavailableError();
      this.consecutiveFailures += 1;
      streamDeck.logger.warn(
        `Codex usage refresh failed (${errorViewKind(normalizedError)}); consecutive failures: ${this.consecutiveFailures}`,
      );
      const previous =
        this.state.kind === "ok"
          ? this.state.snapshot
          : this.state.kind === "error"
            ? this.state.lastSnapshot
            : null;
      this.setState({
        kind: "error",
        error: normalizedError,
        lastSnapshot: previous,
      });
    }
  }

  private setState(state: UsageState): void {
    this.state = state;
    for (const callback of this.subscribers) {
      try {
        callback(state);
      } catch {
        // One action instance must not break polling for all other instances.
      }
    }
  }
}

export function errorViewKind(error: Error): ErrorViewKind {
  if (error instanceof CodexCliNotFoundError) return "cli-missing";
  if (error instanceof CodexNotSignedInError) return "not-signed-in";
  if (error instanceof CodexAppServerTimeoutError) return "timeout";
  if (error instanceof WeeklyLimitUnavailableError) return "weekly-unavailable";
  return "unavailable";
}

function friendlyErrorMessage(error: Error): string {
  if (error instanceof CodexCliNotFoundError) {
    return "Codex CLI not found - install Codex and ensure it is on PATH";
  }
  if (error instanceof CodexNotSignedInError) return "Open Codex and sign in";
  if (error instanceof CodexAppServerTimeoutError) return "Codex did not respond";
  if (error instanceof WeeklyLimitUnavailableError) {
    return "No seven-day Codex limit is available for this account";
  }
  if (error instanceof CodexAppServerRequestError) {
    return "Codex could not read the account limits";
  }
  if (error instanceof CodexAppServerUnavailableError) {
    return "Could not start the local Codex app-server";
  }
  return "Codex limits are temporarily unavailable";
}

function formatAgo(timestamp: number): string {
  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < 60_000) return `${Math.max(1, Math.round(elapsed / 1000))}s ago`;
  return `${Math.round(elapsed / 60_000)} min ago`;
}

export const UsageService = new UsageServiceImpl();
