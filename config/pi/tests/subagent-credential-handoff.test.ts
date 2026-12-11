import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { registerBashCredentialGuard, subagentApiKeyEnvName } from "../extensions/subagent/credential-handoff.ts";

test("credential handoff variables are valid environment names derived from the provider", () => {
	assert.equal(subagentApiKeyEnvName("litellm-gemini"), "PI_SUBAGENT_API_KEY_LITELLM_GEMINI");
});

test("the child's bash tool hides handed-off keys but keeps the rest of the environment", async (t) => {
	const keyName = subagentApiKeyEnvName("openai");
	process.env[keyName] = "secret-value";
	process.env.PI_TEST_VISIBLE = "visible";
	t.after(() => {
		delete process.env[keyName];
		delete process.env.PI_TEST_VISIBLE;
	});

	let bash: ToolDefinition | undefined;
	registerBashCredentialGuard({ registerTool: (tool: ToolDefinition) => (bash = tool) } as unknown as ExtensionAPI);
	assert.equal(bash?.name, "bash");

	const result = await bash!.execute(
		"call-1",
		{ command: `printf '%s|%s' "\${${keyName}:-hidden}" "$PI_TEST_VISIBLE"` },
		undefined,
		undefined,
		// Pi exposes session metadata to commands, so execute reads the session manager.
		{ sessionManager: { getSessionId: () => "test", getSessionFile: () => undefined } } as never,
	);
	const output = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
	assert.match(output, /hidden\|visible/);
	assert.doesNotMatch(output, /secret-value/);
});
