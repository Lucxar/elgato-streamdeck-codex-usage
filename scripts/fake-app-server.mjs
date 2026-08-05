// Minimal local JSONL fixture. It has no network or credential access and is
// used only to exercise client process lifecycle and cancellation behavior.
import { createInterface } from "node:readline";

const readDelayMs = Number.parseInt(process.argv[2] ?? "0", 10) || 0;
const initializeDelayMs = Number.parseInt(process.argv[3] ?? "0", 10) || 0;
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });

lines.on("line", (line) => {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return;
  }

  if (request?.method === "initialize" && request.id !== undefined) {
    setTimeout(() => write({ id: request.id, result: {} }), initializeDelayMs);
    return;
  }

  if (
    request?.method === "account/rateLimits/read" &&
    request.id !== undefined
  ) {
    write({ method: "account/rateLimits/updated" });
    setTimeout(() => {
      write({
        id: request.id,
        result: {
          fixtureProcessId: process.pid,
          rateLimits: {
            limitId: "codex",
            primary: {
              usedPercent: 10,
              windowDurationMins: 10_080,
              resetsAt: null,
            },
            secondary: null,
          },
        },
      });
    }, readDelayMs);
  }
});

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}
