// Cursor parking for vi scroll mode: while scrolling, the editor
// stops emitting its cursor marker and this widget line (rendered
// above the editor) carries the hardware cursor marker, so the
// blinking terminal cursor lives at the bottom edge of the transcript
// instead of inside the prompt. Shared between the vi editor bridge
// and the scroll-cursor extension so the event name and widget line
// stay in sync. The marker literal is the same APC sequence pi-tui
// exports as CURSOR_MARKER (pinned locally so this module imports
// nothing from the pi runtime).

export const SCROLL_CURSOR_EVENT = "vi-scroll:changed";

const CURSOR_MARKER = "\x1b_pi:c\x07";

export function scrollCursorWidgetLine(): string[] {
	return [`${CURSOR_MARKER} `];
}
