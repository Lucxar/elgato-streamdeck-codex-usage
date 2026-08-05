/** The single quota window displayed by the plugin. */
export type WeeklyLimit = {
  /** Percentage already consumed, normalized to 0..100. */
  usedPercent: number;
  /** Percentage still available, normalized to 0..100. */
  remainingPercent: number;
  /** Duration reported by Codex for this window. */
  windowDurationMins: number;
  /** Unix timestamp in seconds, or null when Codex does not provide one. */
  resetsAt: number | null;
};

/** Snapshot kept in memory. It deliberately contains no account or auth data. */
export type UsageSnapshot = {
  weekly: WeeklyLimit;
  fetchedAt: number;
};

/** The two complementary weekly quota views available on the dial. */
export type UsageViewMode = "remaining" | "used";

/** Per-dial state persisted by Stream Deck. */
export type ActionSettings = {
  viewMode?: UsageViewMode;
};

/** Shape of the status payload sent to the Property Inspector. */
export type StatusUpdate = {
  kind: "loading" | "ok" | "error";
  message: string;
  /** ms since epoch of the most recent successful refresh, or null. */
  lastFetchAt: number | null;
  /** ms since epoch of the most recent refresh attempt, or null. */
  lastAttemptAt: number | null;
  /** Number of final refresh failures since the most recent success. */
  consecutiveFailures: number;
  /** Number of isolated Codex app-server sessions started in this plugin run. */
  appServerStarts: number;
};
