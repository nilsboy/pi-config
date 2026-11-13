import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { resolveDoneSoundCommand } from "./lib/done-sound.ts";

// Plays a short sound when pi returns to the prompt. agent_settled is
// the notification-only "pi will not continue" event (agent_end may
// still be followed by retries or queued messages), and it also fires
// after aborted runs — which is wanted here: the prompt coming back
// should be audible either way. Sound failures stay silent: a missing
// player or sound file must never surface as an error in the session.

// The default sound ships with the config and resolves relative to
// this file (extensions/sounds/ui-hover-glass-ping.mp3 in the live
// config), so it follows the mirror wherever it is deployed. The
// freedesktop system sound stays as fallback when import.meta.url is
// not file-based for any reason.

const BUNDLED_SOUND = "ui-hover-glass-ping.mp3";
const FALLBACK_SOUND = "/usr/share/sounds/freedesktop/stereo/complete.oga";
const PLAY_ON_ABORT = true;
const EXEC_TIMEOUT_MS = 5000;

function defaultSoundFile(): string {
	const here = import.meta.url;
	if (typeof here === "string" && here.startsWith("file:")) {
		const dir = here.replace(/[^/]*$/, "").replace(/^file:\/\//, "");
		return `${dir}sounds/${BUNDLED_SOUND}`;
	}
	return FALLBACK_SOUND;
}

export default function doneSoundExtension(pi: ExtensionAPI): void {
	const sound = resolveDoneSoundCommand(
		process.env as { PI_DONE_PLAYER?: string; PI_DONE_SOUND?: string },
		defaultSoundFile(),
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
