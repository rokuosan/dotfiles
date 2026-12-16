import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSubagentArgs, resolveSubagentConfig } from "../extensions/subagent/child-args.ts";

test("Rex loads the reporter and inherits the parent's model and thinking level", () => {
	const config = resolveSubagentConfig(
		{ tools: ["read", "grep"] },
		{ model: "parent/model", thinkingLevel: "high" },
	);
	assert.deepEqual(
		buildSubagentArgs({ kind: "rex", reporterPath: "/a b/reporter.ts" }, config, "--help\n調査", "/a b/prompt.md"),
		[
			"--no-session", "-e", "/a b/reporter.ts",
			"--model", "parent/model", "--thinking", "high", "--tools", "read,grep",
			"--append-system-prompt", "/a b/prompt.md",
			"--", "Task: --help\n調査",
		],
	);
});

test("headless mode uses JSON and leaves thinking unset for an explicit agent model", () => {
	const config = resolveSubagentConfig(
		{ model: "agent/model", tools: [] },
		{ model: "parent/model", thinkingLevel: "high" },
	);
	assert.deepEqual(
		buildSubagentArgs({ kind: "headless" }, config, "Read the docs"),
		["--mode", "json", "-p", "--no-session", "--model", "agent/model", "--", "Task: Read the docs"],
	);
});

test("a caller-requested model overrides the agent's model and leaves thinking unset", () => {
	const config = resolveSubagentConfig(
		{ model: "agent/model" },
		{ model: "parent/model", thinkingLevel: "high" },
		"requested/model",
	);
	assert.deepEqual(
		buildSubagentArgs({ kind: "headless" }, config, "Edit"),
		["--mode", "json", "-p", "--no-session", "--model", "requested/model", "--", "Task: Edit"],
	);
});
