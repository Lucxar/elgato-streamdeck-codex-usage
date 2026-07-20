import type { UsageViewMode, WeeklyLimit } from "../types.js";

/** Seven days, in the unit returned by the Codex app-server. */
export const WEEKLY_WINDOW_MINUTES = 10_080;

/**
 * The backend duration has historically been exact, but tolerate up to five
 * percent of clock/bucket rounding. A missing duration is never accepted:
 * that prevents a five-hour window from accidentally being shown as weekly.
 */
const WEEKLY_WINDOW_TOLERANCE = WEEKLY_WINDOW_MINUTES * 0.05;

export type ViewPayload = {
  title: string;
  value: string;
  indicator: number;
};

export type ErrorViewKind =
  | "cli-missing"
  | "not-signed-in"
  | "timeout"
  | "weekly-unavailable"
  | "unavailable";

type UnknownRecord = Record<string, unknown>;

/**
 * Selects only Codex's seven-day window from an app-server response.
 *
 * New servers expose it under `rateLimitsByLimitId.codex`; the historical
 * `rateLimits` snapshot and other map entries are defensive fallbacks. Every
 * candidate still has to report a duration within 5% of 10,080 minutes.
 */
export function selectWeeklyLimit(payload: unknown): WeeklyLimit | null {
  const root = asRecord(payload);
  if (root === null) return null;

  const byLimitId = asRecord(root.rateLimitsByLimitId);
  const candidates: UnknownRecord[] = [];
  const seen = new Set<UnknownRecord>();
  const add = (value: unknown): void => {
    const candidate = asRecord(value);
    if (candidate !== null && !seen.has(candidate)) {
      seen.add(candidate);
      candidates.push(candidate);
    }
  };

  // Preferred v2 location.
  if (byLimitId !== null) add(byLimitId.codex);

  // Some versions/corporate backends vary only the key casing or populate
  // `limitId` while using an opaque map key.
  if (byLimitId !== null) {
    for (const [key, value] of Object.entries(byLimitId)) {
      const snapshot = asRecord(value);
      const limitId = snapshot === null ? null : stringValue(snapshot.limitId);
      if (key.toLowerCase() === "codex" || limitId?.toLowerCase() === "codex") {
        add(snapshot);
      }
    }
  }

  // Backward-compatible single snapshot.
  add(root.rateLimits);

  for (const snapshot of candidates) {
    const weekly = pickWeeklyWindow(snapshot);
    if (weekly !== null) return weekly;
  }
  return null;
}

/** Safely restores a persisted view mode, defaulting to the original view. */
export function normalizeUsageViewMode(value: unknown): UsageViewMode {
  return value === "used" ? "used" : "remaining";
}

/**
 * Switches between the two complementary views once per rotation event.
 * Stream Deck can coalesce several ticks into one event, so tick magnitude is
 * deliberately ignored; either direction performs one predictable toggle.
 */
export function rotateUsageViewMode(
  current: UsageViewMode,
  ticks: number,
): UsageViewMode {
  if (!Number.isFinite(ticks) || ticks === 0) return current;
  return current === "remaining" ? "used" : "remaining";
}

/** Builds the selected successful weekly quota view. */
export function buildOkView(
  limit: WeeklyLimit,
  mode: UsageViewMode = "remaining",
  nowMs = Date.now(),
): ViewPayload {
  const remaining = Math.round(clampPercent(limit.remainingPercent));
  const displayed = mode === "used" ? 100 - remaining : remaining;
  const reset = formatResetCountdown(limit.resetsAt, nowMs);
  return {
    title:
      reset === ""
        ? mode === "used"
          ? "Weekly used"
          : "Weekly left"
        : `Weekly · ${reset}`,
    value: `${displayed}% ${mode === "used" ? "used" : "left"}`,
    indicator: displayed,
  };
}

/** Keeps the last known value visible during a transient refresh failure. */
export function buildStaleView(
  limit: WeeklyLimit,
  mode: UsageViewMode = "remaining",
  nowMs = Date.now(),
): ViewPayload {
  const view = buildOkView(limit, mode, nowMs);
  const reset = formatResetCountdown(limit.resetsAt, nowMs);
  return {
    ...view,
    title: reset === "" ? "Stale weekly" : `Stale · ${reset}`,
  };
}

export function buildLoadingView(): ViewPayload {
  return { title: "Codex Weekly", value: "Loading...", indicator: 0 };
}

export function buildRefreshingView(): ViewPayload {
  return { title: "Codex Weekly", value: "Refreshing...", indicator: 0 };
}

export function buildErrorView(kind: ErrorViewKind): ViewPayload {
  const value: Record<ErrorViewKind, string> = {
    "cli-missing": "Install Codex",
    "not-signed-in": "Sign in",
    timeout: "Timed out",
    "weekly-unavailable": "No weekly",
    unavailable: "Unavailable",
  };
  return { title: "Codex Weekly", value: value[kind], indicator: 0 };
}

/** Short, deterministic countdown suitable for the narrow dial title. */
export function formatResetCountdown(
  resetsAtSeconds: number | null,
  nowMs = Date.now(),
): string {
  if (
    resetsAtSeconds === null ||
    !Number.isFinite(resetsAtSeconds) ||
    resetsAtSeconds < 0
  ) {
    return "";
  }

  const remainingMs = resetsAtSeconds * 1000 - nowMs;
  if (remainingMs <= 0) return "now";

  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);

  if (days > 0) {
    const hours = totalHours - days * 24;
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (totalHours > 0) {
    const minutes = totalMinutes - totalHours * 60;
    return minutes > 0 ? `${totalHours}h ${minutes}m` : `${totalHours}h`;
  }
  return `${totalMinutes}m`;
}

function pickWeeklyWindow(snapshot: UnknownRecord): WeeklyLimit | null {
  const windows = [snapshot.primary, snapshot.secondary]
    .map(asRecord)
    .filter((value): value is UnknownRecord => value !== null)
    .map(normalizeWindow)
    .filter((value): value is WeeklyLimit => value !== null)
    .sort(
      (a, b) =>
        Math.abs(a.windowDurationMins - WEEKLY_WINDOW_MINUTES) -
        Math.abs(b.windowDurationMins - WEEKLY_WINDOW_MINUTES),
    );
  return windows[0] ?? null;
}

function normalizeWindow(window: UnknownRecord): WeeklyLimit | null {
  const usedPercent = finiteNumber(window.usedPercent);
  const duration = finiteNumber(window.windowDurationMins);
  if (
    usedPercent === null ||
    duration === null ||
    Math.abs(duration - WEEKLY_WINDOW_MINUTES) > WEEKLY_WINDOW_TOLERANCE
  ) {
    return null;
  }

  const used = clampPercent(usedPercent);
  const reset = finiteNumber(window.resetsAt);
  return {
    usedPercent: used,
    remainingPercent: clampPercent(100 - used),
    windowDurationMins: duration,
    resetsAt: reset !== null && reset >= 0 ? reset : null,
  };
}

function asRecord(value: unknown): UnknownRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as UnknownRecord;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}
