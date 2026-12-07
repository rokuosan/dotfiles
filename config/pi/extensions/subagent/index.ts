/**
 * Subagent Tool - Delegate tasks to specialized agents (with Rex live-observability)
 *
 * When Rex is available, launches subagents inside a dedicated Rex session
 * (`pi-subagents`) as real interactive Pi TUI panes so you can watch them work
 * in real time, while still streaming live progress and final output back to
 * the parent Pi session.
 *
 * Falls back to headless JSON subprocess mode if Rex is unavailable.
 */

import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { AgentToolResult, ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import {
	CONFIG_DIR_NAME,
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_LINES,
	type ExtensionAPI,
	formatReadLineRange,
	getAgentDir,
	getMarkdownTheme,
	type JsonAgentSessionEvent,
	truncateHead,
	withFileMutationQueue,
} from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { type AgentConfig, type AgentScope, discoverAgents } from "./agents.ts";

const execFileAsync = promisify(execFile);

const MAX_PARALLEL_TASKS = 8;
const MAX_CONCURRENCY = 4;
const COLLAPSED_ITEM_COUNT = 10;
const PER_TASK_OUTPUT_CAP = 50 * 1024;
const TRUNCATION_NOTICE_RESERVE = 256;

const REPORTER_EXTENSION_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "reporter.ts");

function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	return `${(count / 1000000).toFixed(1)}M`;
}

function formatUsageStats(
	usage: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		cost: number;
		contextTokens?: number;
		turns?: number;
	},
	model?: string,
): string {
	const parts: string[] = [];
	if (usage.turns) parts.push(`${usage.turns} turn${usage.turns > 1 ? "s" : ""}`);
	if (usage.input) parts.push(`↑${formatTokens(usage.input)}`);
	if (usage.output) parts.push(`↓${formatTokens(usage.output)}`);
	if (usage.cacheRead) parts.push(`R${formatTokens(usage.cacheRead)}`);
	if (usage.cacheWrite) parts.push(`W${formatTokens(usage.cacheWrite)}`);
	if (usage.cost) parts.push(`$${usage.cost.toFixed(4)}`);
	if (usage.contextTokens && usage.contextTokens > 0) {
		parts.push(`ctx:${formatTokens(usage.contextTokens)}`);
	}
	if (model) parts.push(model);
	return parts.join(" ");
}

function formatToolCall(
	toolName: string,
	args: Record<string, unknown>,
	themeFg: (color: any, text: string) => string,
): string {
	const shortenPath = (p: string) => {
		const home = os.homedir();
		return p.startsWith(home) ? `~${p.slice(home.length)}` : p;
	};

	switch (toolName) {
		case "bash": {
			const command = (args.command as string) || "...";
			const preview = command.length > 60 ? `${command.slice(0, 60)}...` : command;
			return themeFg("muted", "$ ") + themeFg("toolOutput", preview);
		}
		case "read": {
			const rawPath = (args.file_path || args.path || "...") as string;
			const filePath = shortenPath(rawPath);
			const lineRange = formatReadLineRange(args.offset, args.limit);
			let text = themeFg("accent", filePath);
			if (lineRange) {
				text += themeFg("warning", lineRange);
			}
			return themeFg("muted", "read ") + text;
		}
		case "write": {
			const rawPath = (args.file_path || args.path || "...") as string;
			const filePath = shortenPath(rawPath);
			const content = (args.content || "") as string;
			const lines = content.split("\n").length;
			let text = themeFg("muted", "write ") + themeFg("accent", filePath);
			if (lines > 1) text += themeFg("dim", ` (${lines} lines)`);
			return text;
		}
		case "edit": {
			const rawPath = (args.file_path || args.path || "...") as string;
			return themeFg("muted", "edit ") + themeFg("accent", shortenPath(rawPath));
		}
		case "ls": {
			const rawPath = (args.path || ".") as string;
			return themeFg("muted", "ls ") + themeFg("accent", shortenPath(rawPath));
		}
		case "find": {
			const pattern = (args.pattern || "*") as string;
			const rawPath = (args.path || ".") as string;
			return themeFg("muted", "find ") + themeFg("accent", pattern) + themeFg("dim", ` in ${shortenPath(rawPath)}`);
		}
		case "grep": {
			const pattern = (args.pattern || "") as string;
			const rawPath = (args.path || ".") as string;
			return (
				themeFg("muted", "grep ") +
				themeFg("accent", `/${pattern}/`) +
				themeFg("dim", ` in ${shortenPath(rawPath)}`)
			);
		}
		default: {
			const argsStr = JSON.stringify(args);
			const preview = argsStr.length > 50 ? `${argsStr.slice(0, 50)}...` : argsStr;
			return themeFg("accent", toolName) + themeFg("dim", ` ${preview}`);
		}
	}
}

interface UsageStats {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	contextTokens: number;
	turns: number;
}

type ChildStatus = "pending" | "running" | "completed" | "failed" | "aborted";

interface SingleResult {
	agent: string;
	agentSource: "user" | "project" | "unknown";
	task: string;
	status: ChildStatus;
	exitCode: number | null;
	messages: Message[];
	stderr: string;
	usage: UsageStats;
	model?: string;
	stopReason?: string;
	errorMessage?: string;
	terminationSignal?: NodeJS.Signals;
	step?: number;
	rexSession?: string;
	rexBlockId?: string;
}

interface SubagentDetails {
	mode: "single" | "parallel" | "chain";
	results: SingleResult[];
	isError: boolean;
	rexSessionLabel?: string;
}

function getFinalOutput(messages: Message[]): string {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg.role === "assistant") {
			for (const part of msg.content) {
				if (part.type === "text") return part.text;
			}
		}
	}
	return "";
}

function isFailedResult(result: SingleResult): boolean {
	return result.status === "failed" || result.status === "aborted";
}

function getFailureEvidence(result: SingleResult): string {
	const evidence: string[] = [];
	const seen = new Set<string>();
	const add = (label: string, value: string | undefined) => {
		const text = value?.trim();
		if (!text || seen.has(text)) return;
		seen.add(text);
		evidence.push(`${label}: ${text}`);
	};

	add("Error", result.errorMessage);
	add("Signal", result.terminationSignal);
	add("stderr", result.stderr);
	add("Assistant output", getFinalOutput(result.messages));
	return evidence.join("\n\n") || "(no output)";
}

function getFailureSummary(result: SingleResult): string {
	return (
		result.errorMessage?.trim() ||
		(result.terminationSignal ? `Terminated by signal ${result.terminationSignal}` : "") ||
		result.stderr.trim() ||
		getFinalOutput(result.messages) ||
		"(no output)"
	);
}

function getResultOutput(result: SingleResult): string {
	return isFailedResult(result) ? getFailureEvidence(result) : getFinalOutput(result.messages) || "(no output)";
}

function truncateParallelOutput(output: string): string {
	const byteLength = Buffer.byteLength(output, "utf8");
	if (byteLength <= PER_TASK_OUTPUT_CAP) return output;

	let truncated = output.slice(0, PER_TASK_OUTPUT_CAP);
	while (Buffer.byteLength(truncated, "utf8") > PER_TASK_OUTPUT_CAP) {
		truncated = truncated.slice(0, -1);
	}
	return `${truncated}\n\n[Output truncated: ${byteLength - Buffer.byteLength(truncated, "utf8")} bytes omitted. Full output preserved in tool details.]`;
}

