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
```

## Making changes

- Keep geometry and parsing in `SnapModel.js` (pure functions, no Qt) and cover them in
  `tests/snap-model.test.mjs`.
- `Service.qml` does the I/O: events, overlay drawing and `hyprctl` calls.
- If you change the Hyprland add-on, build it against your Hyprland and run `tests/live.py`.
- Add a line to `CHANGELOG.md` under an "Unreleased" heading.
- After editing the plugin in place, `omarchy restart shell` makes sure the new code is loaded.
