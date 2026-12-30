import assert from "node:assert/strict";
import test from "node:test";
import { parseCommandCredentials, refreshCredentials } from "../extensions/credential-refresh.ts";

test("parseCommandCredentials picks only API keys stored as !commands", () => {
	const authJson = JSON.stringify({
		anthropic: { type: "api_key", key: "!op read 'op://Vault/Item/credential'" },
		openai: { type: "api_key", key: "sk-literal" },
		google: { type: "oauth", access: "a", refresh: "r", expires: 0 },
	});
	assert.deepEqual(parseCommandCredentials(authJson), [
		{ provider: "anthropic", command: "op read 'op://Vault/Item/credential'" },
	]);
});

test("refreshCredentials sets the keys that resolve and reports the ones that fail", async () => {
	const setKeys: Array<[string, string]> = [];
	const results = await refreshCredentials(
		[
			{ provider: "anthropic", command: "ok" },
			{ provider: "openai", command: "empty" },
			{ provider: "litellm-gemini", command: "fail" },
		],
		async (command) => {
			if (command === "fail") throw new Error("not signed in");
			return command === "ok" ? "secret\n" : "  ";
		},
		async (provider, apiKey) => {
			setKeys.push([provider, apiKey]);
		},
	);

	assert.deepEqual(setKeys, [["anthropic", "secret"]]);
	assert.deepEqual(results, [
		{ provider: "anthropic" },
		{ provider: "openai", error: "command printed nothing" },
		{ provider: "litellm-gemini", error: "not signed in" },
	]);
});