function truncateModelOutput(output: string): string {
	const initial = truncateHead(output);
	if (!initial.truncated) return output;

	const body = truncateHead(output, {
		maxLines: DEFAULT_MAX_LINES - 2,
		maxBytes: DEFAULT_MAX_BYTES - TRUNCATION_NOTICE_RESERVE,
	});
	const omittedBytes = initial.totalBytes - body.outputBytes;
	const notice = `[Output truncated: ${omittedBytes} bytes omitted. Full output preserved in tool details.]`;
	return body.content ? `${body.content}\n\n${notice}` : notice;
}

type DisplayItem = { type: "text"; text: string } | { type: "toolCall"; name: string; args: Record<string, any> };

function getDisplayItems(messages: Message[]): DisplayItem[] {
	const items: DisplayItem[] = [];
	for (const msg of messages) {
		if (msg.role === "assistant") {
			for (const part of msg.content) {
				if (part.type === "text") items.push({ type: "text", text: part.text });
				else if (part.type === "toolCall") items.push({ type: "toolCall", name: part.name, args: part.arguments });
			}
		}
	}
	return items;
}

async function mapWithConcurrencyLimit<TIn, TOut>(
	items: TIn[],
	concurrency: number,
	fn: (item: TIn, index: number) => Promise<TOut>,
): Promise<TOut[]> {
	if (items.length === 0) return [];
	const limit = Math.max(1, Math.min(concurrency, items.length));
	const results: TOut[] = new Array(items.length);
	let nextIndex = 0;
	const workers = new Array(limit).fill(null).map(async () => {
		while (true) {
			const current = nextIndex++;
			if (current >= items.length) return;
			results[current] = await fn(items[current], current);
		}
	});
	await Promise.all(workers);
	return results;
}

const INHERITED_ENV_EXCLUDE = new Set([
	"REX_BLOCK",
	"OSC7577_TOKEN",
	"SHLVL",
	"PWD",
	"OLDPWD",
	"_",
	"TERM_SESSION_ID",
	"BUN_BE_BUN",
]);

async function createSubagentTempWorkspace(
	agentName: string,
	systemPrompt: string,
): Promise<{ dir: string; promptFilePath?: string; eventsFilePath: string }> {
	const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pi-subagent-"));
	await fs.promises.chmod(tmpDir, 0o700);
	const safeName = agentName.replace(/[^\w.-]+/g, "_");
	const eventsFilePath = path.join(tmpDir, `events-${safeName}.jsonl`);
	await fs.promises.writeFile(eventsFilePath, "", { encoding: "utf-8", mode: 0o600 });

	let promptFilePath: string | undefined;
	if (systemPrompt.trim()) {
		promptFilePath = path.join(tmpDir, `prompt-${safeName}.md`);
		await withFileMutationQueue(promptFilePath, async () => {
			await fs.promises.writeFile(promptFilePath!, systemPrompt, { encoding: "utf-8", mode: 0o600 });
		});
	}

	return { dir: tmpDir, promptFilePath, eventsFilePath };
}

async function createRexLaunchScript(
	tmpDir: string,
	agentName: string,
	command: string,
	args: string[],
	extraEnv: Record<string, string>,
): Promise<string> {
	const safeName = agentName.replace(/[^\w.-]+/g, "_");
	const mergedEnv: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (value !== undefined && !INHERITED_ENV_EXCLUDE.has(key) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
			mergedEnv[key] = value;
		}
	}
	Object.assign(mergedEnv, extraEnv);

	const payloadPath = path.join(tmpDir, `payload-${safeName}.json`);
	await fs.promises.writeFile(
		payloadPath,
		JSON.stringify({ command, args, env: mergedEnv }),
		{ encoding: "utf-8", mode: 0o600 },
	);

	const launchScriptPath = path.join(tmpDir, `launch-${safeName}.mjs`);
	const launchScript = [
		'import { spawn } from "node:child_process";',
		'import * as fs from "node:fs";',
		`const payloadPath = ${JSON.stringify(payloadPath)};`,
		'const payload = JSON.parse(fs.readFileSync(payloadPath, "utf-8"));',
		"// Burn after reading: delete the payload file immediately so secrets do not stay on disk",
		"try { fs.unlinkSync(payloadPath); } catch {}",
		"const childEnv = { ...process.env, ...payload.env };",
		"delete childEnv.BUN_BE_BUN;",
		"const child = spawn(payload.command, payload.args, {",
		'  stdio: "inherit",',
		"  env: childEnv,",
		"});",
		'process.on("SIGTERM", () => {',
		'  try { child.kill("SIGTERM"); } catch {}',
		"});",
		'child.on("error", (err) => {',
		"  console.error(err);",
		"  process.exit(1);",
		"});",
		'child.on("exit", (code, sig) => {',
		"  if (sig) process.kill(process.pid, sig);",
		"  process.exit(code ?? 0);",
		"});",
	].join("\n");
	await fs.promises.writeFile(launchScriptPath, launchScript, { encoding: "utf-8", mode: 0o700 });
	return launchScriptPath;
}

function isBunVirtualScriptPath(scriptPath: string | undefined): boolean {
	return (
		scriptPath !== undefined &&
		(scriptPath.startsWith("/$bunfs/root/") || /^[A-Za-z]:[\\/]~BUN[\\/]root[\\/]/.test(scriptPath))
	);
}

function isGenericJsRuntimeExec(execPath: string): boolean {
	const execName = path.basename(execPath).toLowerCase();
	return /^(node|bun)(\.exe)?$/.test(execName);
}

function isBunCompiledExecutable(): boolean {
	return isBunVirtualScriptPath(process.argv[1]) || !isGenericJsRuntimeExec(process.execPath);
}

function getPiInvocation(args: string[]): { command: string; args: string[] } {
	const currentScript = process.argv[1];
	if (currentScript && !isBunVirtualScriptPath(currentScript) && fs.existsSync(currentScript)) {
		return { command: process.execPath, args: [currentScript, ...args] };
	}

	if (!isGenericJsRuntimeExec(process.execPath)) {
		return { command: process.execPath, args };
	}

	return { command: "pi", args };
}

interface RexWorkspace {
	sessionId: string;
	sessionLabel: string;
	windowId?: string;
	anchorBlockId?: string;
}

async function resolveRexSubagentSessionLabel(
	cwd: string,
	piSessionName?: string,
	piSessionId?: string,
): Promise<string> {
	if (process.env.PI_REX_SUBAGENT_SESSION) {
		return process.env.PI_REX_SUBAGENT_SESSION;
	}

	// 1. If running inside Rex, inspect the current Rex session's label
	if (process.env.REX_BLOCK) {
		try {
			const { stdout } = await execFileAsync("rex", ["session", "inspect", "--json"], { timeout: 3_000 });
			const parsed = JSON.parse(stdout) as { label?: string; session_id?: string };
			const baseLabel = parsed.label?.trim();
			if (baseLabel) {
				const shortPi = piSessionId ? `-${piSessionId.slice(0, 6)}` : "";
				return `${baseLabel}:agents${shortPi}`;
			}
		} catch {
			// Fall through
		}
	}

	// 2. Otherwise derive from Pi session name or project folder + short Pi session ID
	const base = (piSessionName?.trim() || path.basename(cwd) || "pi").replace(/\s+/g, "-");
	const shortId = piSessionId ? piSessionId.slice(0, 6) : "local";
	return `${base}:agents-${shortId}`;
}

