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
  resolution: `PI_PACKAGE_ROOT`, then a local install, then the
  executable's global lib tree). Per AGENTS "update on every change",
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
- 1.17.0 adds the terminal bell to the done sound: the VM runs its
  pipe wire backend on spice audio, so the guest's sound only
  reaches the host while the graphical console (a spice client) is
  attached — over plain SSH the pw-play chain works inside the
  guest (verified by recording the sink monitor: fresh pi 1.6.0
  fires agent_settled, pw-play runs, the ping waveform reaches the
  ALSA sink) but nobody hears it. On every settle the extension now
  also writes one BEL byte to pi's stdout, gated on stdout being a
  TTY (print/RPC protocol streams stay clean; in the TUI the byte
  lands between frames, where VT terminals execute control codes
  without disturbing sequences). Plain SSH and tmux both forward
  bells to the attached terminal, which rings on the machine the
  user sits at (tmux requires `bell-action` other than `none` —
  the VM's `~/.tmux.conf` was changed to `current`; it used to be
  `none`, which swallowed the pane BEL entirely). `PI_DONE_BELL=""` opts out of the bell;
  `PI_DONE_SOUND=""` keeps opting out of the whole feature. The
  decision (resolveBellFlag) is pure in lib and unit-tested. The
  host-side alternative that would make the pw-play path audible
  without any terminal is outside the guest's reach: switch the
  libvirt domain's audio backend (`virsh edit`: `<audio
  type='pulseaudio'/>` plus `<sound model='...'><audio/></sound>`),
  or keep a spice console attached (current behavior).

- 1.17.2 documents how the settle bell coexists with bell-hater
  habits: the disliked tab-no-match beep is readline's bell and is
  already muted on the VM (~/.bashrc: `bind 'set bell-style none'`
  + `show-all-if-ambiguous on`), tmux forwards only the watched
  window (bell-action current), so a terminal bell enabled on the
  client makes the pi settle audible without reintroducing tab
  noise; optionally point the client terminal's bell sound at the
  bundled ping itself (kitty `bell_path` requires WAV — scp the
  mirrored mp3 to the client and convert it). Docs-only, no code
  change; the VM-side tab config predates this session.

## Reverts

- 1.12.1 reverted 1.12.0 (scroll-cursor parking, commit 0955b64):
  reported not working by the user on the live setup ("does not work",
  no further detail). Mechanism had relied on focus suppression plus
  an above-editor marker widget; reverted cleanly, live copies of the
  two files removed manually because sync.sh only adds, never deletes.

## Decisions

- The repository keeps the live config's internal layout inside `./pi/` so
  the sync script copies tracked files with plain `cp` and no path
  remapping.
- `sync.sh` defaults to a dry run; actual copying needs an explicit
  `--apply` because a pi config dir is live state.
- The script refuses an empty target, `/`, and `$HOME` as target directory.
- 1.17.1 documents (docs-only, no code change): inside tmux the pane
  BEL is forwarded only when `bell-action` allows it; the VM's
  `~/.tmux.conf` (outside this repo) was changed from `bell-action
  none` to `bell-action current` with the pre-change copy in
  `tmp/tmux.conf.pre-bellfix` (gitignored). If the user ever wants
  `none` back, the bell needs tmux `allow-passthrough on` plus a
  wrapped-BEL extension instead.
