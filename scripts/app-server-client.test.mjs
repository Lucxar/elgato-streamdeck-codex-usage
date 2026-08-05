import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CodexAppServerClient,
} from "../.test-dist/src/services/usage-api.js";

const fixture = fileURLToPath(new URL("./fake-app-server.mjs", import.meta.url));

test("each sequential read uses a fresh app-server process", async () => {
  const client = fixtureClient(0);
  try {
    const first = await client.readRateLimits();
    const second = await client.readRateLimits();

    assert.notEqual(first.fixtureProcessId, second.fixtureProcessId);
    assert.equal(client.getSessionStartCount(), 2);
    assert.equal(client.getLastReadAttemptCount(), 1);
  } finally {
    client.stop();
  }
});

test("external stop cancels an old retry without killing a newer read", async () => {
  const client = fixtureClient(250);
  try {
    const readStarted = waitForRateLimitRequest(client);
    const abandoned = client.readRateLimits().then(
      () => ({ status: "fulfilled" }),
      (error) => ({ status: "rejected", error }),
    );

    await readStarted;
    client.stop();
    const current = await client.readRateLimits();
    const abandonedResult = await abandoned;

    assert.equal(abandonedResult.status, "rejected");
    assert.equal(abandonedResult.error?.name, "CodexAppServerUnavailableError");
    assert.equal(typeof current.fixtureProcessId, "number");
    assert.equal(client.getSessionStartCount(), 2);
  } finally {
    client.stop();
  }
});

test("abandoned initialization cannot tear down a newer session", async () => {
  const client = fixtureClient(0, 250);
  try {
    const abandoned = client.readRateLimits().then(
      () => ({ status: "fulfilled" }),
      (error) => ({ status: "rejected", error }),
    );

    await waitForSessionStarts(client, 1);
    client.stop();
    const current = await client.readRateLimits();
    const abandonedResult = await abandoned;

    assert.equal(abandonedResult.status, "rejected");
    assert.equal(abandonedResult.error?.name, "CodexAppServerUnavailableError");
    assert.equal(typeof current.fixtureProcessId, "number");
    assert.equal(client.getSessionStartCount(), 2);
  } finally {
    client.stop();
  }
});

function fixtureClient(delayMs, initializeDelayMs = 0) {
  return new CodexAppServerClient(async () => ({
    executable: process.execPath,
    args: [fixture, String(delayMs), String(initializeDelayMs)],
  }));
}

function waitForRateLimitRequest(client) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out waiting for fake rate-limit request")),
      5_000,
    );
    client.setRateLimitsUpdatedHandler(() => {
      clearTimeout(timer);
      client.setRateLimitsUpdatedHandler(null);
      resolve();
    });
  });
}

async function waitForSessionStarts(client, expected) {
  const deadline = Date.now() + 5_000;
  while (client.getSessionStartCount() < expected) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for fake app-server session");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
