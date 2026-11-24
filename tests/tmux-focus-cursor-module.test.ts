import { describe, expect, it } from "vitest";

import tmuxFocusCursor from "../pi/extensions/tmux-focus-cursor.ts";

// Module smoke test: pi loads extension root files through jiti with
// the same relative and pi-package imports, so this guards that the
// module evaluates and keeps its default-extension surface intact.
describe("tmux-focus-cursor module", () => {
	it("loads the extension root module", () => {
		expect(typeof tmuxFocusCursor).toBe("function");
	});
});
