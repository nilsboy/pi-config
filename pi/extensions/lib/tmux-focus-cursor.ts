// Pure scanner for terminal focus sequences on stdin. pi's fullscreen
// TUI enables DECSET 1004 focus reporting, so tmux (with focus-events
// on) delivers ESC [ O when the pane loses focus and ESC [ I when it
// regains it - including whole-window and outer-terminal focus, which
// tmux forwards to the panes that requested focus reporting. The
// sequences can arrive split across stdin chunks, and unrelated data
// can carry the same bytes inside bracketed paste, so the scanner
// tracks carry-over tails and paste spans between chunks.

export type FocusTransition = "lost" | "gained";

export interface FocusScanState {
	tail: string;
	inPaste: boolean;
}

export interface FocusScanResult extends FocusScanState {
	events: FocusTransition[];
}

export const PASTE_START = "\x1b[200~";
export const PASTE_END = "\x1b[201~";
export const FOCUS_LOST = "\x1b[O";
export const FOCUS_GAINED = "\x1b[I";

export const EMPTY_FOCUS_SCAN_STATE: FocusScanState = {
	tail: "",
	inPaste: false,
};

// Longest suffix of text that is a proper prefix of marker ("" when the
// text does not end on a marker prefix). Carrying this as the tail lets
// the next chunk complete a sequence that was split across chunks. The
// focus sequences' ESC and ESC [ prefixes are also prefixes of the
// bracketed-paste markers, so a single marker-based carry covers both.
function longestMarkerPrefixSuffix(text: string, marker: string): string {
	const maxLength = Math.min(text.length, marker.length - 1);
	for (let length = maxLength; length > 0; length--) {
		if (text.endsWith(marker.slice(0, length))) {
			return text.slice(text.length - length);
		}
	}
	return "";
}

interface FocusHit {
	index: number;
	sequence: string;
	transition: FocusTransition;
}

function nextFocusHit(text: string): FocusHit | undefined {
	const candidates: [string, FocusTransition][] = [
		[FOCUS_GAINED, "gained"],
		[FOCUS_LOST, "lost"],
	];
	let best: FocusHit | undefined;
	for (const [sequence, transition] of candidates) {
		const index = text.indexOf(sequence);
		if (index !== -1 && (!best || index < best.index)) {
			best = { index, sequence, transition };
		}
	}
	return best;
}

export function scanFocusTransitions(
	chunk: string,
	state: FocusScanState = EMPTY_FOCUS_SCAN_STATE,
): FocusScanResult {
	let haystack = state.tail + chunk;
	const events: FocusTransition[] = [];
	let inPaste = state.inPaste;
	for (;;) {
		if (inPaste) {
			const end = haystack.indexOf(PASTE_END);
			if (end === -1) {
				return {
					events,
					tail: longestMarkerPrefixSuffix(haystack, PASTE_END),
					inPaste: true,
				};
			}
			haystack = haystack.slice(end + PASTE_END.length);
			inPaste = false;
			continue;
		}
		const pasteStart = haystack.indexOf(PASTE_START);
		const focus = nextFocusHit(haystack);
		if (!focus && pasteStart === -1) {
			break;
		}
		if (focus && (pasteStart === -1 || focus.index < pasteStart)) {
			events.push(focus.transition);
			haystack = haystack.slice(focus.index + focus.sequence.length);
			continue;
		}
		haystack = haystack.slice(pasteStart + PASTE_START.length);
		inPaste = true;
	}
	return {
		events,
		tail: longestMarkerPrefixSuffix(haystack, PASTE_START),
		inPaste: false,
	};
}
