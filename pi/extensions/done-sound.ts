import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { resolveDoneSoundCommand } from "./lib/done-sound.ts";

// Plays a short sound when pi returns to the prompt. agent_settled is
// the notification-only "pi will not continue" event (agent_end may
// still be followed by retries or queued messages), and it also fires
// after aborted runs — which is wanted here: the prompt coming back
// should be audible either way. Sound failures stay silent: a missing
// player or sound file must never surface as an error in the session.

const PLAY_ON_ABORT = true;
const EXEC_TIMEOUT_MS = 5000;

export default function doneSoundExtension(pi: ExtensionAPI): void {
	const sound = resolveDoneSoundCommand(
		process.env as { PI_DONE_PLAYER?: string; PI_DONE_SOUND?: string },
	);
	if (!sound) {
		return;
	}
	pi.on("agent_settled", async (event) => {
		if (event.aborted && !PLAY_ON_ABORT) {
			return;
		}
		try {
			await pi.exec(sound.command, sound.args, {
				timeout: EXEC_TIMEOUT_MS,
			});
		} catch {
			// silent by design
		}
	});
}
