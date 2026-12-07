/**
 * Safety Guards Extension
 *
 * Combines safety guardrails:
 * 1. Permission Gate: Confirms before running dangerous bash commands (rm -rf, sudo, chmod/chown 777)
 * 2. Protected Paths: Blocks write/edit to sensitive paths (.env, .git/, node_modules/)
 * 3. Confirm Destructive: Confirms before clearing session
 * 4. Dirty Repo Guard: Warns before switching/forking session with uncommitted git changes
 *
 * Autonomous / Bypass mode:
 * - Toggle in-app with `/yolo` or `/safety [off|on|toggle|status]`
 * - Start disabled via `--no-safety`, `--yolo`, `PI_NO_SAFETY=1`, or `PI_YOLO=1`
 * - Propagates to child subagents spawned while safety is disabled
 */

import type { ExtensionAPI, ExtensionContext, SessionBeforeSwitchEvent } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";

const SAFETY_ENTRY_TYPE = "safety-mode";
const SAFETY_STATUS_KEY = "safety";
const SUBAGENT_NO_SAFETY_ENV = "PI_SUBAGENT_NO_SAFETY";
const TRUTHY_ENV_VALUES = new Set(["1", "true", "yes", "on"]);

const SAFETY_COMMAND_OPTIONS = [
	{ value: "off", label: "off", description: "Disable safety guardrails (autonomous mode)" },
	{ value: "on", label: "on", description: "Enable safety guardrails" },
	{ value: "toggle", label: "toggle", description: "Toggle safety guardrails" },
	{ value: "status", label: "status", description: "Show current safety guardrails state" },
] as const;

type SafetyCommandAction =
	| { kind: "set"; enabled: boolean }
	| { kind: "toggle" }
	| { kind: "status" }
	| { kind: "invalid"; raw: string };

function isTruthyEnv(value: string | undefined): boolean {
	return value !== undefined && TRUTHY_ENV_VALUES.has(value.trim().toLowerCase());
}

function syncSubagentEnv(safetyEnabled: boolean): void {
	if (safetyEnabled) {
		delete process.env[SUBAGENT_NO_SAFETY_ENV];
	} else {
		process.env[SUBAGENT_NO_SAFETY_ENV] = "1";
	}
}

function parsePersistedSafetyEnabled(data: unknown): boolean | undefined {
	if (typeof data === "object" && data !== null && "enabled" in data && typeof data.enabled === "boolean") {
		return data.enabled;
	}
	return undefined;
}

function parseSafetyCommandArgs(rawArgs: string): SafetyCommandAction {
	const normalized = rawArgs.trim().toLowerCase();
	switch (normalized) {
		case "":
		case "toggle":
			return { kind: "toggle" };
		case "on":
		case "enable":
			return { kind: "set", enabled: true };
		case "off":
		case "disable":
			return { kind: "set", enabled: false };
		case "status":
			return { kind: "status" };
		default:
			return { kind: "invalid", raw: rawArgs.trim() };
	}
}

async function checkDirtyRepo(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	action: string,
): Promise<{ cancel: boolean } | undefined> {
	if (!ctx.hasUI) return undefined;

	const { stdout, code } = await pi.exec("git", ["status", "--porcelain"]);
	if (code !== 0) return undefined;

	const changedFiles = stdout.trim().split("\n").filter(Boolean).length;
	if (changedFiles === 0) return undefined;

	const choice = await ctx.ui.select(
		`You have ${changedFiles} uncommitted file(s). Proceed with ${action}?`,
		["Yes, proceed anyway", "No, stay in current session"],
		{ blockedKind: "permission" },
	);

	if (choice !== "Yes, proceed anyway") {
		ctx.ui.notify("Cancelled due to uncommitted changes", "warning");
		return { cancel: true };
	}
	return undefined;
}