async function ensureRexSubagentSession(
	cwd: string,
	piSessionName?: string,
	piSessionId?: string,
): Promise<RexWorkspace | undefined> {
	if (process.env.PI_SUBAGENT_NO_REX === "1") return undefined;

	try {
		const sessionLabel = await resolveRexSubagentSessionLabel(cwd, piSessionName, piSessionId);
		const { stdout } = await execFileAsync("rex", ["ls", "--json"], { timeout: 5_000 });
		const parsed = JSON.parse(stdout) as { sessions?: Array<{ session_id: string; label: string }> };
		const existing = parsed.sessions?.find((s) => s.label === sessionLabel);
		if (existing) {
			return {
				sessionId: existing.session_id,
				sessionLabel,
			};
		}

		const createdRes = await execFileAsync(
			"rex",
			["new", sessionLabel, "-c", cwd, "--window", "dashboard", "--json"],
			{ timeout: 5_000 },
		);
		const created = JSON.parse(createdRes.stdout) as { session_id: string };
		return {
			sessionId: created.session_id,
			sessionLabel,
		};
	} catch {
		return undefined;
	}
}

async function createRexParallelWindow(
	sessionId: string,
	windowLabel: string,
	cwd: string,
): Promise<{ windowId: string; firstBlockId: string } | undefined> {
	try {
		const { stdout } = await execFileAsync(
			"rex",
			["window", "new", "-s", sessionId, windowLabel, "-c", cwd, "--focus=false", "--json"],
			{ timeout: 5_000 },
		);
		const parsed = JSON.parse(stdout) as { window_id: string; block_ids?: string[] };
		if (parsed.window_id && parsed.block_ids?.[0]) {
			return { windowId: parsed.window_id, firstBlockId: parsed.block_ids[0] };
		}
	} catch {
		// Fall back
	}
	return undefined;
}

type OnUpdateCallback = (partial: AgentToolResult<SubagentDetails>) => void;

interface DispatchDefaults {
	model?: string;
	thinkingLevel?: ThinkingLevel;
}

interface ProcessOutcome {
	code: number | null;
	signal: NodeJS.Signals | null;
	spawnError?: Error;
	blockId?: string;
}

interface ResolvedAgent {
	agent?: AgentConfig;
	available: AgentConfig[];
	cwd: string;
}

function resolveAgent(defaultCwd: string, scope: AgentScope, name: string, cwd?: string): ResolvedAgent {
	const effectiveCwd = path.resolve(defaultCwd, cwd ?? ".");
	const discovery = discoverAgents(effectiveCwd, scope);
	return {
		agent: discovery.agents.find((candidate) => candidate.name === name),
		available: discovery.agents,
		cwd: effectiveCwd,
	};
}

function createUnstartedResult(
	agent: string,
	task: string,
	step: number | undefined,
	status: "aborted" | "failed",
	errorMessage?: string,
): SingleResult {
	return {
		agent,
		agentSource: "unknown",
		task,
		status,
		exitCode: null,
		messages: [],
		stderr: "",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0, turns: 0 },
		errorMessage,
		step,
	};
}

interface RexPlacement {
	sessionId: string;
	sessionLabel: string;
	windowId?: string;
	splitAnchorBlockId?: string;
	splitDirection?: "right" | "below";
	onBlockCreated?: (blockId: string, windowId?: string) => void;
}

