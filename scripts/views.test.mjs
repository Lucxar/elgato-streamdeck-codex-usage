import assert from "node:assert/strict";
import test from "node:test";

import {
  WEEKLY_WINDOW_MINUTES,
  buildErrorView,
  buildLoadingView,
  buildOkView,
  buildStaleView,
  formatResetCountdown,
  normalizeUsageViewMode,
  rotateUsageViewMode,
  selectWeeklyLimit,
} from "../.test-dist/src/ui/views.js";
import {
  buildSafeChildEnvironment,
  isAllowedRequestMethod,
  isOpenAiSignerSubject,
} from "../.test-dist/src/services/usage-api.js";

const RESET_AT = 1_800_000_000;

function window(usedPercent, windowDurationMins, resetsAt = RESET_AT) {
  return { usedPercent, windowDurationMins, resetsAt };
}

test("prefers rateLimitsByLimitId.codex and selects only its weekly window", () => {
  const result = selectWeeklyLimit({
    rateLimitsByLimitId: {
      codex: {
        primary: window(90, 300),
        secondary: window(27.4, WEEKLY_WINDOW_MINUTES),
      },
    },
    rateLimits: {
      primary: window(99, WEEKLY_WINDOW_MINUTES),
    },
  });

  assert.deepEqual(result, {
    usedPercent: 27.4,
    remainingPercent: 72.6,
    windowDurationMins: WEEKLY_WINDOW_MINUTES,
    resetsAt: RESET_AT,
  });
});

test("falls back to the historical rateLimits snapshot", () => {
  const result = selectWeeklyLimit({
    rateLimitsByLimitId: null,
    rateLimits: {
      primary: window(12, 300),
      secondary: window(44, WEEKLY_WINDOW_MINUTES),
    },
  });

  assert.equal(result?.remainingPercent, 56);
  assert.equal(result?.windowDurationMins, WEEKLY_WINDOW_MINUTES);
});

test("never substitutes an unrelated or model-specific weekly bucket", () => {
  const result = selectWeeklyLimit({
    rateLimitsByLimitId: {
      model_specific: {
        limitId: "gpt-model-weekly",
        primary: window(81, WEEKLY_WINDOW_MINUTES),
      },
    },
    rateLimits: null,
  });

  assert.equal(result, null);
});

test("allows five percent duration tolerance but rejects short or unknown windows", () => {
  const tolerance = WEEKLY_WINDOW_MINUTES * 0.05;
  assert.ok(
    selectWeeklyLimit({
      rateLimits: { primary: window(1, WEEKLY_WINDOW_MINUTES + tolerance) },
    }),
  );
  assert.equal(
    selectWeeklyLimit({
      rateLimits: { primary: window(1, WEEKLY_WINDOW_MINUTES + tolerance + 1) },
    }),
    null,
  );
  assert.equal(
    selectWeeklyLimit({ rateLimits: { primary: window(1, 300) } }),
    null,
  );
  assert.equal(
    selectWeeklyLimit({
      rateLimits: { secondary: { usedPercent: 1, resetsAt: RESET_AT } },
    }),
    null,
  );
});

test("normalizes percentage edges and malformed input safely", () => {
  const over = selectWeeklyLimit({
    rateLimits: { primary: window(125, WEEKLY_WINDOW_MINUTES) },
  });
  const under = selectWeeklyLimit({
    rateLimits: { primary: window(-20, WEEKLY_WINDOW_MINUTES) },
  });
  assert.equal(over?.remainingPercent, 0);
  assert.equal(under?.remainingPercent, 100);
  assert.equal(selectWeeklyLimit(null), null);
  assert.equal(selectWeeklyLimit([]), null);
  assert.equal(
    selectWeeklyLimit({
      rateLimits: {
        primary: window("20", WEEKLY_WINDOW_MINUTES),
      },
    }),
    null,
  );
  for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(
      selectWeeklyLimit({
        rateLimits: {
          primary: window(invalid, WEEKLY_WINDOW_MINUTES),
        },
      }),
      null,
    );
  }
});

test("views display complementary remaining and used percentages", () => {
  const nowMs = 1_700_000_000_000;
  const limit = {
    usedPercent: 17,
    remainingPercent: 83,
    windowDurationMins: WEEKLY_WINDOW_MINUTES,
    resetsAt: nowMs / 1000 + 2 * 86_400 + 3 * 3_600,
  };

  assert.deepEqual(buildOkView(limit, "remaining", nowMs), {
    title: "Weekly · 2d 3h",
    value: "83% left",
    indicator: 83,
  });
  assert.deepEqual(buildOkView(limit, "used", nowMs), {
    title: "Weekly · 2d 3h",
    value: "17% used",
    indicator: 17,
  });
  assert.deepEqual(buildStaleView(limit, "used", nowMs), {
    title: "Stale · 2d 3h",
    value: "17% used",
    indicator: 17,
  });
  assert.equal(formatResetCountdown(nowMs / 1000, nowMs), "now");
  assert.equal(formatResetCountdown(null, nowMs), "");
});

