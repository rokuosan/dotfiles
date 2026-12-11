import assert from "node:assert/strict";
import { test } from "node:test";
import { shortPiSessionId } from "../extensions/subagent/session-label.ts";

test("Pi sessions started close together get distinct short IDs", () => {
	// Real IDs of two Pi sessions started 8 minutes apart; they share the time-based prefix.
	const discover = shortPiSessionId("01a25a14-8f1c-725c-9fa9-9e7894d18447");
	const dotfiles = shortPiSessionId("01a25a1b-7d15-7372-8482-48240933e3f2");

	assert.notEqual(discover, dotfiles);
	assert.equal(discover, "94d18447");
});
