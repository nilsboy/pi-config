# pi config

Customizations to the
[pi coding agent](https://github.com/earendil-works/pi-coding-agent)
configuration, applied to the live config directory at `~/.pi/agent`.

## What changed

### Local Ollama provider — `models.json`

Added a custom `ollama` provider (OpenAI-completions API) pointing at
`http://127.0.0.1:11434/v1`, with four models:

| Model | Context | Input | Reasoning |
|---|---|---|---|
| `glm-5.3-flash:cloud` | 1M | text, image | yes |
| `gpt-oss:120b-cloud` | 128K | text | yes |
| `kimi-k3.1-pro:cloud` | 1M | text, image | yes |
| `deepseek-v4.1-flash:cloud` | 1M | text, image | yes |

### Settings — `settings.json`

- Default model: `glm-5.3-flash:cloud` (default provider: `ollama`)
- `hideThinkingBlock: true` — hides the thinking block in the transcript
- Package installed: `@ollama/pi-web-search` (web search / web fetch tools
  backed by the local Ollama instance), managed in `npm/package.json`

### Keybindings — `keybindings.json`

- `app.thinking.cycle` emptied so **shift+tab** is free for plan mode
- `pageUp` / `pageDown` bound to alt-screen page up / page down. `ctrl+b` /
  `ctrl+f` are deliberately **not** bound here so they reach the editor and
  initiate vi-editor's scroll mode (alt-screen actions would otherwise take
  precedence over editor input)

### Extension: quiet tools — `extensions/quiet-tools.ts`

Hides tool executions by default so the transcript shows only user messages
and assistant answers:

- Collapsed tool rows render nothing at all (based on
  `examples/extensions/minimal-mode.ts`) — including failed ones: errors
  surface only with `Ctrl+O` (expanded view) and in the session log, never
  inline
- `Ctrl+O` expands/collapses all tool rows for the session; state is
  per-session and reset to collapsed on every session start and `/reload`
- Built-in tools (read, bash, edit, write, find, grep, ls) get tailored
  expanded rendering; MCP and extension tools get a generic one