test("used view is the exact complement of the rounded remaining view", () => {
  const limit = {
    usedPercent: 24.5,
    remainingPercent: 75.5,
    windowDurationMins: WEEKLY_WINDOW_MINUTES,
    resetsAt: null,
  };

  assert.deepEqual(buildOkView(limit, "remaining"), {
    title: "Weekly left",
    value: "76% left",
    indicator: 76,
  });
  assert.deepEqual(buildOkView(limit, "used"), {
    title: "Weekly used",
    value: "24% used",
    indicator: 24,
  });
});

test("remaining and used views stay complementary at zero and one hundred", () => {
  const noneUsed = selectWeeklyLimit({
    rateLimits: { primary: window(0, WEEKLY_WINDOW_MINUTES, null) },
  });
  const allUsed = selectWeeklyLimit({
    rateLimits: { primary: window(100, WEEKLY_WINDOW_MINUTES, null) },
  });
  assert.ok(noneUsed);
  assert.ok(allUsed);

  assert.equal(buildOkView(noneUsed).value, "100% left");
  assert.equal(buildOkView(noneUsed).indicator, 100);
  assert.equal(buildOkView(noneUsed, "used").value, "0% used");
  assert.equal(buildOkView(noneUsed, "used").indicator, 0);

  assert.equal(buildOkView(allUsed).value, "0% left");
  assert.equal(buildOkView(allUsed).indicator, 0);
  assert.equal(buildOkView(allUsed, "used").value, "100% used");
  assert.equal(buildOkView(allUsed, "used").indicator, 100);
});

test("any non-zero dial rotation toggles the view exactly once", () => {
  assert.equal(rotateUsageViewMode("remaining", 1), "used");
  assert.equal(rotateUsageViewMode("remaining", -1), "used");
  assert.equal(rotateUsageViewMode("used", 7), "remaining");
  assert.equal(rotateUsageViewMode("used", -7), "remaining");
  assert.equal(rotateUsageViewMode("remaining", 0), "remaining");
  assert.equal(rotateUsageViewMode("used", Number.NaN), "used");
  assert.equal(rotateUsageViewMode("used", Number.POSITIVE_INFINITY), "used");
  assert.equal(normalizeUsageViewMode("used"), "used");
  assert.equal(normalizeUsageViewMode("remaining"), "remaining");
  assert.equal(normalizeUsageViewMode("unexpected"), "remaining");
  assert.equal(normalizeUsageViewMode(undefined), "remaining");
});

test("loading and friendly error views never expose raw error payloads", () => {
  assert.deepEqual(buildLoadingView(), {
    title: "Codex Weekly",
    value: "Loading...",
    indicator: 0,
  });
  assert.equal(buildErrorView("not-signed-in").value, "Sign in");
  assert.equal(buildErrorView("cli-missing").value, "Install Codex");
  assert.equal(buildErrorView("timeout").value, "Timed out");
  assert.equal(buildErrorView("weekly-unavailable").value, "No weekly");
});

test("child environment forwards required paths but drops every unrelated secret", () => {
  const result = buildSafeChildEnvironment({
    PATH: "C:\\safe-bin",
    USERPROFILE: "C:\\safe-home",
    CODEX_HOME: "C:\\safe-codex-home",
    GH_TOKEN: "dummy-github-secret",
    OPENAI_API_KEY: "dummy-openai-secret",
    AWS_SECRET_ACCESS_KEY: "dummy-cloud-secret",
    HTTPS_PROXY: "dummy-proxy-secret",
  });

  assert.deepEqual(result, {
    PATH: "C:\\safe-bin",
    USERPROFILE: "C:\\safe-home",
    CODEX_HOME: "C:\\safe-codex-home",
  });
});

test("outbound app-server methods are read-only allowlisted", () => {
  assert.equal(isAllowedRequestMethod("initialize"), true);
  assert.equal(isAllowedRequestMethod("account/rateLimits/read"), true);
  assert.equal(isAllowedRequestMethod("account/login/start"), false);
  assert.equal(isAllowedRequestMethod("account/logout"), false);
  assert.equal(isAllowedRequestMethod("account/rateLimitResetCredit/consume"), false);
  assert.equal(isAllowedRequestMethod("account/usage/read"), false);
});

test("Windows signer matching requires exact OpenAI certificate components", () => {
  const official = 'CN="OpenAI OpCo, LLC", O="OpenAI OpCo, LLC", C=US';
  const lookalike = 'CN="Fake OpenAI OpCo, LLC Support", O="Other Company", C=US';

  assert.equal(isOpenAiSignerSubject(official), true);
  assert.equal(isOpenAiSignerSubject(lookalike), false);
  assert.equal(isOpenAiSignerSubject('O="OpenAI OpCo, LLC", C=US'), false);
});
