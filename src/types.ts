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

/** The action currently has no user-configurable or persisted settings. */
export type ActionSettings = Record<string, never>;

/** Shape of the status payload sent to the Property Inspector. */
export type StatusUpdate = {
  kind: "loading" | "ok" | "error";
  message: string;
  /** ms since epoch of the most recent successful refresh, or null. */
  lastFetchAt: number | null;
};
