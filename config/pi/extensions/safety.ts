/**
 * Safety Guards Extension
 *
 * Combines safety guardrails:
 * 1. Permission Gate: Confirms before running dangerous bash commands (rm -rf, sudo, chmod/chown 777)
 * 2. Protected Paths: Blocks write/edit to sensitive paths (.env, .git/, node_modules/)
 * 3. Confirm Destructive: Confirms before clearing session
 * 4. Dirty Repo Guard: Warns before switching/forking session with uncommitted git changes
 */

import type { ExtensionAPI, ExtensionContext, SessionBeforeSwitchEvent } from "@earendil-works/pi-coding-agent";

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
		if (event.toolName === "bash") {
			const command = (event.input.command as string) ?? "";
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
			const path = (event.input.path as string) ?? "";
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
		if (!ctx.hasUI) return undefined;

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
