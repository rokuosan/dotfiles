// @ts-check
import { spawn } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";

const payloadPath = process.argv[2];
if (!payloadPath) throw new Error("Usage: rex-launcher.mjs <payload-path>");

const payload = JSON.parse(readFileSync(payloadPath, "utf-8"));
// Remove the payload promptly; the parent also cleans up the workspace.
try {
	unlinkSync(payloadPath);
} catch {}

const childEnv = { ...process.env, ...payload.env };
// Bun's runtime switch applies to the launcher, not to the child Pi.
delete childEnv.BUN_BE_BUN;
const child = spawn(payload.command, payload.args, { stdio: "inherit", env: childEnv });

process.on("SIGTERM", () => {
	try {
		child.kill("SIGTERM");
	} catch {}
});
child.on("error", (error) => {
	console.error(error);
	process.exit(1);
});
child.on("exit", (code, signal) => {
	if (signal) process.kill(process.pid, signal);
	process.exit(code ?? 0);
});
