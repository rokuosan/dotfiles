/**
 * Rex Session & Tab Context Extension
 *
 * Injects `rex __internal session-start` context into the system prompt when
 * running inside a Rex terminal ($REX_BLOCK), and instructs the agent to rename
 * both the Rex session and the current Rex tab (window) to match the task.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const WINDOW_NAMING_INSTRUCTION =
	"Override the lowercase hyphenated English format above: use a concise Japanese task label " +
	"(e.g. `ログイン修正`, `テスト追加`) instead. " +
	"Also rename the current Rex tab (window) to match the task by running " +
	"`rex window rename <label>` (without a window argument, it targets your current tab) " +
	"alongside `rex session rename <label>`. Keep an existing label if it already describes " +
	"the same work, and rename again when the task changes.";

export function buildRexContext(sessionStartOutput: string): string {
	const trimmed = sessionStartOutput.trim();
	if (!trimmed) return "";
	return `${trimmed}\n\n${WINDOW_NAMING_INSTRUCTION}`;
}

export function shouldEnableRexContext(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env.REX_BLOCK) && !env.PI_IS_SUBAGENT;
}

export default function (pi: ExtensionAPI) {
	if (!shouldEnableRexContext()) return;

	let cachedContext: string | undefined;
	let loaded = false;

	pi.on("before_agent_start", async (event) => {
		if (!loaded) {
			loaded = true;
			try {
				const result = await pi.exec(
					"rex",
					["__internal", "session-start", "--agent", "pi", "--feature-session-naming"],
					{ timeout: 5000 },
				);
				if (result.code === 0) {
					const built = buildRexContext(result.stdout);
					if (built) {
						cachedContext = built;
					}
				}
			} catch {
				// Rex server may be unavailable; continue without injecting context.
			}
		}

		if (cachedContext) {
			event.systemPromptOptions.sections.rex = cachedContext;
		}
	});
}
