import { describe, expect, it } from "vitest";

import { resolveDoneSoundCommand } from "../pi/extensions/lib/done-sound.ts";

describe("resolveDoneSoundCommand", () => {
	it("defaults to pw-play and the freedesktop complete sound", () => {
		expect(resolveDoneSoundCommand({})).toEqual({
			command: "pw-play",
			args: ["/usr/share/sounds/freedesktop/stereo/complete.oga"],
		});
	});

	it("overrides the sound file via PI_DONE_SOUND", () => {
		expect(resolveDoneSoundCommand({ PI_DONE_SOUND: "/tmp/alert.wav" }))
			.toEqual({ command: "pw-play", args: ["/tmp/alert.wav"] });
	});

	it("overrides the player via PI_DONE_PLAYER", () => {
		expect(
			resolveDoneSoundCommand({
				PI_DONE_PLAYER: "aplay",
				PI_DONE_SOUND: "/tmp/alert.wav",
			}),
		).toEqual({ command: "aplay", args: ["/tmp/alert.wav"] });
	});

	it("treats an empty PI_DONE_PLAYER as the default", () => {
		expect(resolveDoneSoundCommand({ PI_DONE_PLAYER: "" })).toEqual({
			command: "pw-play",
			args: ["/usr/share/sounds/freedesktop/stereo/complete.oga"],
		});
	});

	it("opts out on an empty PI_DONE_SOUND", () => {
		expect(resolveDoneSoundCommand({ PI_DONE_SOUND: "" })).toBeUndefined();
	});
});
