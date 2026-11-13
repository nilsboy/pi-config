import { describe, expect, it } from "vitest";

import {
	SCROLL_CURSOR_EVENT,
	scrollCursorWidgetLine,
} from "../pi/extensions/lib/scroll-cursor.ts";

describe("scroll cursor", () => {
	it("exposes the event name the vi editor bridge emits", () => {
		expect(SCROLL_CURSOR_EVENT).toBe("vi-scroll:changed");
	});

	it("renders a marker-only widget line with a parking column", () => {
		expect(scrollCursorWidgetLine()).toEqual(["\x1b_pi:c\x07 "]);
	});
});