- **Running-command timer** — while a tool runs, its expanded call line
  carries a live `· 45s` suffix (muted) that re-renders every second;
  `1h02m03s` formats longer runs. Only the currently running row shows
  it, only behind `Ctrl+O`, and the state is discarded as soon as the
  result arrives — finished rows go back to plain. Implementation:
  per-second tick invalidates just that row (re-painting piggybacks on
  pi's working-spinner frames), so no footer, title or global status
  changes; nested tool calls (codemode scripts issuing their own
  tools) are not tracked; the pure tracker lives in
  `extensions/lib/run-timer.ts` (unit-tested)

Quiet extends beyond tool rows:

- **Thinking fully invisible** — the extension sets the hidden-thinking
  label to `""` on session start (requires `hideThinkingBlock: true` in
  settings). pi only falls back to its default "Thinking..." label for an
  unset label, so the empty string makes hidden thinking runs render nothing
  at all — no one-liner, no spacing (`message_end`-independent, TUI-only).
- **No assistant chatter between tool calls** — a system prompt guideline
  (via `before_agent_start` `systemPromptOptions.promptGuidelines`) asks the
  model to stay silent while calling tools and only explain in the final
  answer; as a backstop, a `message_end` handler strips `text` blocks from
  any finalized assistant message that contains tool calls (thinking and
  toolCall blocks are kept). The final message — no tool calls — is
  untouched.

### Extension: plan mode — `extensions/plan-mode.ts`

Read-only exploration mode, toggled with `/plan` (also `/plan on|off|status`),
**shift+tab**, or **`<space>ap`** (leader key, via the
`plan-mode:toggle-request` bus event); `pi --plan` starts read-only:

- `edit`, `write`, `powershell` and `codemode` are disabled
- bash is gated by a read-only allowlist: every pipeline/`&&`/`;` segment
  must match a free-form read-only prefix (cat, grep, ls, rg, fd, …) or a
  constrained tool form (`git status/log/diff/…`, `npm list/view/audit`,
  `docker ps/logs`, `sed -n`, plain GET `curl`)
- command substitution (`$(...)`, backticks), redirects that write, package
  manager installs, git state changes etc. are blocked
- a bold `plan> ` prompt is rendered in front of the input cursor via a custom
  editor (in the theme's warning color — yellow, like pi's plan-mode
  warnings) and the terminal title flags the mode
  (`π - PLAN MODE (read-only)`); there are deliberately no status-line,
  widget or notification rows, and the
  title is restored to pi's own `π - [session -] cwd` format on exit
- injects a `[PLAN MODE ACTIVE]` instruction asking the agent to explore and
  end with a numbered plan instead of making changes
- state (including `toolsBeforePlanMode`) persists across `/new`, `/resume`
  and `/reload`, and the injected instruction is stripped from context once
  plan mode is off
- the `plan> ` prompt keeps vi normal/insert editing: `PlanEditor` extends
  the shared `ViEditor` from vi-editor.ts

### Extension: vi editor — `extensions/vi-editor.ts`

vi-style modal editing for the prompt, adapted from pi's bundled
`examples/extensions/modal-editor.ts`:

- starts in **INSERT** mode, so ordinary typing works immediately
- `Escape` → NORMAL (in NORMAL, `Escape` passes through and aborts the run;
  leaving insert also parks the cursor on the last character, as in vim)
- `i` insert, `a` append (moves right first), `A` append at end of line;
  `k`/`j` previous/next prompt from history (zsh vi-style); `h`/`l` left /
  right; `0` line start (`ctrl+a`); `$` line end with the cursor resting on
  the last character, as in vim; `x` deletes the char under the cursor — a
  phantom end column (recall's "end" placement, `ctrl+e`) counts as on the
  last char, and the cursor rests on the last remaining char afterwards
  (1.12.2: this, plus the fixed cursor math below, is what had made
  history recall + move + edit look broken around the `>` prompt)
- **word motions and text objects**: `w`/`W` start of next word/WORD,
  `b`/`B` start of previous word/WORD, `e`/`E` end of word/WORD; `dw`/`dW`
  delete to the next boundary, `db`/`dB` to the previous; `diw`/`diW`
  delete the word (or whitespace) object; `daw`/`dab`/`daW`/`daB` delete
  the word object plus its surrounding whitespace (word + trailing
  whitespace, preceding whitespace at line end; with the cursor on
  whitespace: the run plus the following word, joining across the line
  break — no-op when no word follows on the last line); `X` deletes the
  character before the cursor; a `d` without a valid motion cancels; all
  deletions push an undo snapshot, so `ctrl+-` restores them (word =
  `[A-Za-z0-9_]`, WORD = blank-delimited run, boundary math follows vim
  including across line breaks; `dw` on a line's last char deletes just
  that char instead of joining lines)
- **open line**: `o` opens an empty line below, `O` above, and enters
  insert mode (undoable via `ctrl+-`)
- **dd / D / d$ / yy / dw…**: every vi cut and copy feeds the system
  clipboard — pi's `copyToClipboard` (native tools under Wayland, X11,
  macOS, Windows; OSC 52 in remote and headless sessions) — plus `x` and
  `X`, and pi's own delete keys (backspace, delete, `ctrl+k`, `ctrl+u`,
  `ctrl+w`, `alt+d`), which are wrapped to record the removed text.
  The clipboard is the single register: each cut replaces its content,
  pastes never enter kills and `alt+y` yank-pop stays inert. `dd`
  removes the whole current line — cursor lands at column 0 on the line
  that takes its place, the only remaining line becomes empty; `D` (or
  `d$`, same deletion) deletes to end of line, cursor ends on the last
  remaining character; `yy` copies the current line. Undo (`ctrl+-`)
  works stepwise.
- **p**: puts (pastes) the system clipboard after the cursor character,
  as in vim: content equal to the linewise shadow (the `dd`/`yy` cut)
  goes on its own lines below the cursor line, anything else — other
  charwise cuts and external copies, multiline included — right after
  the cursor; the cursor rests on the last pasted character (first
  non-blank of the pasted block for linewise). When the clipboard
  cannot be read back (no reader tools / no OSC 52 receive), an
  in-editor shadow of the last cut keeps `p` working. Undoable with
  `ctrl+-`; reads are async, so repeated `p` queues one paste per read.
- **ctrl+y**: pi's yank binding now pastes the clipboard at the cursor
  (both modes) — vim's paste-at-point counterpart to `p`
- control sequences (`ctrl+c`, `shift+tab`, autocomplete keys, ...) reach
  pi in both modes
- a `NORMAL` / `INSERT` / `SCROLL` label is rendered on the editor's bottom
  border
