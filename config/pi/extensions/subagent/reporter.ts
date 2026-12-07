/**
 * Reporter extension loaded inside interactive Rex subagent terminals.
 *
 * Streams message_end events to PI_SUBAGENT_EVENTS_PATH (JSONL) so the parent
 * agent can render real-time progress, and shuts down the subagent TUI when
 * the initial delegated task settles (unless PI_SUBAGENT_KEEP_INTERACTIVE=1).
 */

import * as fs from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	const eventsPath = process.env.PI_SUBAGENT_EVENTS_PATH;
	if (!eventsPath) return;

	const appendEvent = (payload: Record<string, unknown>) => {
		try {
			fs.appendFileSync(eventsPath, `${JSON.stringify(payload)}\n`, "utf-8");
		} catch {
			// Ignore write errors if parent already cleaned up
		}
	};

	pi.on("message_end", (event) => {
		appendEvent({
			type: "message_end",
			message: event.message,
		});
	});

	pi.on("agent_settled", (event, ctx) => {
		appendEvent({
			type: "agent_settled",
			aborted: event.aborted,
		});

		if (process.env.PI_SUBAGENT_KEEP_INTERACTIVE !== "1") {
			ctx.shutdown();
		}
	});
}
