import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareRexLaunch } from "../extensions/subagent/rex-launch.ts";

test("Rex launcher passes arguments and environment to the child and removes the private payload", async (t) => {
	const workspace = await mkdtemp(join(tmpdir(), "pi launch 'test'-"));
	t.after(() => rm(workspace, { recursive: true, force: true }));
	const childArgs = ["two words", "--literal", "改行\nのある引数"];
	const probe = `
		console.log(JSON.stringify({
			args: process.argv.slice(1),
			value: process.env.PROBE_VALUE,
			rexBlock: process.env.REX_BLOCK,
			bunMode: process.env.BUN_BE_BUN,
			payloadExists: require("node:fs").existsSync("payload.json"),
		}));
		process.exitCode = 7;
	`;
	const launchArgs = await prepareRexLaunch(
		workspace,
		{ command: process.execPath, args: ["-e", probe, "--", ...childArgs] },
		{ PROBE_VALUE: "parent", REX_BLOCK: "parent block" },
		{ PROBE_VALUE: "override" },
	);
	if (process.platform !== "win32") {
		assert.equal((await stat(launchArgs[1])).mode & 0o777, 0o600);
	}

	const result = spawnSync(process.execPath, launchArgs, {
		cwd: workspace,
		env: { BUN_BE_BUN: "1" },
		encoding: "utf8",
		timeout: 5_000,
	});
	assert.ifError(result.error);
	assert.equal(result.status, 7, result.stderr);
	assert.deepEqual(JSON.parse(result.stdout), { args: childArgs, value: "override", payloadExists: false });
});