async function runSingleAgent(
	dispatchDefaults: DispatchDefaults,
	resolvedAgent: ResolvedAgent,
	agentName: string,
	task: string,
	step: number | undefined,
	signal: AbortSignal | undefined,
	onUpdate: OnUpdateCallback | undefined,
	makeDetails: (results: SingleResult[]) => SubagentDetails,
	rexPlacement?: RexPlacement,
): Promise<SingleResult> {
	if (signal?.aborted) {
		return createUnstartedResult(agentName, task, step, "aborted", "Subagent was aborted before starting");
	}

	const effectiveCwd = resolvedAgent.cwd;
	const agent = resolvedAgent.agent;
	if (!agent) {
		const available = resolvedAgent.available.map((candidate) => `"${candidate.name}"`).join(", ") || "none";
		return createUnstartedResult(
			agentName,
			task,
			step,
			"failed",
			`Unknown agent: "${agentName}". Available agents: ${available}.`,
		);
	}

	const inheritsDispatchConfig = !agent.model;
	const model = agent.model ?? dispatchDefaults.model;

	let tmpWorkspace: {
		dir: string;
		promptFilePath?: string;
		eventsFilePath: string;
	} | null = null;
	const currentResult: SingleResult = {
		agent: agentName,
		agentSource: agent.source,
		task,
		status: "running",
		exitCode: null,
		messages: [],
		stderr: "",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0, turns: 0 },
		model,
		step,
		rexSession: rexPlacement?.sessionLabel,
	};

	const emitUpdate = () => {
		onUpdate?.({
			content: [{ type: "text", text: getFinalOutput(currentResult.messages) || "(running...)" }],
			details: makeDetails([currentResult]),
		});
	};

	try {
		tmpWorkspace = await createSubagentTempWorkspace(agent.name, agent.systemPrompt);
		let rexLaunchScriptPath: string | undefined;
		if (rexPlacement) {
			const piArgs: string[] = ["--no-session", "-e", REPORTER_EXTENSION_PATH];
			if (model) piArgs.push("--model", model);
			if (inheritsDispatchConfig && dispatchDefaults.thinkingLevel) {
				piArgs.push("--thinking", dispatchDefaults.thinkingLevel);
			}
			if (agent.tools && agent.tools.length > 0) piArgs.push("--tools", agent.tools.join(","));
			if (tmpWorkspace.promptFilePath) {
				piArgs.push("--append-system-prompt", tmpWorkspace.promptFilePath);
			}
			piArgs.push("--", `Task: ${task}`);

			const invocation = getPiInvocation(piArgs);
			rexLaunchScriptPath = await createRexLaunchScript(
				tmpWorkspace.dir,
				agent.name,
				invocation.command,
				invocation.args,
				{
					PI_SUBAGENT_EVENTS_PATH: tmpWorkspace.eventsFilePath,
					PI_IS_SUBAGENT: "1",
				},
			);
		}

		if (signal?.aborted) {
			currentResult.status = "aborted";
			currentResult.errorMessage = "Subagent was aborted before starting";
			return currentResult;
		}

		emitUpdate();
		let wasAborted = false;

		const handleEventObject = (event: { type?: string; message?: Message; aborted?: boolean }) => {
			if (event.type === "message_end" && event.message) {
				const eventMessage = event.message;
				if (
					eventMessage.role !== "user" &&
					eventMessage.role !== "assistant" &&
					eventMessage.role !== "toolResult"
				) {
					return;
				}
				currentResult.messages.push(eventMessage);
				if (eventMessage.role === "assistant") {
					currentResult.usage.turns++;
					currentResult.usage.input += eventMessage.usage.input;
					currentResult.usage.output += eventMessage.usage.output;
					currentResult.usage.cacheRead += eventMessage.usage.cacheRead;
					currentResult.usage.cacheWrite += eventMessage.usage.cacheWrite;
					currentResult.usage.cost += eventMessage.usage.cost.total;
					currentResult.usage.contextTokens = eventMessage.usage.totalTokens;
					if (!currentResult.model) currentResult.model = eventMessage.model;
					currentResult.stopReason = eventMessage.stopReason;
					currentResult.errorMessage = eventMessage.errorMessage;
				}
				emitUpdate();
			} else if (event.type === "agent_settled" && event.aborted) {
				wasAborted = true;
			}
		};

		const outcome = await new Promise<ProcessOutcome>((resolve) => {
			let settled = false;
			let exited = false;
			let closed = false;
			let killTimer: ReturnType<typeof setTimeout> | undefined;
			let stdoutBuffer = "";
			let eventsReadOffset = 0;
			let eventsPartialLine = "";
			let pollTimer: ReturnType<typeof setInterval> | undefined;

			const pollEventsFile = () => {
				if (!tmpWorkspace) return;
				try {
					const stat = fs.statSync(tmpWorkspace.eventsFilePath);
					if (stat.size <= eventsReadOffset) return;
					const fd = fs.openSync(tmpWorkspace.eventsFilePath, "r");
					try {
						const length = stat.size - eventsReadOffset;
						const buf = Buffer.alloc(length);
						fs.readSync(fd, buf, 0, length, eventsReadOffset);
						eventsReadOffset = stat.size;
						const chunk = eventsPartialLine + buf.toString("utf-8");
						const lines = chunk.split("\n");
						eventsPartialLine = lines.pop() ?? "";
						for (const line of lines) {
							if (!line.trim()) continue;
							try {
								const parsed = JSON.parse(line);
								handleEventObject(parsed);
							} catch {
								// Ignore malformed line
							}
						}
					} finally {
						fs.closeSync(fd);
					}
				} catch {
					// Ignore transient read error
				}
			};

			let proc: ReturnType<typeof spawn>;
			const finish = (result: ProcessOutcome) => {
				if (settled) return;
				settled = true;
				closed = true;
				if (pollTimer) clearInterval(pollTimer);
				pollEventsFile();
				if (killTimer) clearTimeout(killTimer);
				if (signal) signal.removeEventListener("abort", abortProcess);
				resolve(result);
			};

			const abortProcess = () => {
				if (closed || exited || proc.exitCode !== null || proc.signalCode !== null) return;
				wasAborted = true;
				if (currentResult.rexBlockId) {
					execFile("rex", ["block", "close", currentResult.rexBlockId], () => {});
				}
				if (!proc.kill("SIGTERM")) return;
				killTimer = setTimeout(() => {
					if (!closed && !exited) proc.kill("SIGKILL");
				}, 5000);
			};

			if (rexPlacement && rexLaunchScriptPath) {
				// Interactive TUI mode inside Rex session
				const label = step !== undefined ? `${step}:${agentName}` : agentName;
				const rexArgs: string[] = [
					"run",
					"-s",
					rexPlacement.sessionId,
					"-c",
					effectiveCwd,
					"--label",
					label,
					"--focus=false",
					"--keep-open",
					"--shell=none",
					"--json",
					"--wait",
				];

				if (rexPlacement.splitAnchorBlockId) {
					rexArgs.push("-b", rexPlacement.splitAnchorBlockId);
					rexArgs.push(`--split=${rexPlacement.splitDirection ?? "right"}`);
				} else if (rexPlacement.windowId) {
					rexArgs.push("-w", rexPlacement.windowId);
				}

				if (isBunCompiledExecutable()) {
					rexArgs.push("--env", "BUN_BE_BUN=1");
				}

				rexArgs.push("--", process.execPath, rexLaunchScriptPath);

				pollTimer = setInterval(pollEventsFile, 150);

				try {
					proc = spawn("rex", rexArgs, {
						cwd: effectiveCwd,
						shell: false,
						stdio: ["ignore", "pipe", "pipe"],
					});
				} catch (error) {
					finish({
						code: null,
						signal: null,
						spawnError: error instanceof Error ? error : new Error(String(error)),
					});
					return;
				}

				proc.stdout?.on("data", (data) => {
					stdoutBuffer += data.toString();
					try {
						const parsed = JSON.parse(stdoutBuffer.trim()) as {
							window_id?: string;
							block_ids?: string[];
						};
						if (parsed.block_ids?.[0] && !currentResult.rexBlockId) {
							currentResult.rexBlockId = parsed.block_ids[0];
							rexPlacement.onBlockCreated?.(parsed.block_ids[0], parsed.window_id);
							emitUpdate();
						}
					} catch {
						// Waiting for complete creation JSON
					}
				});
			} else {
				// Fallback headless JSON subprocess mode
				const piArgs: string[] = ["--mode", "json", "-p", "--no-session"];
				if (model) piArgs.push("--model", model);
				if (inheritsDispatchConfig && dispatchDefaults.thinkingLevel) {
					piArgs.push("--thinking", dispatchDefaults.thinkingLevel);
				}
				if (agent.tools && agent.tools.length > 0) piArgs.push("--tools", agent.tools.join(","));
				if (tmpWorkspace?.promptFilePath) {
					piArgs.push("--append-system-prompt", tmpWorkspace.promptFilePath);
				}
				piArgs.push("--", `Task: ${task}`);

				const invocation = getPiInvocation(piArgs);
				try {
					proc = spawn(invocation.command, invocation.args, {
						cwd: effectiveCwd,
						shell: false,
						env: { ...process.env, PI_IS_SUBAGENT: "1" },
						stdio: ["ignore", "pipe", "pipe"],
					});
				} catch (error) {
					finish({
						code: null,
						signal: null,
						spawnError: error instanceof Error ? error : new Error(String(error)),
					});
					return;
				}

				proc.stdout?.on("data", (data) => {
					const lines = data.toString().split("\n");
					lines[0] = stdoutBuffer + lines[0];
					stdoutBuffer = lines.pop() || "";
					for (const line of lines) {
						if (!line.trim()) continue;
						try {
							const ev = JSON.parse(line) as JsonAgentSessionEvent;
							if (ev.type === "message_end") {
								handleEventObject({ type: "message_end", message: ev.message as Message });
							}
						} catch {
							// Ignore
						}
					}
				});
			}

			proc.stderr?.on("data", (data) => {
				currentResult.stderr += data.toString();
			});
			proc.on("exit", () => {
				exited = true;
			});
			proc.on("close", (code, terminationSignal) => {
				finish({ code, signal: terminationSignal });
			});
			proc.on("error", (error) => {
				finish({ code: null, signal: null, spawnError: error });
			});

			if (signal) {
				if (signal.aborted) abortProcess();
				else signal.addEventListener("abort", abortProcess, { once: true });
			}
		});

		currentResult.exitCode = outcome.code;
		currentResult.terminationSignal = outcome.signal ?? undefined;

		if (wasAborted) {
			currentResult.status = "aborted";
			currentResult.errorMessage ||= "Subagent was aborted";
		} else if (outcome.spawnError) {
			currentResult.status = "failed";
			currentResult.errorMessage = `Failed to spawn subagent: ${outcome.spawnError.message}`;
		} else if (outcome.signal) {
			currentResult.status = "failed";
			currentResult.errorMessage ||= `Subagent terminated by signal ${outcome.signal}`;
		} else if (outcome.code !== 0) {
			currentResult.status = "failed";
			currentResult.errorMessage ||= `Subagent exited with code ${outcome.code}`;
		} else if (currentResult.stopReason === "aborted") {
			currentResult.status = "aborted";
		} else if (currentResult.stopReason === "error") {
			currentResult.status = "failed";
		} else {
			currentResult.status = "completed";
		}
		return currentResult;
	} finally {
		if (tmpWorkspace) {
			try {
				fs.rmSync(tmpWorkspace.dir, { recursive: true, force: true });
			} catch {
				/* ignore */
			}
		}
	}
}

