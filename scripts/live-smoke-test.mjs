// Opt-in integration check for the local Codex app-server. It never reads an
// auth file and deliberately prints no percentage, reset time, plan, account,
// raw response, or error payload.
import {
  CodexAppServerClient,
} from "../.test-dist/src/services/usage-api.js";
import { selectWeeklyLimit } from "../.test-dist/src/ui/views.js";

const client = new CodexAppServerClient();

try {
  // Two reads exercise the session recycle that keeps a long-running Stream
  // Deck process in sync after another Codex process refreshes the login.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await client.readRateLimits();
    if (selectWeeklyLimit(response) === null) {
      throw new Error("Codex did not return a weekly rate-limit window");
    }
  }
  console.log(
    "Live check passed: two isolated Codex reads returned a weekly window (values withheld).",
  );
} catch (error) {
  const safeName = error instanceof Error ? error.name : "Error";
  console.error(`Live check failed: ${safeName}`);
  process.exitCode = 1;
} finally {
  client.stop();
}
