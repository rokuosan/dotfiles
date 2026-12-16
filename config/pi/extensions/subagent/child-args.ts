import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { AgentConfig } from "./agents.ts";

export interface DispatchDefaults {
	model?: string;
	thinkingLevel?: ThinkingLevel;
	/** API keys the parent resolved, keyed by `subagentApiKeyEnvName`. */
	credentialEnv?: Record<string, string>;
}

/**
 * Model precedence: the caller's per-task `requestedModel`, then the agent's frontmatter, then the parent's model.
 */
export function resolveSubagentConfig(
	agent: Pick<AgentConfig, "model" | "tools">,
	defaults: DispatchDefaults,
	requestedModel?: string,
) {
	const explicitModel = requestedModel ?? agent.model;
	return {
		model: explicitModel ?? defaults.model,
		// Let Pi choose the thinking level for an explicitly selected model.
		thinkingLevel: explicitModel ? undefined : defaults.thinkingLevel,
		tools: agent.tools,
	};
}

type LaunchMode = { kind: "rex"; reporterPath: string } | { kind: "headless" };

export function buildSubagentArgs(
	mode: LaunchMode,
	config: ReturnType<typeof resolveSubagentConfig>,
	task: string,
	promptFilePath?: string,
): string[] {
	const args =
		mode.kind === "rex"
			? ["--no-session", "-e", mode.reporterPath]
			: ["--mode", "json", "-p", "--no-session"];
	if (config.model) args.push("--model", config.model);
	if (config.thinkingLevel) args.push("--thinking", config.thinkingLevel);
	if (config.tools?.length) args.push("--tools", config.tools.join(","));
	if (promptFilePath) args.push("--append-system-prompt", promptFilePath);
	args.push("--", `Task: ${task}`);
	return args;
}
