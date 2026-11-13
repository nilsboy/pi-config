import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import {
	SCROLL_CURSOR_EVENT,
	scrollCursorWidgetLine,
} from "./lib/scroll-cursor.ts";

// Parks the hardware cursor above the editor while vi scroll mode is
// active: pi-tui positions the terminal cursor on the bottom-most
// rendered marker line, and the vi editor stops emitting its prompt
// marker while scrolling, so the blinking cursor leaves the prompt.
// vi-editor emits SCROLL_CURSOR_EVENT on scroll enter/exit; session
// starts and plan-mode handovers arrive here as explicit clears.

const WIDGET_KEY = "scroll-cursor";

export default function scrollCursorExtension(pi: ExtensionAPI): void {
	let boundCtx: ExtensionContext | undefined;

	function setWidget(active: boolean): void {
		if (!boundCtx || boundCtx.mode !== "tui" || !boundCtx.hasUI) {
			return;
		}
		boundCtx.ui.setWidget(
			WIDGET_KEY,
			active ? scrollCursorWidgetLine() : undefined,
		);
	}

	pi.on("session_start", async (_event, ctx) => {
		boundCtx = ctx;
		setWidget(false);
	});

	pi.events.on(SCROLL_CURSOR_EVENT, (data) => {
		setWidget((data as { active?: boolean } | undefined)?.active === true);
	});
}
