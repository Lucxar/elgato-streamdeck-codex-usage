// Offline smoke test: compile only the pure limit/view modules, then run the
// built-in Node test suite. No Codex process, credentials, account, or network
// access is involved.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const tsc = join(projectRoot, "node_modules", "typescript", "bin", "tsc");
const config = join(projectRoot, "scripts", "tsconfig.test.json");
const tests = [
  join(projectRoot, "scripts", "views.test.mjs"),
  join(projectRoot, "scripts", "app-server-client.test.mjs"),
];

run(process.execPath, [tsc, "-p", config]);
run(process.execPath, ["--test", ...tests]);

function run(executable, args) {
  const result = spawnSync(executable, args, {
    cwd: projectRoot,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
