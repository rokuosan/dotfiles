/**
 * Adds /refresh, which re-runs the `!command` API keys in auth.json and reloads the models.
 *
 * Pi runs a `!command` key once and caches its output, including a failure, for the process
 * lifetime. When `op read` fails or the stored key goes stale, the provider's models stay
 * unavailable until restart. /refresh runs the commands again, for example to ask 1Password
 * for authorization, and hands the new keys to Pi as runtime keys, which take precedence
 * over auth.json. The keys stay in memory and are not written to disk.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

// Long enough to answer the 1Password prompt. Pi itself gives a command 10 seconds.
const COMMAND_TIMEOUT_MS = 60_000;

export type CommandCredential = { provider: string; command: string };
export type RefreshResult = { provider: string; error?: string };

export function parseCommandCredentials(authJson: string): CommandCredential[] {
	const data: unknown = JSON.parse(authJson);
	if (typeof data !== "object" || data === null) return [];
	return Object.entries(data).flatMap(([provider, credential]) => {
		const { type, key } = (credential ?? {}) as { type?: unknown; key?: unknown };
		return type === "api_key" && typeof key === "string" && key.startsWith("!")
			? [{ provider, command: key.slice(1) }]
			: [];
	});
}

/** Runs one command at a time, so 1Password asks once and later commands reuse the authorization. */
export async function refreshCredentials(
	credentials: CommandCredential[],
	run: (command: string) => Promise<string>,
	setApiKey: (provider: string, apiKey: string) => Promise<void>,
): Promise<RefreshResult[]> {
	const results: RefreshResult[] = [];
	for (const { provider, command } of credentials) {
		try {
			const apiKey = (await run(command)).trim();
			if (!apiKey) throw new Error("command printed nothing");
			await setApiKey(provider, apiKey);
			results.push({ provider });
		} catch (error) {
			results.push({ provider, error: error instanceof Error ? error.message : String(error) });
		}
	}
	return results;
}

type RuntimeKeySetter = { setRuntimeApiKey(provider: string, apiKey: string): Promise<void> };

// ModelRegistry keeps the ModelRuntime in a private field, and only the runtime can set a
// runtime key. Check the shape so a Pi update that changes it fails with a clear message.
function getRuntimeKeySetter(registry: ExtensionContext["modelRegistry"]): RuntimeKeySetter {
	const runtime = (registry as unknown as { runtime?: Partial<RuntimeKeySetter> }).runtime;
	if (typeof runtime?.setRuntimeApiKey !== "function") {
		throw new Error("This Pi version does not expose ModelRuntime.setRuntimeApiKey");
	}
	return runtime as RuntimeKeySetter;
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("refresh", {
		description: "Re-run the !command API keys in auth.json and reload the models",
		handler: async (_args, ctx) => {
			const runtime = getRuntimeKeySetter(ctx.modelRegistry);
			const credentials = parseCommandCredentials(await readFile(join(getAgentDir(), "auth.json"), "utf-8"));
			if (credentials.length === 0) {
				ctx.ui.notify("auth.json has no !command API keys to refresh", "warning");
				return;
			}

			ctx.ui.notify(`Refreshing ${credentials.map((c) => c.provider).join(", ")}…`, "info");
			const results = await refreshCredentials(
				credentials,
				async (command) => {
					const result = await pi.exec("/bin/sh", ["-c", command], { timeout: COMMAND_TIMEOUT_MS });
					if (result.code !== 0) throw new Error(result.stderr.trim() || `exit code ${result.code}`);
					return result.stdout;
				},
				(provider, apiKey) => runtime.setRuntimeApiKey(provider, apiKey),
			);
			await ctx.modelRegistry.refresh();

			const failed = results.filter((result) => result.error !== undefined);
			const refreshed = results.filter((result) => result.error === undefined).map((result) => result.provider);
			if (refreshed.length > 0) ctx.ui.notify(`Refreshed: ${refreshed.join(", ")}`, "info");
			for (const { provider, error } of failed) ctx.ui.notify(`Failed to refresh ${provider}: ${error}`, "error");
		},
	});
}
