// Elapsed-time display for the currently running tool command. quiet-
// tools renders tool rows only while Ctrl+O is expanded; while a tool
// runs its row can therefore carry a live " · 45s" suffix in the call
// line, which re-renders by invalidating that one row. The state is
// deliberately single-shot: the moment the tool result arrives the
// timer is discarded and the row goes back to plain. Finished rows and
// reloaded sessions show nothing.

export const RUN_TIMER_PREFIX = " · ";

// "45s", "4m03s", "1h02m03s", sub-second rounds down to "<1s".
export function formatElapsed(ms: number): string {
	const clamped = Math.max(0, Math.floor(ms));
	if (clamped < 1000) {
		return "<1s";
	}
	const seconds = Math.floor((clamped % 60000) / 1000);
	const minutes = Math.floor((clamped % 3600000) / 60000);
	const hours = Math.floor(clamped / 3600000);
	const padded = (value: number): string => String(value).padStart(2, "0");
	if (hours > 0) {
		return `${hours}h${padded(minutes)}m${padded(seconds)}s`;
	}
	if (minutes > 0) {
		return `${minutes}m${padded(seconds)}s`;
	}
	return `${seconds}s`;
}

export interface RunningRenderInput {
	expanded: boolean;
	now: number;
	/** Redraw of the row this render belongs to (from ToolRenderContext). */
	invalidate: () => void;
}

export class RunningCommandTimer {
	private activeId: string | undefined;
	private startedAt: number | undefined;
	private invalidate: (() => void) | undefined;

	/** Track a new call; a still-running predecessor is replaced. */
	start(toolCallId: string, now: number): void {
		this.activeId = toolCallId;
		this.startedAt = now;
		// The replaced command's row, if it was rendering, is stale.
		this.invalidate = undefined;
	}

	/**
	 * Clear the state when the command's result arrives. Returns the
	 * captured invalidate so the caller can repaint the row plain one
	 * last time; undefined when something else was active or the row
	 * was collapsed.
	 */
	finish(toolCallId: string): (() => void) | undefined {
		if (this.activeId !== toolCallId) {
			return undefined;
		}
		this.activeId = undefined;
		this.startedAt = undefined;
		const invalidate = this.invalidate;
		this.invalidate = undefined;
		return invalidate;
	}

	/**
	 * Call from the row's render. Expanded running rows capture their
	 * invalidate and return the live suffix; collapsed and foreign rows
	 * drop stale captures and render nothing.
	 */
	render(toolCallId: string, input: RunningRenderInput): string {
		if (input.expanded && this.activeId === toolCallId) {
			this.invalidate = input.invalidate;
			const elapsed = input.now - (this.startedAt ?? input.now);
			return `${RUN_TIMER_PREFIX}${formatElapsed(elapsed)}`;
		}
		if (this.activeId === toolCallId) {
			this.invalidate = undefined;
		}
		return "";
	}

	/** Per-second tick from the caller's interval: repaint the row. */
	tick(): void {
		this.invalidate?.();
	}

	idle(): boolean {
		return this.activeId === undefined;
	}

	reset(): void {
		this.activeId = undefined;
		this.startedAt = undefined;
		this.invalidate = undefined;
	}
}
