// Opt-in integration check for the local Codex app-server. It never reads an
// auth file and deliberately prints no percentage, reset time, plan, account,
// raw response, or error payload.
import {
  CodexAppServerClient,
} from "../.test-dist/src/services/usage-api.js";
import { selectWeeklyLimit } from "../.test-dist/src/ui/views.js";

const client = new CodexAppServerClient();

try {
  const response = await client.readRateLimits();
  if (selectWeeklyLimit(response) === null) {
    throw new Error("Codex did not return a weekly rate-limit window");
  }
  console.log("Live check passed: a Codex weekly window is available (values withheld).");
} catch (error) {
  const safeName = error instanceof Error ? error.name : "Error";
  console.error(`Live check failed: ${safeName}`);
  process.exitCode = 1;
} finally {
  client.stop();
}