const TaskItem = Type.Object({
	agent: Type.String({ description: "Name of the agent to invoke" }),
	task: Type.String({ description: "Task to delegate to the agent" }),
	cwd: Type.Optional(Type.String({ description: "Working directory for the agent process" })),
});

const ChainItem = Type.Object({
	agent: Type.String({ description: "Name of the agent to invoke" }),
	task: Type.String({ description: "Task with optional {previous} placeholder for prior output" }),
	cwd: Type.Optional(Type.String({ description: "Working directory for the agent process" })),
});

const AgentScopeSchema = Type.Enum(["user", "project", "both"], {
	type: "string",
	description: 'Which agent directories to use. Default: "user". Use "both" to include project-local agents.',
	default: "user",
});

const SubagentParams = Type.Object({
	agent: Type.Optional(Type.String({ description: "Name of the agent to invoke (for single mode)" })),
	task: Type.Optional(Type.String({ description: "Task to delegate (for single mode)" })),
	tasks: Type.Optional(Type.Array(TaskItem, { description: "Array of {agent, task} for parallel execution" })),
	chain: Type.Optional(Type.Array(ChainItem, { description: "Array of {agent, task} for sequential execution" })),
	agentScope: Type.Optional(AgentScopeSchema),
	confirmProjectAgents: Type.Optional(
		Type.Boolean({ description: "Prompt before running project-local agents. Default: true.", default: true }),
	),
	cwd: Type.Optional(Type.String({ description: "Working directory for the agent process (single mode)" })),
});

