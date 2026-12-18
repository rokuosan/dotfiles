/**
 * Rex Tab Context Extension
 *
 * Injects `rex __internal session-start` context into the system prompt when
 * running inside a Rex terminal ($REX_BLOCK), and instructs the agent to rename
 * only the current Rex tab (window) to match the task. The Rex session name is
 * left untouched. On `/new`, the tab label is restored to the value it had when
 * pi started.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const TAB_NAMING_INSTRUCTION =
	"Name the current Rex tab (window) as part of handling the first request that identifies the work, " +
	"by running `rex window rename <label>` (without a window argument, it targets your current tab). " +
	"Use a concise Japanese task label (e.g. `ログイン修正`, `テスト追加`). " +
	"Do not rename the Rex session (never run `rex session rename`). " +
	"Keep an existing label if it already describes the same work, and rename again when the task changes.";

// Extensions are reloaded on /new, so module-level state does not survive.
// Keep the label captured at startup on globalThis, which lives for the whole pi process.
const INITIAL_LABEL_KEY = Symbol.for("dotfiles.pi.rex-context.initialWindowLabel");
type LabelStore = { [INITIAL_LABEL_KEY]?: string };

export function buildRexContext(sessionStartOutput: string): string {
	const trimmed = sessionStartOutput.trim();
	if (!trimmed) return "";
	return `${trimmed}\n\n${TAB_NAMING_INSTRUCTION}`;
}

export function shouldEnableRexContext(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env.REX_BLOCK) && !env.PI_IS_SUBAGENT;
}

export function parseWindowLabel(inspectJson: string): string | undefined {
	const label: unknown = JSON.parse(inspectJson).label;
	return typeof label === "string" && label !== "" ? label : undefined;
}

export default function (pi: ExtensionAPI) {
	if (!shouldEnableRexContext()) return;

	const store = globalThis as LabelStore;
	let cachedContext: string | undefined;
	let loaded = false;

	pi.on("session_start", async (event, ctx) => {
		try {
			if (event.reason === "startup") {
				const result = await pi.exec("rex", ["window", "inspect", "--json"], { timeout: 5000 });
				if (result.code !== 0) throw new Error(result.stderr.trim() || `exit code ${result.code}`);
				store[INITIAL_LABEL_KEY] = parseWindowLabel(result.stdout);
			} else if (event.reason === "new") {
				const initial = store[INITIAL_LABEL_KEY];
				if (!initial) return;
				const result = await pi.exec("rex", ["window", "rename", initial], { timeout: 5000 });
				if (result.code !== 0) throw new Error(result.stderr.trim() || `exit code ${result.code}`);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.notify(`rex-context: failed to handle Rex tab label (${event.reason}): ${message}`, "warning");
		}
	});

	pi.on("before_agent_start", async (event) => {
		if (!loaded) {
			loaded = true;
			try {
				const result = await pi.exec(
					"rex",
					["__internal", "session-start", "--agent", "pi", "--feature-session-naming=false"],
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