export default function (pi: ExtensionAPI) {
	const envDisabledAtStartup =
		isTruthyEnv(process.env.PI_NO_SAFETY) ||
		isTruthyEnv(process.env.PI_YOLO) ||
		(process.env.PI_IS_SUBAGENT === "1" && isTruthyEnv(process.env[SUBAGENT_NO_SAFETY_ENV]));

	let safetyEnabled = !envDisabledAtStartup;
	syncSubagentEnv(safetyEnabled);

	pi.registerFlag("no-safety", {
		description: "Start with safety guardrails disabled (autonomous mode)",
		type: "boolean",
		default: false,
	});

	pi.registerFlag("yolo", {
		description: "Alias for --no-safety (disable safety guardrails)",
		type: "boolean",
		default: false,
	});

	function resolveInitialSafetyEnabled(): boolean {
		return !(envDisabledAtStartup || pi.getFlag("no-safety") === true || pi.getFlag("yolo") === true);
	}

	function applySafetyState(enabled: boolean, ctx?: ExtensionContext): void {
		safetyEnabled = enabled;
		syncSubagentEnv(enabled);
		if (ctx?.hasUI) {
			ctx.ui.setStatus(SAFETY_STATUS_KEY, enabled ? undefined : ctx.ui.theme.fg("warning", "⚠ safety:off"));
		}
	}

	function setSafetyByUser(enabled: boolean, ctx: ExtensionContext): void {
		applySafetyState(enabled, ctx);
		pi.appendEntry(SAFETY_ENTRY_TYPE, { enabled });
		if (ctx.hasUI) {
			ctx.ui.notify(
				enabled ? "Safety guardrails enabled" : "Safety guardrails disabled (autonomous mode)",
				enabled ? "info" : "warning",
			);
		}
	}

	function reconstructState(ctx: ExtensionContext): void {
		let enabled = resolveInitialSafetyEnabled();
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === SAFETY_ENTRY_TYPE) {
				const persisted = parsePersistedSafetyEnabled(entry.data);
				if (persisted !== undefined) {
					enabled = persisted;
				}
			}
		}
		applySafetyState(enabled, ctx);
	}

	pi.on("session_start", async (_event, ctx) => {
		reconstructState(ctx);
	});

	pi.on("session_tree", async (_event, ctx) => {
		reconstructState(ctx);
	});

	pi.registerCommand("safety", {
		description: "Toggle or set safety guardrails (off|on|toggle|status)",
		getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
			const normalized = prefix.trim().toLowerCase();
			const items = SAFETY_COMMAND_OPTIONS.filter((opt) => opt.value.startsWith(normalized)).map((opt) => ({
				value: opt.value,
				label: opt.label,
				description: opt.description,
			}));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const action = parseSafetyCommandArgs(args);
			switch (action.kind) {
				case "toggle":
					setSafetyByUser(!safetyEnabled, ctx);
					break;
				case "set":
					setSafetyByUser(action.enabled, ctx);
					break;
				case "status":
					if (ctx.hasUI) {
						ctx.ui.notify(
							safetyEnabled
								? "Safety guardrails: ON (use /safety off or /yolo to disable)"
								: "Safety guardrails: OFF (autonomous mode; use /safety on or /yolo to enable)",
							safetyEnabled ? "info" : "warning",
						);
					}
					break;
				case "invalid":
					if (ctx.hasUI) {
						ctx.ui.notify(`Unknown argument "${action.raw}". Usage: /safety [off|on|toggle|status]`, "warning");
					}
					break;
				default: {
					const unreachable: never = action;
					throw new Error("Unhandled safety command action", { cause: unreachable });
				}
			}
		},
	});

	pi.registerCommand("yolo", {
		description: "Toggle safety guardrails off/on (autonomous mode)",
		handler: async (_args, ctx) => {
			setSafetyByUser(!safetyEnabled, ctx);
		},
	});

	const dangerousPatterns = [
		/\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|--recursive)\b/i,
		/\bsudo\b/i,
		/\b(chmod|chown)\b.*777/i,
		/\bgit\s+push\b.*(--force|-f)\b/i,
		/\bgit\s+reset\s+--hard\b/i,
	];

	const protectedPathPatterns = [
		/(?:^|\/)\.env(?:\..+)?$/,
		/(?:^|\/)\.git\//,
		/(?:^|\/)node_modules\//,
	];

	pi.on("tool_call", async (event, ctx) => {
		if (!safetyEnabled) return undefined;

		if (event.toolName === "bash") {
			const command = typeof event.input.command === "string" ? event.input.command : "";
			const isDangerous = dangerousPatterns.some((p) => p.test(command));

			if (isDangerous) {
				if (!ctx.hasUI) {
					return { block: true, reason: "Dangerous command blocked (no UI for confirmation)" };
				}

				const choice = await ctx.ui.select(
					`⚠️ Dangerous command:\n\n  ${command}\n\nAllow?`,
					["Yes", "No"],
					{ blockedKind: "permission" },
				);

				if (choice !== "Yes") {
					return { block: true, reason: "Blocked by user" };
				}
			}
		}

		if (event.toolName === "write" || event.toolName === "edit") {
			const path = typeof event.input.path === "string" ? event.input.path : "";
			const isProtected = protectedPathPatterns.some((p) => p.test(path));

			if (isProtected) {
				if (!ctx.hasUI) {
					return { block: true, reason: `Path "${path}" is protected` };
				}

				const choice = await ctx.ui.select(
					`⚠️ Protected file modification:\n\n  ${path}\n\nAllow write/edit?`,
					["Yes", "No"],
					{ blockedKind: "permission" },
				);

				if (choice !== "Yes") {
					return { block: true, reason: `Blocked write to protected path "${path}"` };
				}
			}
		}

		return undefined;
	});

	pi.on("session_before_switch", async (event: SessionBeforeSwitchEvent, ctx) => {
		if (!safetyEnabled || !ctx.hasUI) return undefined;

		if (event.reason === "new") {
			const entries = ctx.sessionManager.getEntries();
			if (entries.length > 0) {
				const confirmed = await ctx.ui.confirm(
					"Start a new session?",
					"You can always resume the current session later with /resume.",
					{ blockedKind: "permission" },
				);
				if (!confirmed) {
					return { cancel: true };
				}
			}
		}

		const action = event.reason === "new" ? "new session" : "switch session";
		return checkDirtyRepo(pi, ctx, action);
	});
}
