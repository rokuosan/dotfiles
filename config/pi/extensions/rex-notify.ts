/**
 * Rex & Terminal Notification Integration Extension
 *
 * - Sends native OSC 777 / OSC 99 notification when the agent finishes and waits for input.
 * - Sets BROWSER="rex open" when running inside a Rex session ($REX_BLOCK) so OAuth logins
 *   and opened links route through the connected Rex app automatically.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function notifyOSC777(title: string, body: string): void {
	process.stdout.write(`\x1b]777;notify;${title};${body}\x07`);
}

function notifyOSC99(title: string, body: string): void {
	process.stdout.write(`\x1b]99;i=1:d=0;${title}\x1b\\`);
	process.stdout.write(`\x1b]99;i=1:p=body;${body}\x1b\\`);
}

function notify(title: string, body: string): void {
	if (process.env.KITTY_WINDOW_ID) {
		notifyOSC99(title, body);
	} else {
		notifyOSC777(title, body);
	}
}

export default function (pi: ExtensionAPI) {
	if (process.env.REX_BLOCK && !process.env.BROWSER) {
		process.env.BROWSER = "rex open";
	}

	pi.on("agent_settled", async (_event, ctx) => {
		const sessionName = ctx.sessionManager.getSessionName();
		notify("Pi", sessionName ? `Ready: ${sessionName}` : "Ready for input");
	});
}
