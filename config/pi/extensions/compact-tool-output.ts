import type { ExtensionAPI, ToolRendererResolver } from "@earendil-works/pi-coding-agent";
import { type Component, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";

const CODEMODE_CALL_ROWS = 3;
const SHELL_CALL_ROWS = 2;
const RESULT_ROWS = 4;

export class CompactPreview implements Component {
	readonly original: Component;
	private readonly maxRows: number;
	private readonly hint: string;
	private cached?: { width: number; rows: string[] };

	constructor(original: Component, maxRows: number, hint: string) {
		this.original = original;
		this.maxRows = maxRows;
		this.hint = hint;
	}

	render(width: number): string[] {
		if (this.cached?.width === width) return this.cached.rows;
		const visible = this.original.render(width).filter((row) => stripTerminalSequences(row).trim() !== "");
		const rows = visible.length <= this.maxRows
			? visible
			: [...visible.slice(0, this.maxRows - 1), truncateToWidth(this.hint, width)];
		this.cached = { width, rows };
		return rows;
	}

	invalidate(): void {
		this.cached = undefined;
		this.original.invalidate();
	}
}

const resolveRenderer: ToolRendererResolver = (toolName, next) => {
	const original = next();
	if (!original || (toolName !== "codemode" && toolName !== "bash" && toolName !== "powershell")) {
		return original;
	}
	const { renderCall, renderResult } = original;
	const callRows = toolName === "codemode" ? CODEMODE_CALL_ROWS : SHELL_CALL_ROWS;

	return {
		...original,
		renderCall: renderCall && ((args, theme, context) => {
			const last = context.lastComponent;
			// Stock renderers reuse lastComponent as a Text or Container, not our wrapper.
			const component = renderCall(args, theme, {
				...context,
				lastComponent: last instanceof CompactPreview ? last.original : last,
			});
			if (context.expanded) return component;
			return new CompactPreview(component, callRows, `… ${context.keyHint("app.tools.expand", "to expand")}`);
		}),
		renderResult: renderResult && ((result, options, theme, context) => {
			const last = context.lastComponent;
			const component = renderResult(result, options, theme, {
				...context,
				lastComponent: last instanceof CompactPreview ? last.original : last,
			});
			if (options.expanded) return component;
			return new CompactPreview(component, RESULT_ROWS, `… ${context.keyHint("app.tools.expand", "to expand")}`);
		}),
	};
};

export default function (pi: ExtensionAPI): void {
	pi.registerToolRenderer(resolveRenderer);
}
