# Contributing to BassSnap

Thanks for helping out.

## Reporting a bug

[Open an issue](https://github.com/iamMrBass/BassSnap/issues/new/choose) and include:

- your Omarchy version (`omarchy version`) and Hyprland version (`hyprctl version | head -1`)
- what you did, what you expected, and what happened
- the output of `omarchy-shell mrbass.bassnap state`

## Running the tests

```bash
# Geometry and event parsing. No compositor needed; runs in CI on every push.
node tests/snap-model.test.mjs

# End-to-end against your running Hyprland. Opens a throwaway foot window and
# moves your cursor for a few seconds. It only ever snaps that window.
foot --title SnapProbe sleep 60 &
python3 tests/live.py

# Show desktop, with real Super+clicks from a virtual mouse on workspace 9 (must be empty).
python3 tests/live_desktop.py

# Snap assist, with a virtual mouse and keyboard on workspace 9 (must be empty). Opens
# three throwaway foot windows there and switches back when it is done.
python3 tests/live_assist.py

# Stalled compositor: runs HyprQueue in its own quickshell against a fake hyprctl
# that never answers. Does not touch your running shell.
tests/stall/run.sh
```

## Making changes

- Keep geometry and parsing in `SnapModel.js` (pure functions, no Qt) and cover them in
  `tests/snap-model.test.mjs`.
- `Service.qml` does the I/O: events and overlay drawing. Every `hyprctl` call goes through
  `HyprQueue.qml`, which caps processes, enforces deadlines and drops stale window commands.
  Don't start a `Process` for `hyprctl` anywhere else.
- If you change the Hyprland add-on, build it against your Hyprland and run `tests/live.py`.
- Add a line to `CHANGELOG.md` under an "Unreleased" heading.
- If you change what the demo shows, re-record it: `python3 tools/record_demo.py` on the
  desktop (uses empty workspace 9 for about 25 seconds and puts everything back), then
  `python3 tools/make_demo_gif.py ~/Videos .` (needs ffmpeg, Pillow and cairosvg) writes
  `docs/demo.gif`.
- After editing the plugin in place, `omarchy restart shell` makes sure the new code is loaded.
