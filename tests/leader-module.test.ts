import { describe, expect, it } from "vitest";

import { PLAN_MODE_TOGGLE_EVENT } from "../pi/extensions/plan-mode.ts";
import leaderKeys from "../pi/extensions/leader-keys.ts";

// Module-level smoke test: pi loads the extension root files through
// jiti (relative imports and the pi package imports included), so this
// only guards that both modules evaluate and keep their shared surface
// intact under the same resolution the vitest aliases provide.
describe("leader-keys and plan-mode modules", () => {
	it("loads both extension root modules", () => {
		expect(typeof leaderKeys).toBe("function");
		expect(PLAN_MODE_TOGGLE_EVENT).toBe("plan-mode:toggle-request");
	});
});
