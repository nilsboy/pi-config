# Notes

- The repository mirrors the live config at `~/.pi/agent`; the tracked
  files live in `./pi/`, keeping the live layout's internal structure;
  `scripts/sync.sh` merges them back into a target config directory.
- Never copied or committed: `auth.json` (credentials), `sessions/`
  (machine-local), `models-store.json` (pi-managed store), `node_modules/`,
  `npm/.gitignore`.
- `bin/fd` is a static binary so the `find` tool works on machines without
  a system `fd` installation.
- `npm/package-lock.json` is tracked for a reproducible package setup.
- Versioning per AGENTS.md: SemVer, updated on every build. The current
  version is recorded in PROJECT.md; there is no build system, so a build
  counts as a committed, working state.
- `agent-exe-log.md` and `tmp/` are gitignored per AGENTS.md.
- Testing (per AGENTS.md "add or update tests"): pure extension logic
  lives in `pi/extensions/lib/` (subdirectory without an index file,
  which pi's loader ignores) and is covered by vitest at the repo root
  (`npm test`). The vi editor is additionally tested at the TUI layer:
  `tests/vi-editor.test.ts` drives the real `ViEditor` (importing the
  installed pi packages via the aliases in `vitest.config.ts`,
  resolution: `PI_PACKAGE_ROOT`, then a local install, then pi's
  managed install (`~/.pi/agent/install/releases/<current-version>`,
  since the 1.7.0 update moved pi out of the global node_modules
  tree), then the executable's global lib tree). Per AGENTS
  "update on every change",
  every future change must add or update tests; the rest of the TUI
  layer stays untested, and the live check after each deploy remains a
  manual `/reload`.
- Done-sound extension (`pi/extensions/done-sound.ts`): plays a short
  sound on `agent_settled` (also after aborted runs — the prompt
  returning should be audible either way). Config via environment:
  `PI_DONE_PLAYER` (default pw-play), `PI_DONE_SOUND` (default: the
  bundled `extensions/sounds/ui-hover-glass-ping.mp3`, resolved next
  to the extension file), `PI_DONE_SOUND=""` opts out. Resolver is
  pure in lib and unit-tested; exec failures stay silent. Default
  sound provenance: "UI Hover Glass Ping" by Qvantor, freesound.org
  sound 878247, license CC0 1.0 (public domain). The mirrored file is
  freesound's public 128 kbps preview (the original WAV needs a
  freesound login; swap it in place for lossless if wanted):
  https://cdn.freesound.org/previews/878/878247_19512113-lq.mp3
- 1.12.2 fixes the vi editor prompt overlay's cursor math (visible
  when history is recalled and normal-mode motions/edits move the
  cursor): `layoutText` added the styled prompt prefix's length AND
  the two prompt columns to the cursor index, drawing every cursor 2
  columns right of the real position. `$` now rests the cursor on the
  last character (vim) instead of forwarding pi's ctrl+e phantom
  column, and `x` treats a phantom end column as on the last char and
  rests on the last remaining char after deleting (both consistent
  with `runViDelete`'s existing phantom rule).
- 1.13.0 removes the fullscreen "↓ Jump to latest message" badge shown
  when scrolling backwards: pi's TuiAltScreen composites it whenever
  the scroll view is not following the live end, no setting hides it,
  and no extension hook exposes it — but the editor receives pi's tui
  reference proxy, so `ViEditor.suppressScrollToEndHint()` blacks the
  optional label callback (constructor + every render, surviving pi's
  runtime renderer replacement on tui-mode switches; the regular-mode
  screen has no such property and is untouched). PlanEditor inherits.
- 1.14.0 bolds both editor prompts: `ViEditor.buildPromptPrefix()`
  wraps the theme-colored prompt (`promptToken` over `promptText`) in
  `fullTheme.bold` (present on `ctx.ui.theme`; pi composes
  `bold(fg(...))` the same way), gated by the new `promptBold` flag;
  PlanEditor's `plan> ` inherits it in the warning color. The cursor
  offset math is unaffected (raw length of the composed prefix).
- 1.15.0 adds `p` to vi normal mode: put (paste) pi's kill ring like
  vim's unnamed register. A `linewiseRegister` flag on ViEditor tracks
  whether the ring's newest entry came from `dd`/`yy` (always set
  true there; `d$`/`D` and the never-pushing dw/db/diw/daw family set
  it false), because a single-line linewise entry carries no newline
  and the move-line idiom (`dd`, move, `p`) must paste the line below
  the cursor. Linewise content (flag, or the entry carries newlines)
  goes on its own lines below the cursor line, cursor on the first
  non-blank char (last char when all-blank, like `^`); charwise content
  is inserted right after the cursor character (a phantom end column
  behaves as on the last char, empty lines take the paste at column
  0), cursor resting on the last pasted char. An undo snapshot is
  pushed (`ctrl+-` undoes the paste). `lastAction` is cleared so a
  later kill starts a fresh ring entry (pasting does not bridge kills
  — consistent with pi's `moveCursor` clearing it) and so pi's `alt+y`
  yank-pop stays inert after `p` (its deletion assumes pi's yank cursor
  placement, one past vim's). PlanEditor inherits the key.
- 1.16.0 replaces the kill-ring register with the system clipboard
  (user request: "all cut and paste operations only use the system
  clipboard. not multiple registers etc."). ONE register: every cut
  writes pi's `copyToClipboard` (root export, native tools, OSC 52
  for remote/headless sessions) and reads go through a local spawn
  reader (wl-paste/xclip/xsel/termux, then pi-tui's native
  clipboard) — `readClipboardText` is not root-exported, so the read
  candidates are reimplemented in `lib/system-clipboard.ts`. Cuts:
  all vi ops plus a watcher wrapper around pi's delete methods
  (handleBackspace, handleForwardDelete, ctrl+k, ctrl+u, ctrl+w,
  alt+d) capturing removed text via `diffRemoved` (flat before/after
  diff). Pastes: `p` (after cursor char; linewise-below iff the
  read-back equals the linewise shadow of a `dd`/`yy`) and ctrl+y
  (intercepted in both modes, pi-style paste at cursor). When reads
  are impossible (headless box: no DISPLAY/Wayland, native needs
  X11), an in-editor shadow of the last cut is the fallback, so `p`
  on this machine always pastes the last cut. Writes are serialized
  in a bridge; reads wait for queued writes; repeated p queues one
  paste per read. The kill ring has no reader left (pi's alt+y
  yank-pop unreachable). vitest's pi-coding-agent alias now points
  at the real dist/index.js (root export surface — CustomEditor +
  copyToClipboard — exactly what pi's own jiti alias resolves), and
  test hooks install clipboard fakes at file scope.

- 1.18.0 makes `i` in scroll mode exit the pager and drop straight into
  the prompt's insert mode (user request): scroll mode ends, the mode is
  set to insert directly (not restored from `modeBeforeScroll`, so it
  also applies when the pager was entered from normal mode) and the
  viewport re-follows the live end like an Escape exit. `PlanEditor`
  inherits the key via the shared `ViEditor`. Tested in
  `tests/vi-editor.test.ts` (label flip, text lands in the prompt and
  the `i` itself is not typed, scrollToBottom on exit, normal-mode
  entry path).

- 1.19.0 adds the leader-keys extension (user request: a vim-style
  `<space>` leader mapping `<space>at` to a thinking toggle): while
  the editor is empty, a lone space starts a sequence that must
  complete a mapping in `extensions/lib/leader-keys.ts` within
  `PI_LEADER_TIMEOUT_MS` (default 300 ms); mismatches replay the
  held keys in order, control/escape discards them vim-style, a
  timeout pastes them into the editor, fire consumes the matched
  keys and hands leftovers back through the raw-input pipeline.
  Mappings: `at` toggle off/previous, `ao/an/al/am/ah/ax/aM` set a
  level. Registered on `ctx.ui.onTerminalInput` during
  `session_start` (tui mode, guarded); `pi.setThinkingLevel()`/
  `getThinkingLevel()` drive the toggle with a remembered non-off
  level. Pure logic unit-tested in `tests/leader-keys.test.ts`;
  deployed via sync.sh (new TRACKED_FILES entries).

- 1.20.0 adds `<space>ap` to the leader-keys table for plan mode:
  plan-mode.ts now exports `PLAN_MODE_TOGGLE_EVENT`
  ("plan-mode:toggle-request"), binds a `boundContext` at
  `session_start` (vi editor pattern) and toggles through
  `togglePlanMode(boundContext)` when any extension emits the
  event; leader-keys maps `ap` and emits instead of setting a
  thinking level, skipping the thinking notification. Lib test
  extended; README plan-mode and leader-keys sections updated.

- 1.21.0 restricts the leader to vi normal mode (user request): the
  vi editor takes an optional `onModeChange` callback and emits
  `vi-mode:changed` { mode: "insert" | "normal" | "scroll" } —
  including on construction, so a swapped-in editor (plan toggle,
  reinstall) announces its initial insert mode and stale tracked
  state cannot survive an editor swap. The vi and plan-mode
  factories forward an emitter onto the event bus;
  leader-keys subscribes and engages only when the tracked mode is
  "normal" (insert/scroll space passes through unheld, removing the
  former empty-buffer rule and its literal-text edge case).
  `PlanEditor` forwards its own `onModeChange`. vi-editor.test.ts
  grew a mode-events describe (initial emission, escape/i/a/A/o,
  scroll entry/exit/restore) plus a PlanEditor construction test;
  README/NOTES updated.

## Reverts

- 1.12.1 reverted 1.12.0 (scroll-cursor parking, commit 0955b64):
  reported not working by the user on the live setup ("does not work",
  no further detail). Mechanism had relied on focus suppression plus
  an above-editor marker widget; reverted cleanly, live copies of the
  two files removed manually because sync.sh only adds, never deletes.
- 1.17.3 reverted the 2026-11-20 bell additions (commits 53dfc4e,
  421c271, 125c715 — versions 1.17.0, 1.17.1, 1.17.2): after the
  user's sound stopped being audible over SSH (spice-audio backend
  without an attached console), the added terminal-bell variants
  (plain BEL, tmux passthrough plan, source-taming docs) were all
  rejected: "i dont like any of that. revert everything related to
  sound from today." The revert restores done-sound, its lib, the
  resolver tests and the docs to the 1.16.0 state; the pw-play settle
  sound itself stays as originally shipped. Kept from the sessions:
  the .gitignore tmux-*.log entry (housekeeping) and the diagnosis in
  the execution log (pi 1.6.0 fires agent_settled, guest audio chain
  verified healthy; root cause is QEMU's spice-audio backend on the
  host, outside this repo). The out-of-repo ~/.tmux.conf
  bell-action edit was undone in the same pass (back to `none`,
  pre-change copy in tmp/tmux.conf.pre-bellfix).

- tmux-focus-cursor extension (`pi/extensions/tmux-focus-cursor.ts`,
  1.22.0): hides the drawn prompt cursor in the tmux pane that lost
  focus — the tmux counterpart of vim's FocusLost/FocusGained cursor
  handling. Mechanism: pi's fullscreen TUI enables DECSET 1004 focus
  reporting; with tmux `focus-events on` (already in the user's
  ~/.tmux.conf) pane/window/terminal focus changes deliver
  `ESC [ O`/`ESC [ I` into pi's pty. pi consumes those sequences in
  its input layer before extension terminal-input listeners
  (TuiAltScreen registers its own input listener first and returns
  `{ consume: true }`), so the extension cannot hook ctx.ui
  onTerminalInput for them. Instead it prepends a passive
  `process.stdin` "data" listener (ProcessTerminal itself registers
  stdin handlers with plain `on("data", ...)` in push mode, so a
  prepended listener only observes and can never consume or break
  input). Toggle: `tui.setShowHardwareCursor(true)` on focus lost
  drops pi's reverse-video fake cursor (only the real terminal cursor
  is positioned, which tmux never paints in an unfocused pane);
  focus gained restores the session baseline
  (`tui.getShowHardwareCursor()` at install). TUI reference is
  captured in a zero-render `ctx.ui.setWidget` factory (executes
  immediately, `this.ui` is the stable createInteractiveTuiReference
  proxy that survives regular/fullscreen swaps). The stdin scanner is
  pure (lib, unit-tested): splits chunks, carries split sequences
  (ESC / ESC [ / paste-marker prefixes), ignores bracketed paste.
  Event-based, no polling. Considered and deferred: tmux
  `pane-focus-in/out` hooks with `send-keys` sentinels caught via
  `ctx.ui.onTerminalInput` — cleaner ownership but needs sentinel
  encoding verification per tmux version; keep as fallback if the
  stdin observation ever breaks. Limits (also in README): inert in
  inline mode (no focus reporting requested), `showHardwareCursor:
  true` baseline hides nothing, overlay-owned focus can leave a stray
  block, events during Ctrl+Z arrive on resume.

- 1.23.0 adds the running-command timer to quiet-tools
  (`pi/extensions/lib/run-timer.ts` + integration): while a tool call
  runs and Ctrl+O is expanded, its row's call line shows a live
  `· 45s` suffix that re-renders every second (`formatElapsed` rounds
  sub-second to `<1s`, then `45s` / `4m03s` / `1h02m03s`). Mechanics:
  the extension timestamps `tool_call` events (nested calls from
  codemode are excluded — they render no row), captures the row's
  `context.invalidate` callback on expanded renders, drops it on
  collapsed renders and discards it on `tool_result` with one final
  repaint so the plain row is restored. The per-second
  `setInterval(1000)` is armed on demand and self-stops when idle;
  its repaint piggybacks on pi's working-spinner animation (pi
  re-renders frames while a tool runs, so the invalidated row is
  picked up without any global churn; footer/title are untouched).
  Rationale for the design: `setWorkingIndicator` cannot carry a
  dynamic message (`WorkingIndicatorOptions` is frames only), and
  `ctx.ui` has no requestRender — `context.invalidate()` is the only
  row-scoped repaint hook. State is single-command only: finished
  rows show nothing (user decision, 1.23.0: "it can be discarded when
  the command is done"); pi's `context.durationMs` could show totals
  for finished rows someday but was deliberately left out.

- 1.24.5 adds the skill-notice extension
  (`pi/extensions/skill-notice.ts`, registered in `pi/settings.json`):
  on `session_start` it lists the discovered skills and their paths
  (parsed from the `<available_skills>` block of the system prompt;
  XML entities decoded). On a `skill` tool call it shows a red notice
  immediately (`Loading Skill: {name} from {path}.`) and a second one
  when the tool returns (`Using Skill  : {name} from {path}.`),
  tracking per-call details by `toolCallId`; call args may carry the
  name/path in several shapes (`name`/`path`, `skillName`/`skillPath`,
  `skill_name`/`skill_path`, or a single `skill` string that is a path
  when it contains a `/`). The same bump routes Shift+Enter in vi
  insert mode through pi's newline input (`"tui.input.newLine"` plus
  the Kitty 13;2u / 13;2~ and alt-keypad ESC-CR sequences) so it
  inserts a line break instead of submitting.
- pi updated to 1.8.0 (`pi update`; extensions are skipped unless
  `pi update --extensions`). Static compat of all deployed extensions
  verified: every pi/ctx.ui API, event and TUI method the extensions
  use is unchanged in 1.8.0 (events and `ctx.ui` editor/overlay
  methods in `dist/core/extensions/types.d.ts`; `requestRender` in
  pi-tui's `tui.d.ts`, `scrollBy`/`scrollToTop`/`scrollToBottom` in
  `tui-alt-screen.d.ts`). 1.8.0's breaking changes (`getShellConfig`
  commandTransport on Windows, `SessionManager.open` default
  sessionDir, the `openrouter-images` API rename) touch none of them
  — pi/ has no uses of those APIs. No repo changes were needed: the
  vitest resolver follows the managed install's `current-version`
  file, so `npm test` (12 files, 112 tests) runs green against 1.8.0
  as shipped.
- pi updated to 1.9.0 (`pi update`; extensions are skipped unless
  `pi update --extensions`). Static compat of all deployed extensions
  verified: pi-tui changed only fuzzy search (`fuzzy.*`, used by
  `/model` ranking) between 1.8.0 and 1.9.0, and the extension-type
  diff is additive/doc-only (`ToolInfo.outputSchema` added,
  `ProviderModelConfig` re-exported from `provider-composer.ts`, an
  `AnyModel` import dropped). Spot-checked the surfaces the
  extensions use — `requestRender`, `scrollBy`/`scrollToTop`/
  `scrollToBottom`, root exports `CustomEditor`/`copyToClipboard`:
  all unchanged. No repo changes were needed: the vitest resolver
  follows the managed install's `current-version` file, so
  `npm test` (12 files, 112 tests) runs green against 1.9.0.

## Decisions

- The repository keeps the live config's internal layout inside `./pi/` so
  the sync script copies tracked files with plain `cp` and no path
  remapping.
- `sync.sh` defaults to a dry run; actual copying needs an explicit
  `--apply` because a pi config dir is live state.
- The script refuses an empty target, `/`, and `$HOME` as target directory.
