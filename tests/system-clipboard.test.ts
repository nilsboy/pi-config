import { describe, expect, it, vi } from "vitest";

import {
	type ClipboardCommand,
	type ClipboardIo,
	buildReadCommands,
	createClipboardBridge,
	createSystemReader,
	diffRemoved,
	spawnRead,
} from "../pi/extensions/lib/system-clipboard.ts";

describe("diffRemoved", () => {
	it("captures a single deleted character", () => {
		expect(diffRemoved("hello", "hllo")).toBe("e");
	});

	it("captures a deleted line (left on the suffix side of the diff)", () => {
		expect(diffRemoved("aa\nbb\ncc", "aa\ncc")).toBe("bb\n");
	});

	it("captures a deleted line break at a line merge", () => {
		expect(diffRemoved("ab\ncd", "abcd")).toBe("\n");
	});

	it("sees no removal for pure insertions", () => {
		expect(diffRemoved("hi", "hi there")).toBe("");
	});

	it("sees no removal when nothing changed", () => {
		expect(diffRemoved("same", "same")).toBe("");
	});
});

describe("buildReadCommands", () => {
	it("lists Termux, Wayland and X11 tools in pi's order", () => {
		const commands = buildReadCommands("linux", {
			TERMUX_VERSION: "1",
			WAYLAND_DISPLAY: "wayland-0",
			DISPLAY: ":0",
		});
		const names = commands.map((command) => command.command);
		expect(names).toEqual([
			"termux-clipboard-get",
			"wl-paste",
			"xclip",
			"xsel",
		]);
	});

	it("keeps --no-newline for wl-paste", () => {
		const commands = buildReadCommands("linux", {
			WAYLAND_DISPLAY: "wayland-0",
		});
		expect(commands).toEqual([
			{ command: "wl-paste", args: ["--no-newline", "--type", "text"] },
		]);
	});

	it("falls back to the X11 tools without Wayland", () => {
		const commands = buildReadCommands("linux", { DISPLAY: ":0" });
		const names = commands.map((command) => command.command);
		expect(names).toEqual(["xclip", "xsel"]);
	});

	it("finds nothing on headless linux and other platforms", () => {
		expect(buildReadCommands("linux", {})).toEqual([]);
		expect(buildReadCommands("darwin", { DISPLAY: ":0" })).toEqual([]);
		expect(buildReadCommands("win32", {})).toEqual([]);
	});
});

describe("spawnRead", () => {
	it("returns stdout for a successful command", async () => {
		const out = await spawnRead(
			process.execPath,
			["-e", "process.stdout.write('hi')"],
			5000,
		);
		expect(out).toBe("hi");
	}, 10000);

	it("resolves null for a failing command", async () => {
		const out = await spawnRead(
			process.execPath,
			["-e", "process.exit(3)"],
			5000,
		);
		expect(out).toBeNull();
	}, 10000);
});

interface FakeResult {
	value: string | null;
	delay: number;
}

function fakeIo(results: FakeResult[]): ClipboardIo & { calls: string[] } {
	const calls: string[] = [];
	let index = 0;
	return {
		calls,
		read: async () => {
			calls.push("read");
			const result = results[Math.min(index++, results.length - 1)];
			if (result.delay > 0) {
				await new Promise((resolve) => setTimeout(resolve, result.delay));
			}
			return result.value;
		},
		write: (text: string) => {
			calls.push(`write:${text}`);
			return Promise.resolve();
		},
	};
}

describe("createClipboardBridge", () => {
	it("keeps rapid cuts in submission order", async () => {
		const io = fakeIo([
			{ value: null, delay: 5 },
			{ value: null, delay: 0 },
		]);
		const bridge = createClipboardBridge(io);
		bridge.write("first");
		bridge.write("second");
		bridge.write("third");
		await bridge.read();
		expect(io.calls).toEqual([
			"write:first",
			"write:second",
			"write:third",
			"read",
		]);
	});

	it("reads after the queued writes finish", async () => {
		const io = fakeIo([{ value: "clip", delay: 3 }]);
		const bridge = createClipboardBridge(io);
		bridge.write("queued");
		const value = await bridge.read();
		expect(io.calls).toEqual(["write:queued", "read"]);
		expect(value).toBe("clip");
	});

	it("resolves null when the source rejects", async () => {
		const bridge = createClipboardBridge({
			read: () => Promise.reject(new Error("no clipboard")),
			write: () => Promise.resolve(),
		});
		expect(await bridge.read()).toBeNull();
	});

	it("keeps working after a failed write", async () => {
		let writes = 0;
		const bridge = createClipboardBridge({
			read: async () => "text",
			write: () => {
				writes++;
				return Promise.reject(new Error("failed"));
			},
		});
		bridge.write("one");
		bridge.write("two");
		expect(await bridge.read()).toBe("text");
		expect(writes).toBe(2);
	});
});

describe("createSystemReader", () => {
	it("walks the candidate commands until one succeeds", async () => {
		const exec = vi
			.fn()
			.mockRejectedValueOnce(new Error("ENOENT"))
			.mockResolvedValueOnce("");
		const reader = createSystemReader({
			platform: "linux",
			env: { DISPLAY: ":0" },
			exec,
		});
		expect(await reader()).toBe("");
		expect(exec).toHaveBeenNthCalledWith(
			1,
			"xclip",
			["-selection", "clipboard", "-out"],
			2000,
		);
		expect(exec).toHaveBeenNthCalledWith(2, "xsel", [
			"--clipboard",
			"--output",
		], 2000);
	});

	it("falls back to the native clipboard when commands fail", async () => {
		const reader = createSystemReader({
			platform: "linux",
			env: {},
			exec: async () => null,
			nativeText: () => Promise.resolve("native text"),
		});
		expect(await reader()).toBe("native text");
	});

	it("resolves null when no source answers", async () => {
		const reader = createSystemReader({
			platform: "darwin",
			env: {},
			exec: async () => null,
		});
		expect(await reader()).toBeNull();
	});
});

describe("buildReadCommands command table", () => {
	it("uses pi's exact xclip/xsel argument shapes", () => {
		const commands: ClipboardCommand[] = buildReadCommands("linux", {
			DISPLAY: ":0",
		});
		expect(commands).toEqual([
			{ command: "xclip", args: ["-selection", "clipboard", "-out"] },
			{ command: "xsel", args: ["--clipboard", "--output"] },
		]);
	});
});
