import { createBashToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

// A child cannot receive a key through Pi's own provider variables, because auth.json
// takes precedence over them. auth.json can read this variable before falling back to
// a credential command, for example: `!printenv PI_SUBAGENT_API_KEY_OPENAI || op read …`.
// The parent has usually authorized that command already, so children skip the prompt.
// Children resolve every provider with configured auth at startup, not only their own.
const ENV_PREFIX = "PI_SUBAGENT_API_KEY_";

export function subagentApiKeyEnvName(provider: string): string {
	return `${ENV_PREFIX}${provider.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export function withoutHandoffCredentials(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith(ENV_PREFIX)));
}

/**
 * Pi reads the handed-off keys on every request, so they stay in the child's environment.
 * Keep them away from model-driven shell commands, which could print and leak them.
 */
export function registerBashCredentialGuard(pi: ExtensionAPI): void {
	pi.registerTool(
		createBashToolDefinition(process.cwd(), {
			spawnHook: (context) => ({ ...context, env: withoutHandoffCredentials(context.env) }),
		}),
	);
}