- **bold red `> ` prompt**: the editor prefixes the input with a red `> `
  (theme error token, wrapped in the theme's bold), the same overlay
  trick as plan-mode's bold warning-colored `plan> ` prompt; wrapping,
  cursor math and first-line
  mouse clicks account for the two prompt columns. The drawn cursor is
  offset by the styled prefix's raw string length only — 1.12.1 and
  earlier added the two prompt columns again, which shifted every drawn
  cursor 2 columns right of the real cursor position (invisible while
  insert-typing at line end, wrong everywhere in normal mode; unit-
  tested in `tests/vi-editor.test.ts`)
- **Scroll mode** for the transcript: `ctrl+b` or `ctrl+f` enters, kept in
  the editor so it works anywhere (also during streaming, and from the
  `plan>` editor). While in scroll mode: `j`/`k` or arrows scroll one line,
  `d`/`u` (`ctrl+d`/`ctrl+u`) half a page, `ctrl+f`/`space` page down,
  `ctrl+b` page up, `g`/`G` top/bottom. `Escape` exits: focus returns to the
  prompt and the viewport re-follows the live end. `i` exits straight into
  the prompt's insert mode (same re-follow of the live end). `ctrl+c` also
  exits — and additionally interrupts the agent while one is running; when
  idle it stays out of pi's ctrl+c-exit flow (no "press ctrl+c again" trap).
  This required freeing `ctrl+b`/`ctrl+f` from the alt-screen keybindings
  (see above)
- **no "↓ Jump to latest message" badge**: the fullscreen renderer composites
  that hint over the viewport while the scroll view is away from the live
  end; the editor blanks it (constructor and every render, so a runtime
  tui-mode switch stays covered; the regular-mode screen has no badge)
- exports the shared `ViEditor` class, the `PLAN_MODE_EVENT`
  (`"plan-mode:changed"`) constant, which plan-mode.ts reuses, and
  the `VI_MODE_EVENT` (`"vi-mode:changed"`) constant: every mode
  change plus editor construction emits `{ mode }` (insert, normal,
  scroll) — leader-keys.ts uses it to engage only in normal mode
- installs the editor on every session start unless plan mode is active
  (reads plan-mode's persisted `plan-mode-state` session entries), and
  re-installs itself via `plan-mode:changed` when plan mode turns off

Both extensions replace the editor component, so they coordinate:

- plan-mode emits `plan-mode:changed` on enable/disable; vi-editor owns the
  editor whenever plan mode is off and stands down while it is on. This also
  fixes the capture-order edge where a session starts with plan mode
  persisted on
- `Editor.layoutText` is typed private in pi-tui's `.d.ts`, so the `plan> `
  overlay is installed as an instance override in `PlanEditor`'s constructor
  (a subclass method would trip TS2855/TS2415; runtime dispatch via `this`
  is unaffected)

### Extension: skill notice — `extensions/skill-notice.ts`

Lists the discovered skills and their paths at session start. Shows a red
notice immediately when a project skill starts loading and another when the
skill tool returns, including its name and path:
`Loading Skill: {skill name} from {skill path}.` and
`Using Skill  : {skill name} from {skill path}.` The extension is registered
in `settings.json`.

### Extension: done sound — extensions/done-sound.ts

Plays a short sound when the prompt comes back:

- hooked on `agent_settled` (notification-only: no retries or queued
  messages will follow), and it also plays after aborted runs
- default player `pw-play`; default sound is the bundled
  `extensions/sounds/ui-hover-glass-ping.mp3` ("UI Hover Glass Ping"
  by Qvantor, CC0, 0.4 s), resolved next to the extension file and
  falling back to the freedesktop `complete.oga` if import.meta.url is
  unavailable; `PI_DONE_PLAYER` / `PI_DONE_SOUND` override,
  `PI_DONE_SOUND=""` opts out
- the resolver is pure (`extensions/lib/done-sound.ts`, unit-tested);
  a missing player or sound file stays silent

### Extension: tmux focus cursor — `extensions/tmux-focus-cursor.ts`

Hides pi's drawn prompt cursor in the tmux pane that lost focus (the
tmux counterpart of vim's `FocusLost`/`FocusGained` cursor handling):

- pi's fullscreen TUI enables DECSET 1004 focus reporting, so with
  tmux's `focus-events on` (set in `~/.tmux.conf`) any focus change —
  vim-tmux-navigator pane switches, tmux window switches, whole
  window, outer terminal window — delivers `ESC [ O` (lost) /
  `ESC [ I` (gained) to pi's pty
- pi consumes those sequences in its input layer before extension
  terminal-input listeners run, so the extension observes
  `process.stdin` instead: a prepended data listener runs before pi's
  own stdin handler and can only watch, never consume or alter input
- on focus lost it calls `tui.setShowHardwareCursor(true)`: pi then
  drops its reverse-video fake cursor and only positions the real
  terminal cursor, which tmux never paints in an unfocused pane —
  the cursor block disappears from the pane you left; focus in
  restores the session baseline, so the drawn cursor returns
- the stable TUI reference comes from a `setWidget` factory (renders
  nothing), which keeps working across regular/fullscreen switches
- the pure scanner (chunk splitter with carry-over, bracketed-paste
  suppression, split paste markers) lives in
  `extensions/lib/tmux-focus-cursor.ts` and is unit-tested
- limits: regular (inline) mode never requests focus reporting, so it
  is inert there; a `showHardwareCursor: true` baseline hides nothing
  (the real cursor is already invisible in unfocused panes); while a
  fullscreen overlay owns focus, pi still paints the editor's fake
  cursor, so a stray block can remain; events while pi is Ctrl+Z
  suspended land on resume; fullscreen mode plus a focus-reporting
  terminal (tmux with `focus-events on`) is required

### Extension: leader keys — `extensions/leader-keys.ts`

Vim-style `<space>` leader sequences while the prompt editor is
empty; type the sequence, pi runs it:

- `<space>at` toggles thinking between `off` and the previous
  (non-off) level, `<space>ao/al/am/ah/ax/aM` set a level directly,
  `<space>an` is `minimal`; `<space>ap` toggles plan mode through
  the plan-mode extension's `plan-mode:toggle-request` bus event
- sequences must complete within `PI_LEADER_TIMEOUT_MS` (default
  300, clamped 50-2000) or vim-style, the held keys are pasted into
  the editor in order
- vim timeoutlen-style behavior in normal mode: keys that break a
  sequence before it fires are replayed into the input before the
  mismatching key; control/escape input discards the held keys and
  flows through unchanged (vim timeoutlen semantics)
- engages only in vi normal mode: the vi editor (and the plan-mode
  editor) emit `vi-mode:changed` { mode } on every mode change and
  editor construction; in insert and scroll mode space is an
  ordinary key and is never held or delayed
- raw input hook runs before pi's key dispatch, so it never eats
  shortcuts; sequence table and state machine live in the pure,
  unit-tested `extensions/lib/leader-keys.ts`

### Misc

- `bin/fd` — static `fd` binary shipped with the config so the `find` tool
  works on machines without `fd` installed
- `models-store.json` — pi-managed store (currently empty), not hand-edited
- `scripts/sync.sh` — merges the tracked files into a target pi config
  directory (dry-run by default, `--apply` to copy)
- root `package.json` + `tests/` — the vitest suite (`npm test`);
  repository tooling only, never part of the live config

## Repository layout

The tracked config mirrors live one level below the root, in `./pi/`,
keeping the live config's internal layout; `scripts/sync.sh` and the
markdown docs stay at the root:

```
./
├── pi/
│   ├── settings.json
│   ├── models.json
│   ├── keybindings.json
│   ├── extensions/
│   │   ├── quiet-tools.ts
│   │   ├── plan-mode.ts
│   │   ├── vi-editor.ts
│   │   ├── done-sound.ts
│   │   ├── leader-keys.ts
│   │   ├── tmux-focus-cursor.ts
│   │   ├── lib/
│   │   │   ├── plan-mode-security.ts
│   │   │   ├── plan-mode-context.ts
│   │   │   ├── leader-keys.ts
│   │   │   ├── system-clipboard.ts
│   │   │   ├── tmux-focus-cursor.ts
│   │   │   ├── run-timer.ts
│   │   │   └── done-sound.ts
│   │   └── sounds/
│   │       └── ui-hover-glass-ping.mp3
│   ├── npm/
│   │   ├── package.json
│   │   └── package-lock.json
│   └── bin/fd
├── tests/
│   ├── plan-mode-security.test.ts
│   ├── plan-mode-context.test.ts
│   ├── leader-keys.test.ts
│   ├── leader-module.test.ts
│   ├── done-sound.test.ts
│   ├── system-clipboard.test.ts
│   ├── vi-editor.test.ts
│   └── sync-script.test.ts
├── vitest.config.ts
└── scripts/sync.sh
```

## Live config layout

```
~/.pi/agent/
├── settings.json
├── models.json
├── keybindings.json
├── models-store.json      # pi-managed, leave alone
├── auth.json              # credentials, never commit
├── extensions/
│   ├── quiet-tools.ts
│   ├── plan-mode.ts
│   ├── vi-editor.ts
│   ├── done-sound.ts
│   ├── leader-keys.ts
│   ├── tmux-focus-cursor.ts
│   ├── lib/               # shared pure logic (tested, not extensions)
│   │   ├── plan-mode-security.ts
│   │   ├── plan-mode-context.ts
│   │   ├── leader-keys.ts
│   │   ├── system-clipboard.ts
│   │   ├── tmux-focus-cursor.ts
│   │   ├── run-timer.ts
│   │   └── done-sound.ts
│   └── sounds/
│       └── ui-hover-glass-ping.mp3
├── npm/                   # managed packages (@ollama/pi-web-search)
└── bin/fd
```

## Testing

`npm test` runs vitest at the repository root (config:
`vitest.config.ts`). The pure logic of the extensions lives in
`pi/extensions/lib/` — a subdirectory without an index file, which pi's
extension loader ignores — so it can be imported and tested without
pulling in the pi runtime:

- `tests/plan-mode-security.test.ts` — the plan-mode command gate
  (`isSafeCommand`): read-only prefixes, constrained tool forms,
  destructive fingerprints, substitution rules and per-segment
  pipeline checks
- `tests/plan-mode-context.test.ts` — the plan-mode context strip
  (`isPlanContextMessage`)
- `tests/leader-keys.test.ts` — the `<space>` leader state machine
  (`resolveLeaderChunk`): holds, longest-sequence precedence, fires
  with leftover rest bytes, ordered replay on plain mismatch,
  discard on control/escape, case-sensitive table, timeout clamping
- `tests/leader-module.test.ts` — module smoke test: both extension
  root files (`leader-keys.ts`, `plan-mode.ts`) evaluate through the
  vitest resolution and keep the `plan-mode:toggle-request` surface
- `tests/sync-script.test.ts` — `scripts/sync.sh`: dry-run default,
  apply into a temp tree, refused targets and the missing-source abort
- `tests/run-timer.test.ts` — the running-command timer:
  `formatElapsed` boundaries (sub-second, seconds, `4m03s`, `1h02m03s`
  padding, skewed clocks) and the tracker lifecycle (live suffix only
  for the running expanded row, tick invalidates only the captured
  row, collapse drops the capture, result discards state and repaints
  plain, newer calls replace running ones, full reset)
- `tests/vi-editor.test.ts` — the real `ViEditor` at the TUI layer:
  the `> ` overlay's drawn cursor tracks the logical cursor (history
  recall, normal-mode motions, wrapped first lines), `$` rests on the
  last character, `x` works from the phantom end column and rests on
  the last remaining char, insert typing keeps the end-cursor look,
  the border keeps its mode label and the fullscreen "↓ Jump to latest
  message" badge stays blanked across renders, every cut (vi ops and
  pi's delete keys through the method watcher) feeds the system
  clipboard, `p`/`ctrl+y` paste it (linewise below for `dd`/`yy` shadow
  equality, charwise otherwise including external multi-line, reads
  queue). Imports the installed pi packages via `vitest.config.ts`
  aliases; resolution: `PI_PACKAGE_ROOT`, a local install, pi's
  managed install (`~/.pi/agent/install/releases/<current-version>`,
  as set up by `pi update`), then the executable's global lib tree
  — set `PI_PACKAGE_ROOT` if the package cannot be found
- `tests/system-clipboard.test.ts` — the pure clipboard register logic:
  `diffRemoved` (the watcher's before/after capture), the read-command
  tables per platform/env, `spawnRead` (success, failing exit), the
  bridge (write ordering, reads after queued writes, failed
  write/read recovery) and the system reader (candidate walk,
  native fallback, null when nothing answers)
- `tests/tmux-focus-cursor.test.ts` — the stdin focus-sequence
  scanner (`scanFocusTransitions`): both transitions in one chunk,
  split chunks (ESC, ESC [, paste-marker prefixes) carried over,
  bracketed-paste suppression, paste start/end markers split across
  chunks, ordinary keys and cursor keys never trigger
- `tests/tmux-focus-cursor-module.test.ts` — extension root module
  smoke test (evaluates through the vitest aliases like the other
  extensions)
- everything in `lib/` is pure; the remaining TUI layer (renderers,
  key input of the other extensions) stays untested and relies on the
  runtime plus a manual `/reload` check after every deploy

## Applying to a machine

Run `./scripts/sync.sh` to merge the tracked files into a pi config
directory (default `~/.pi/agent`):

- dry-run by default; `--apply` / `-y` copies the files for real
- `--target <dir>` / `-t <dir>` chooses a different destination
- `auth.json`, `sessions/`, `models-store.json` and `node_modules/` are
  never copied

Manual alternative: copy (or symlink) the tracked files by hand — again not
`auth.json` or `sessions/`, which are machine-local. Extensions are plain
TypeScript, no build step needed.