export default function (pi: ExtensionAPI) {
	// Subagent child processes set PI_IS_SUBAGENT=1 so they don't recursively register/invoke subagents
	if (process.env.PI_IS_SUBAGENT === "1") return;

	pi.on("tool_result", (event) => {
		if (event.toolName !== "subagent") return;
		const details = event.details as SubagentDetails | undefined;
		if (details?.isError) return { isError: true };
	});

	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		description: [
			"Delegate tasks to specialized subagents (`scout`, `planner`, `worker`, `reviewer`) with isolated context.",
			"Each subagent runs in an observable Rex terminal tab/pane inside the `pi-subagents` session.",
			"Modes: single (agent + task), parallel (tasks array), chain (sequential with {previous} placeholder).",
			`Default agent scope is "user" (from ${path.join(getAgentDir(), "agents")}).`,
			`To enable project-local agents in ${CONFIG_DIR_NAME}/agents, set agentScope: "both" (or "project").`,
		].join(" "),
		promptSnippet:
			"Delegate codebase exploration, multi-step research, planning, review, or parallel work to specialized subagents (`scout`, `planner`, `worker`, `reviewer`) in Rex",
		promptGuidelines: [
			"Use the `subagent` tool (especially `scout` or parallel `scout` tasks) when asked to investigate, explore, or survey a codebase or multiple areas, so the exploration runs in an isolated context and is observable in Rex.",
			"Use the `subagent` tool with `reviewer` when asked for a thorough code review, or `chain` / `parallel` when a task decomposes into distinct steps or independent subtasks.",
		],
		parameters: SubagentParams,

		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const agentScope: AgentScope = params.agentScope ?? "user";
			const dispatchDefaults: DispatchDefaults = {
				model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
				thinkingLevel: ctx.thinkingLevel,
			};
			const discovery = discoverAgents(ctx.cwd, agentScope);
			const agents = discovery.agents;
			const confirmProjectAgents = params.confirmProjectAgents ?? true;

			const hasChain = (params.chain?.length ?? 0) > 0;
			const hasTasks = (params.tasks?.length ?? 0) > 0;
			const hasSingle = Boolean(params.agent && params.task);
			const modeCount = Number(hasChain) + Number(hasTasks) + Number(hasSingle);

			const rexWorkspace = await ensureRexSubagentSession(
				ctx.cwd,
				ctx.sessionManager.getSessionName(),
				ctx.sessionManager.getSessionId(),
			);

			const makeDetails =
				(mode: "single" | "parallel" | "chain", forceError = false) =>
				(results: SingleResult[]): SubagentDetails => ({
					mode,
					results,
					isError: forceError || results.some(isFailedResult),
					rexSessionLabel: rexWorkspace?.sessionLabel,
				});

			if (modeCount !== 1) {
				const available = agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none";
				return {
					content: [
						{
							type: "text",
							text: `Invalid parameters. Provide exactly one mode.\nAvailable agents: ${available}`,
						},
					],
					details: makeDetails("single", true)([]),
				};
			}

			const resolvedChain = (params.chain ?? []).map((step) =>
				resolveAgent(ctx.cwd, agentScope, step.agent, step.cwd),
			);
			const resolvedTasks = (params.tasks ?? []).map((task) =>
				resolveAgent(ctx.cwd, agentScope, task.agent, task.cwd),
			);
			const resolvedSingle = params.agent ? resolveAgent(ctx.cwd, agentScope, params.agent, params.cwd) : undefined;

			if ((agentScope === "project" || agentScope === "both") && confirmProjectAgents && ctx.hasUI) {
				let selectedAgents: ResolvedAgent[] = [];
				if (hasChain) selectedAgents = resolvedChain;
				else if (hasTasks) selectedAgents = resolvedTasks;
				else if (resolvedSingle) selectedAgents = [resolvedSingle];
				const projectAgentsByPath = new Map<string, AgentConfig>();
				for (const resolved of selectedAgents) {
					if (resolved.agent?.source === "project") {
						projectAgentsByPath.set(resolved.agent.filePath, resolved.agent);
					}
				}

				const trustedProjectAgentsDir =
					ctx.isProjectTrusted() && discovery.projectAgentsDir
						? fs.realpathSync(discovery.projectAgentsDir)
						: undefined;
				const projectAgentsRequested = Array.from(projectAgentsByPath.values()).filter(
					(agent) =>
						!trustedProjectAgentsDir || fs.realpathSync(path.dirname(agent.filePath)) !== trustedProjectAgentsDir,
				);
				if (projectAgentsRequested.length > 0) {
					const sources = projectAgentsRequested.map((agent) => `- ${agent.name}: ${agent.filePath}`).join("\n");
					const ok = await ctx.ui.confirm(
						"Run project-local agents?",
						`Sources:\n${sources}\n\nProject agents are repo-controlled. Only continue for trusted repositories.`,
						{ blockedKind: "permission" },
					);
					if (!ok) {
						return {
							content: [{ type: "text", text: "Canceled: project-local agents not approved." }],
							details: makeDetails(hasChain ? "chain" : hasTasks ? "parallel" : "single")([]),
						};
					}
				}
			}

			if (params.chain && params.chain.length > 0) {
				const results: SingleResult[] = [];
				let previousOutput = "";
				let chainWindowId: string | undefined;
				let lastBlockId: string | undefined;

				for (let i = 0; i < params.chain.length; i++) {
					const step = params.chain[i];
					const taskWithContext = step.task.replace(/\{previous\}/g, previousOutput);

					const chainUpdate: OnUpdateCallback | undefined = onUpdate
						? (partial) => {
								const currentResult = partial.details?.results[0];
								if (currentResult) {
									const allResults = [...results, currentResult];
									onUpdate({
										content: partial.content,
										details: makeDetails("chain")(allResults),
									});
								}
							}
						: undefined;

					const placement: RexPlacement | undefined = rexWorkspace
						? {
								sessionId: rexWorkspace.sessionId,
								sessionLabel: rexWorkspace.sessionLabel,
								windowId: chainWindowId,
								splitAnchorBlockId: lastBlockId,
								splitDirection: i % 2 === 1 ? "right" : "below",
								onBlockCreated: (blockId, winId) => {
									lastBlockId = blockId;
									if (winId) chainWindowId = winId;
								},
							}
						: undefined;

					const result = await runSingleAgent(
						dispatchDefaults,
						resolvedChain[i],
						step.agent,
						taskWithContext,
						i + 1,
						signal,
						chainUpdate,
						makeDetails("chain"),
						placement,
					);
					results.push(result);

					const isError = isFailedResult(result);
					if (isError) {
						const errorMsg = getResultOutput(result);
						return {
							content: [
								{
									type: "text",
									text: truncateModelOutput(`Chain stopped at step ${i + 1} (${step.agent}): ${errorMsg}`),
								},
							],
							details: makeDetails("chain")(results),
						};
					}
					previousOutput = getFinalOutput(result.messages);
				}
				return {
					content: [
						{
							type: "text",
							text: truncateModelOutput(getFinalOutput(results[results.length - 1].messages) || "(no output)"),
						},
					],
					details: makeDetails("chain")(results),
				};
			}

			if (params.tasks && params.tasks.length > 0) {
				if (params.tasks.length > MAX_PARALLEL_TASKS)
					return {
						content: [
							{
								type: "text",
								text: `Too many parallel tasks (${params.tasks.length}). Max is ${MAX_PARALLEL_TASKS}.`,
							},
						],
						details: makeDetails("parallel", true)([]),
					};

				const allResults: SingleResult[] = new Array(params.tasks.length);

				for (let i = 0; i < params.tasks.length; i++) {
					allResults[i] = {
						agent: params.tasks[i].agent,
						agentSource: "unknown",
						task: params.tasks[i].task,
						status: "pending",
						exitCode: null,
						messages: [],
						stderr: "",
						usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0, turns: 0 },
						rexSession: rexWorkspace?.sessionLabel,
					};
				}

				const emitParallelUpdate = () => {
					if (onUpdate) {
						const running = allResults.filter((result) => result.status === "running").length;
						const pending = allResults.filter((result) => result.status === "pending").length;
						const done = allResults.length - running - pending;
						onUpdate({
							content: [
								{
									type: "text",
									text: `Parallel: ${done}/${allResults.length} done, ${running} running, ${pending} pending...`,
								},
							],
							details: makeDetails("parallel")([...allResults]),
						});
					}
				};

				const results = await mapWithConcurrencyLimit(params.tasks, MAX_CONCURRENCY, async (t, index) => {
					const placement: RexPlacement | undefined = rexWorkspace
						? {
								sessionId: rexWorkspace.sessionId,
								sessionLabel: rexWorkspace.sessionLabel,
							}
						: undefined;

					const result = await runSingleAgent(
						dispatchDefaults,
						resolvedTasks[index],
						t.agent,
						t.task,
						index + 1,
						signal,
						(partial) => {
							if (partial.details?.results[0]) {
								allResults[index] = partial.details.results[0];
								emitParallelUpdate();
							}
						},
						makeDetails("parallel"),
						placement,
					);
					allResults[index] = result;
					emitParallelUpdate();
					return result;
				});

				const successCount = results.filter((r) => !isFailedResult(r)).length;
				const summaries = results.map((r) => {
					const output = truncateParallelOutput(getResultOutput(r));
					const status =
						isFailedResult(r) && r.stopReason && r.stopReason !== "end"
							? `${r.status} (${r.stopReason})`
							: r.status;
					return `### [${r.agent}] ${status}\n\n${output}`;
				});
				return {
					content: [
						{
							type: "text",
							text: `Parallel: ${successCount}/${results.length} succeeded\n\n${summaries.join("\n\n---\n\n")}`,
						},
					],
					details: makeDetails("parallel")(results),
				};
			}

			if (params.agent && params.task && resolvedSingle) {
				const placement: RexPlacement | undefined = rexWorkspace
					? {
							sessionId: rexWorkspace.sessionId,
							sessionLabel: rexWorkspace.sessionLabel,
						}
					: undefined;

				const result = await runSingleAgent(
					dispatchDefaults,
					resolvedSingle,
					params.agent,
					params.task,
					undefined,
					signal,
					onUpdate,
					makeDetails("single"),
					placement,
				);
				const isError = isFailedResult(result);
				if (isError) {
					const errorMsg = getResultOutput(result);
					return {
						content: [
							{
								type: "text",
								text: truncateModelOutput(`Agent ${result.stopReason || result.status}: ${errorMsg}`),
							},
						],
						details: makeDetails("single")([result]),
					};
				}
				return {
					content: [
						{
							type: "text",
							text: truncateModelOutput(getFinalOutput(result.messages) || "(no output)"),
						},
					],
					details: makeDetails("single")([result]),
				};
			}

			const available = agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none";
			return {
				content: [{ type: "text", text: `Invalid parameters. Available agents: ${available}` }],
				details: makeDetails("single", true)([]),
			};
		},

		renderCall(args, theme, _context) {
			const scope: AgentScope = args.agentScope ?? "user";
			const rexBadge = theme.fg("accent", " [rex]");
			if (args.chain && args.chain.length > 0) {
				let text =
					theme.fg("toolTitle", theme.bold("subagent ")) +
					theme.fg("accent", `chain (${args.chain.length} steps)`) +
					theme.fg("muted", ` [${scope}]`) +
					rexBadge;
				for (let i = 0; i < Math.min(args.chain.length, 3); i++) {
					const step = args.chain[i];
					const cleanTask = step.task.replace(/\{previous\}/g, "").trim();
					const preview = cleanTask.length > 40 ? `${cleanTask.slice(0, 40)}...` : cleanTask;
					text +=
						"\n  " +
						theme.fg("muted", `${i + 1}.`) +
						" " +
						theme.fg("accent", step.agent) +
						theme.fg("dim", ` ${preview}`);
				}
				if (args.chain.length > 3) text += `\n  ${theme.fg("muted", `... +${args.chain.length - 3} more`)}`;
				return new Text(text, 0, 0);
			}
			if (args.tasks && args.tasks.length > 0) {
				let text =
					theme.fg("toolTitle", theme.bold("subagent ")) +
					theme.fg("accent", `parallel (${args.tasks.length} tasks)`) +
					theme.fg("muted", ` [${scope}]`) +
					rexBadge;
				for (const t of args.tasks.slice(0, 3)) {
					const preview = t.task.length > 40 ? `${t.task.slice(0, 40)}...` : t.task;
					text += `\n  ${theme.fg("accent", t.agent)}${theme.fg("dim", ` ${preview}`)}`;
				}
				if (args.tasks.length > 3) text += `\n  ${theme.fg("muted", `... +${args.tasks.length - 3} more`)}`;
				return new Text(text, 0, 0);
			}
			const agentName = args.agent || "...";
			const preview = args.task ? (args.task.length > 60 ? `${args.task.slice(0, 60)}...` : args.task) : "...";
			let text =
				theme.fg("toolTitle", theme.bold("subagent ")) +
				theme.fg("accent", agentName) +
				theme.fg("muted", ` [${scope}]`) +
				rexBadge;
			text += `\n  ${theme.fg("dim", preview)}`;
			return new Text(text, 0, 0);
		},

		renderResult(result, { expanded }, theme, _context) {
			const details = result.details as SubagentDetails | undefined;
			if (!details || details.results.length === 0) {
				const text = result.content[0];
				return new Text(text?.type === "text" ? text.text : "(no output)", 0, 0);
			}

			const mdTheme = getMarkdownTheme();

			const renderDisplayItems = (items: DisplayItem[], limit?: number) => {
				const toShow = limit ? items.slice(-limit) : items;
				const skipped = limit && items.length > limit ? items.length - limit : 0;
				let text = "";
				if (skipped > 0) text += theme.fg("muted", `... ${skipped} earlier items\n`);
				for (const item of toShow) {
					if (item.type === "text") {
						const preview = expanded ? item.text : item.text.split("\n").slice(0, 3).join("\n");
						text += `${theme.fg("toolOutput", preview)}\n`;
					} else {
						text += `${theme.fg("muted", "→ ") + formatToolCall(item.name, item.args, theme.fg.bind(theme))}\n`;
					}
				}
				return text.trimEnd();
			};

			const resultIcon = (child: SingleResult): string => {
				if (child.status === "pending" || child.status === "running") {
					return theme.fg("warning", "⏳");
				}
				if (isFailedResult(child)) return theme.fg("error", "✗");
				return theme.fg("success", "✓");
			};

			const formatRexLocation = (r: SingleResult): string => {
				if (!r.rexSession) return "";
				return theme.fg("dim", ` [rex:${r.rexSession}${r.rexBlockId ? ` ${r.rexBlockId.slice(0, 14)}` : ""}]`);
			};

			if (details.mode === "single" && details.results.length === 1) {
				const r = details.results[0];
				const isError = isFailedResult(r);
				const isRunning = r.status === "pending" || r.status === "running";
				const icon = resultIcon(r);
				const displayItems = getDisplayItems(r.messages);
				const finalOutput = getFinalOutput(r.messages);

				if (expanded) {
					const container = new Container();
					let header = `${icon} ${theme.fg("toolTitle", theme.bold(r.agent))}${theme.fg("muted", ` (${r.agentSource})`)}${formatRexLocation(r)}`;
					if (isRunning) header += ` ${theme.fg("warning", `[${r.status}]`)}`;
					else if (isError) header += ` ${theme.fg("error", `[${r.stopReason ?? r.status}]`)}`;
					container.addChild(new Text(header, 0, 0));
					if (isError && r.errorMessage)
						container.addChild(new Text(theme.fg("error", `Error: ${r.errorMessage}`), 0, 0));
					if (r.terminationSignal)
						container.addChild(new Text(theme.fg("error", `Signal: ${r.terminationSignal}`), 0, 0));
					if (r.stderr.trim()) container.addChild(new Text(theme.fg("error", `stderr: ${r.stderr.trim()}`), 0, 0));
					container.addChild(new Spacer(1));
					container.addChild(new Text(theme.fg("muted", "─── Task ───"), 0, 0));
					container.addChild(new Text(theme.fg("dim", r.task), 0, 0));
					container.addChild(new Spacer(1));
					container.addChild(new Text(theme.fg("muted", "─── Output ───"), 0, 0));
					if (displayItems.length === 0 && !finalOutput) {
						container.addChild(new Text(theme.fg("muted", "(no output)"), 0, 0));
					} else {
						for (const item of displayItems) {
							if (item.type === "toolCall")
								container.addChild(
									new Text(
										theme.fg("muted", "→ ") + formatToolCall(item.name, item.args, theme.fg.bind(theme)),
										0,
										0,
									),
								);
						}
						if (finalOutput) {
							container.addChild(new Spacer(1));
							container.addChild(new Markdown(finalOutput.trim(), 0, 0, mdTheme));
						}
					}
					const usageStr = formatUsageStats(r.usage, r.model);
					if (usageStr) {
						container.addChild(new Spacer(1));
						container.addChild(new Text(theme.fg("dim", usageStr), 0, 0));
					}
					return container;
				}

				let text = `${icon} ${theme.fg("toolTitle", theme.bold(r.agent))}${theme.fg("muted", ` (${r.agentSource})`)}${formatRexLocation(r)}`;
				if (isRunning) text += ` ${theme.fg("warning", `[${r.status}]`)}`;
				else if (isError) text += ` ${theme.fg("error", `[${r.stopReason ?? r.status}]`)}`;
				if (isError && r.errorMessage) text += `\n${theme.fg("error", `Error: ${r.errorMessage}`)}`;
				else if (displayItems.length === 0) text += `\n${theme.fg("muted", "(no output)")}`;
				else {
					text += `\n${renderDisplayItems(displayItems, COLLAPSED_ITEM_COUNT)}`;
					if (displayItems.length > COLLAPSED_ITEM_COUNT) text += `\n${theme.fg("muted", "(Ctrl+O to expand)")}`;
				}
				const usageStr = formatUsageStats(r.usage, r.model);
				if (usageStr) text += `\n${theme.fg("dim", usageStr)}`;
				return new Text(text, 0, 0);
			}

			const aggregateUsage = (results: SingleResult[]): UsageStats => {
				const total: UsageStats = {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					cost: 0,
					contextTokens: 0,
					turns: 0,
				};
				for (const result of results) {
					total.input += result.usage.input;
					total.output += result.usage.output;
					total.cacheRead += result.usage.cacheRead;
					total.cacheWrite += result.usage.cacheWrite;
					total.cost += result.usage.cost;
					total.turns += result.usage.turns;
				}
				return total;
			};

			if (details.mode === "chain") {
				const successCount = details.results.filter((result) => result.status === "completed").length;
				const hasActive = details.results.some(
					(result) => result.status === "pending" || result.status === "running",
				);
				let icon = theme.fg("error", "✗");
				if (hasActive) icon = theme.fg("warning", "⏳");
				else if (successCount === details.results.length) icon = theme.fg("success", "✓");

				if (expanded) {
					const container = new Container();
					container.addChild(
						new Text(
							icon +
								" " +
								theme.fg("toolTitle", theme.bold("chain ")) +
								theme.fg("accent", `${successCount}/${details.results.length} steps`),
							0,
							0,
						),
					);

					for (const r of details.results) {
						const rIcon = resultIcon(r);
						const displayItems = getDisplayItems(r.messages);
						const finalOutput = getFinalOutput(r.messages);

						container.addChild(new Spacer(1));
						container.addChild(
							new Text(
								`${theme.fg("muted", `─── Step ${r.step}: `) + theme.fg("accent", r.agent)} ${rIcon}${formatRexLocation(r)}`,
								0,
								0,
							),
						);
						container.addChild(new Text(theme.fg("muted", "Task: ") + theme.fg("dim", r.task), 0, 0));
						if (isFailedResult(r) && r.errorMessage)
							container.addChild(new Text(theme.fg("error", `Error: ${r.errorMessage}`), 0, 0));
						if (r.terminationSignal)
							container.addChild(new Text(theme.fg("error", `Signal: ${r.terminationSignal}`), 0, 0));
						if (r.stderr.trim())
							container.addChild(new Text(theme.fg("error", `stderr: ${r.stderr.trim()}`), 0, 0));

						for (const item of displayItems) {
							if (item.type === "toolCall") {
								container.addChild(
									new Text(
										theme.fg("muted", "→ ") + formatToolCall(item.name, item.args, theme.fg.bind(theme)),
										0,
										0,
									),
								);
							}
						}

						if (finalOutput) {
							container.addChild(new Spacer(1));
							container.addChild(new Markdown(finalOutput.trim(), 0, 0, mdTheme));
						}

						const stepUsage = formatUsageStats(r.usage, r.model);
						if (stepUsage) container.addChild(new Text(theme.fg("dim", stepUsage), 0, 0));
					}

					const usageStr = formatUsageStats(aggregateUsage(details.results));
					if (usageStr) {
						container.addChild(new Spacer(1));
						container.addChild(new Text(theme.fg("dim", `Total: ${usageStr}`), 0, 0));
					}
					return container;
				}

				let text =
					icon +
					" " +
					theme.fg("toolTitle", theme.bold("chain ")) +
					theme.fg("accent", `${successCount}/${details.results.length} steps`);
				for (const r of details.results) {
					const rIcon = resultIcon(r);
					const displayItems = getDisplayItems(r.messages);
					text += `\n\n${theme.fg("muted", `─── Step ${r.step}: `)}${theme.fg("accent", r.agent)} ${rIcon}${formatRexLocation(r)}`;
					if (displayItems.length === 0) {
						const failed = isFailedResult(r);
						const summary = failed ? getFailureSummary(r) : "(no output)";
						text += `\n${theme.fg(failed ? "error" : "muted", summary)}`;
					} else {
						text += `\n${renderDisplayItems(displayItems, 5)}`;
					}
				}
				const usageStr = formatUsageStats(aggregateUsage(details.results));
				if (usageStr) text += `\n\n${theme.fg("dim", `Total: ${usageStr}`)}`;
				text += `\n${theme.fg("muted", "(Ctrl+O to expand)")}`;
				return new Text(text, 0, 0);
			}

			if (details.mode === "parallel") {
				const running = details.results.filter((result) => result.status === "running").length;
				const pending = details.results.filter((result) => result.status === "pending").length;
				const successCount = details.results.filter((result) => result.status === "completed").length;
				const failCount = details.results.filter(isFailedResult).length;
				const isRunning = running > 0 || pending > 0;
				let icon = theme.fg("success", "✓");
				if (isRunning) icon = theme.fg("warning", "⏳");
				else if (failCount > 0) icon = theme.fg("warning", "◐");
				const status = isRunning
					? `${successCount + failCount}/${details.results.length} done, ${running} running, ${pending} pending`
					: `${successCount}/${details.results.length} tasks`;

				if (expanded && !isRunning) {
					const container = new Container();
					container.addChild(
						new Text(
							`${icon} ${theme.fg("toolTitle", theme.bold("parallel "))}${theme.fg("accent", status)}`,
							0,
							0,
						),
					);

					for (const r of details.results) {
						const rIcon = resultIcon(r);
						const displayItems = getDisplayItems(r.messages);
						const finalOutput = getFinalOutput(r.messages);

						container.addChild(new Spacer(1));
						container.addChild(
							new Text(
								`${theme.fg("muted", "─── ") + theme.fg("accent", r.agent)} ${rIcon}${formatRexLocation(r)}`,
								0,
								0,
							),
						);
						container.addChild(new Text(theme.fg("muted", "Task: ") + theme.fg("dim", r.task), 0, 0));
						if (isFailedResult(r) && r.errorMessage)
							container.addChild(new Text(theme.fg("error", `Error: ${r.errorMessage}`), 0, 0));
						if (r.terminationSignal)
							container.addChild(new Text(theme.fg("error", `Signal: ${r.terminationSignal}`), 0, 0));
						if (r.stderr.trim())
							container.addChild(new Text(theme.fg("error", `stderr: ${r.stderr.trim()}`), 0, 0));

						for (const item of displayItems) {
							if (item.type === "toolCall") {
								container.addChild(
									new Text(
										theme.fg("muted", "→ ") + formatToolCall(item.name, item.args, theme.fg.bind(theme)),
										0,
										0,
									),
								);
							}
						}

						if (finalOutput) {
							container.addChild(new Spacer(1));
							container.addChild(new Markdown(finalOutput.trim(), 0, 0, mdTheme));
						}

						const taskUsage = formatUsageStats(r.usage, r.model);
						if (taskUsage) container.addChild(new Text(theme.fg("dim", taskUsage), 0, 0));
					}

					const usageStr = formatUsageStats(aggregateUsage(details.results));
					if (usageStr) {
						container.addChild(new Spacer(1));
						container.addChild(new Text(theme.fg("dim", `Total: ${usageStr}`), 0, 0));
					}
					return container;
				}

				let text = `${icon} ${theme.fg("toolTitle", theme.bold("parallel "))}${theme.fg("accent", status)}`;
				for (const r of details.results) {
					const rIcon = resultIcon(r);
					const displayItems = getDisplayItems(r.messages);
					text += `\n\n${theme.fg("muted", "─── ")}${theme.fg("accent", r.agent)} ${rIcon}${formatRexLocation(r)}`;
					if (displayItems.length === 0) {
						const failed = isFailedResult(r);
						let summary = "(no output)";
						if (r.status === "pending") summary = "(pending...)";
						else if (r.status === "running") summary = "(running...)";
						else if (failed) summary = getFailureSummary(r);
						text += `\n${theme.fg(failed ? "error" : "muted", summary)}`;
					} else {
						text += `\n${renderDisplayItems(displayItems, 5)}`;
					}
				}
				if (!isRunning) {
					const usageStr = formatUsageStats(aggregateUsage(details.results));
					if (usageStr) text += `\n\n${theme.fg("dim", `Total: ${usageStr}`)}`;
				}
				if (!expanded) text += `\n${theme.fg("muted", "(Ctrl+O to expand)")}`;
				return new Text(text, 0, 0);
			}

			const text = result.content[0];
			return new Text(text?.type === "text" ? text.text : "(no output)", 0, 0);
		},
	});
}
