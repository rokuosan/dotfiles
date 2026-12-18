import assert from "node:assert/strict";
import test from "node:test";
import { buildRexContext, parseWindowLabel, shouldEnableRexContext } from "../extensions/rex-context.ts";

test("shouldEnableRexContext requires REX_BLOCK and excludes subagents", () => {
	assert.equal(shouldEnableRexContext({}), false);
	assert.equal(shouldEnableRexContext({ REX_BLOCK: "block:123" }), true);
	assert.equal(shouldEnableRexContext({ REX_BLOCK: "block:123", PI_IS_SUBAGENT: "1" }), false);
});

test("parseWindowLabel returns the label, or undefined when unset", () => {
	assert.equal(parseWindowLabel('{"label":"AGENTS編集"}'), "AGENTS編集");
	assert.equal(parseWindowLabel('{"label":""}'), undefined);
	assert.equal(parseWindowLabel("{}"), undefined);
});

test("buildRexContext appends window rename instruction to non-empty output", () => {
	assert.equal(buildRexContext("   \n  "), "");

	const result = buildRexContext("You're running in a Rex terminal.\n");
	assert.match(result, /^You're running in a Rex terminal\./);
	assert.match(result, /rex window rename <label>/);
	assert.match(result, /concise Japanese task label/);
	assert.match(result, /Do not rename the Rex session/);
});
