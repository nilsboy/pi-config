import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { resolveBellFlag, resolveDoneSoundCommand } from "./lib/done-sound.ts";

// Plays a short sound when pi returns to the prompt, and rings the
// terminal bell alongside it. agent_settled is the notification-only
// "pi will not continue" event (agent_end may still be followed by
// retries or queued messages), and it also fires after aborted runs —
// which is wanted here: the prompt coming back should be audible
// either way. Failures stay silent: a missing player, sound file or
// TTY must never surface as an error in the session.

// The default sound ships with the config and resolves relative to
// this file (extensions/sounds/ui-hover-glass-ping.mp3 in the live
// config), so it follows the mirror wherever it is deployed. The
// freedesktop system sound stays as fallback when import.meta.url is
// not file-based for any reason.

// The bell covers the remote case: the VM's pipe wire sound only
// reaches the host while the graphical spice console is attached, so
// when pi is used over SSH (plain or inside tmux), the bell character
// written to pi's TTY stdout is forwarded by the terminal/tmux to the
// machine the user sits at and rings there. It only rings when stdout
// is a TTY (interactive sessions); RPC/print protocol streams are
// never touched. PI_DONE_BELL="" opts out of the bell, PI_DONE_SOUND=""
// opts out of the whole audible feature.

const BUNDLED_SOUND = "ui-hover-glass-ping.mp3";
const FALLBACK_SOUND = "/usr/share/sounds/freedesktop/stereo/complete.oga";
const BELL_CHARACTER = "\u0007";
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
		if (resolveBellFlag(process.env, process.stdout.isTTY === true)) {
			try {
				process.stdout.write(BELL_CHARACTER);
			} catch {
				// silent by design
			}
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
