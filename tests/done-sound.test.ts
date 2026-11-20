import { describe, expect, it } from "vitest";

import {
	resolveBellFlag,
	resolveDoneSoundCommand,
} from "../pi/extensions/lib/done-sound.ts";

const DEFAULT = "/mirror/extensions/sounds/ui-hover-glass-ping.mp3";

describe("resolveDoneSoundCommand", () => {
	it("defaults to pw-play and the caller-supplied sound", () => {
		expect(resolveDoneSoundCommand({}, DEFAULT)).toEqual({
			command: "pw-play",
			args: [DEFAULT],
		});
		expect(
			resolveDoneSoundCommand(
				{ PI_DONE_PLAYER: "" },
				"/usr/share/sounds/freedesktop/stereo/complete.oga",
			),
		).toEqual({
			command: "pw-play",
			args: ["/usr/share/sounds/freedesktop/stereo/complete.oga"],
		});
	});

	it("overrides the sound file via PI_DONE_SOUND", () => {
		expect(
			resolveDoneSoundCommand({ PI_DONE_SOUND: "/tmp/alert.wav" }, DEFAULT),
		).toEqual({ command: "pw-play", args: ["/tmp/alert.wav"] });
	});

	it("overrides the player via PI_DONE_PLAYER", () => {
		expect(
			resolveDoneSoundCommand(
				{
					PI_DONE_PLAYER: "aplay",
					PI_DONE_SOUND: "/tmp/alert.wav",
				},
				DEFAULT,
			),
		).toEqual({ command: "aplay", args: ["/tmp/alert.wav"] });
	});

	it("opts out on an empty PI_DONE_SOUND", () => {
		expect(
			resolveDoneSoundCommand({ PI_DONE_SOUND: "" }, DEFAULT),
		).toBeUndefined();
	});
});

describe("resolveBellFlag", () => {
	it("rings by default on a TTY", () => {
		expect(resolveBellFlag({}, true)).toBe(true);
	});

	it("never rings without a TTY, like print and RPC modes", () => {
		expect(resolveBellFlag({}, false)).toBe(false);
	});

	it("opts out on an empty PI_DONE_BELL", () => {
		expect(resolveBellFlag({ PI_DONE_BELL: "" }, true)).toBe(false);
	});

	it("keeps the TTY gate for a non-empty PI_DONE_BELL", () => {
		expect(resolveBellFlag({ PI_DONE_BELL: "on" }, true)).toBe(true);
		expect(resolveBellFlag({ PI_DONE_BELL: "on" }, false)).toBe(false);
	});
});
