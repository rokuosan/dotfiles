import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LAUNCHER_PATH = fileURLToPath(new URL("./rex-launcher.mjs", import.meta.url));
const INHERITED_ENV_EXCLUDE = new Set([
	"REX_BLOCK",
	"OSC7577_TOKEN",
	"SHLVL",
	"PWD",
	"OLDPWD",
	"_",
	"TERM_SESSION_ID",
	"BUN_BE_BUN",
]);

// The workspace is private and unique per child. Keep the environment out of argv.
export async function prepareRexLaunch(
	workspace: string,
	invocation: { command: string; args: string[] },
	inheritedEnv: NodeJS.ProcessEnv,
	extraEnv: Record<string, string>,
): Promise<[launcherPath: string, payloadPath: string]> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(inheritedEnv)) {
		if (value !== undefined && !INHERITED_ENV_EXCLUDE.has(key) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
			env[key] = value;
		}
	}
	Object.assign(env, extraEnv);

	const payloadPath = join(workspace, "payload.json");
	await writeFile(payloadPath, JSON.stringify({ ...invocation, env }), { encoding: "utf-8", mode: 0o600 });
	return [LAUNCHER_PATH, payloadPath];
}
