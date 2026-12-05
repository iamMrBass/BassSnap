# Window Snap for Omarchy

Windows-style window snapping for Hyprland, packaged as an
[Omarchy shell plugin](https://github.com/basecamp/omarchy).

![Window Snap demo — drag to an edge for halves and quarters, drag to the top for the snap-layout picker](docs/demo.gif)

- **Super + drag** a window to the left / right edge → outline preview → release to snap it to that half.
- Drag into a **corner** → snaps to that quarter.
- Drag to the **top edge** → a snap-layout picker card appears (halves, ⅔+⅓, ⅓+⅔, thirds, quad, maximize). Hover a cell to preview, release on it to snap.
- **Super + Alt + ← / →** snap the active window left / right, **↑** maximizes, **↓** restores it to how it was (tiled windows go back to tiled).

Snapping respects the bar and any other reserved edges, works per-monitor, and
never intercepts the drag itself — Hyprland still owns the gesture; the plugin
only draws the preview and applies geometry on release.

## Drag without holding Super (floating workspaces)

`hypr-plugin/snapdrag.cpp` is a tiny Hyprland plugin that posts
`custom>>window-snap,drag-start,<address>` / `drag-end` for EVERY window move,
including titlebar drags on Omarchy's floating workspaces, so the Super+drag
bind is no longer needed. Build and load it (rebuild after each Hyprland update):

```bash
mkdir -p ~/.local/share/bass-snap-drag && cd ~/.local/share/bass-snap-drag
cp <repo>/hypr-plugin/snapdrag.cpp .
g++ -shared -fPIC -std=c++2b -O2 $(pkg-config --cflags pixman-1 libdrm hyprland) snapdrag.cpp -o snapdrag-1.1.so
hyprctl plugin load ~/.local/share/bass-snap-drag/snapdrag-1.1.so
```

To load it on every start, add to `hyprland.lua`:
`pcall(hl.plugin.load, os.getenv("HOME") .. "/.local/share/bass-snap-drag/snapdrag-1.1.so")`.
With it loaded, drop the `o.bind_hold("SUPER + mouse:272", …)` block below.

## Install

```bash
omarchy plugin add https://github.com/iamMrBass/omarchy-window-snap.git --enable
```

Then add the bindings to `~/.config/hypr/bindings.lua`:

```lua
local snap = function(action)
  return "omarchy-shell mrbass.window-snap " .. action
end

-- Omarchy already binds SUPER + LMB to hl.dsp.window.drag(). o.bind_hold adds
-- a press half and a release half on the same chord, so the plugin hears when
-- the drag starts and ends. Its release half still fires if you let go of
-- SUPER before the mouse button, which a plain { release = true } bind skips.
o.bind_hold("SUPER + mouse:272",
  "Window Snap: drag begins", hl.dsp.event("window-snap,drag-start"),
  "Window Snap: drag ends", hl.dsp.event("window-snap,drag-end"))

o.bind("SUPER + ALT + LEFT", "Snap window left", snap("snap left"))
o.bind("SUPER + ALT + RIGHT", "Snap window right", snap("snap right"))
o.bind("SUPER + ALT + UP", "Maximize window", snap("snap maximize"))
o.bind("SUPER + ALT + DOWN", "Restore window layout", snap("restore"))
```

Hyprland reloads the file on save. `hyprctl configerrors` should print nothing.

> Don't use `omarchy-shell shell call mrbass.window-snap …`: on Omarchy 4.6
> `shell call` only reaches panels and overlays, so for this service it answers
> `unknown` (or "Too few arguments") and the keys silently do nothing. Address
> the plugin's own IPC target directly, as above.

Optional, for magnetic edges while free-dragging floating windows, in `looknfeel.lua`:

```lua
hl.config({ general = { snap = { enabled = true, monitor_gap = 24, window_gap = 16, respect_gaps = true } } })
```

## How it works

```
SUPER+LMB press ──▶ Hyprland emits  custom>>window-snap,drag-start  on socket2
                    Service.qml polls the cursor (~60 Hz) and computes the
                    candidate zone from the monitor's work area
                    ──▶ outline / picker drawn on a click-through overlay layer
SUPER+LMB release ▶ custom>>window-snap,drag-end
                    ──▶ hl.dsp.window.float/resize/move on the grabbed window,
                        verified by read-back, retried once if Hyprland's own
                        drag-end landed later than ours
```

Files:

| File | Role |
|---|---|
| `manifest.json` | Omarchy plugin manifest (`kinds: ["service"]`) |
| `Service.qml` | Event listener, cursor poll, overlay, IPC (`snap`, `restore`, `state`, `ping`) |
| `SnapModel.js` | Pure geometry: work area, zones, picker layout, event parsing |
| `tests/snap-model.test.mjs` | Unit tests for the model (`node tests/snap-model.test.mjs`) |
| `tests/live.py` | End-to-end test against a running Hyprland + disposable `foot` window |
| `preview.png` | Marketplace card image |
| `docs/demo.gif`, `docs/demo.mp4` | The demo above (MP4 is the same clip at higher quality) |

## IPC

```bash
omarchy shell mrbass.window-snap snap left      # left|right|top|bottom|top-left|…|maximize|center
omarchy shell mrbass.window-snap restore
omarchy shell mrbass.window-snap state
```

## Uninstall

```bash
omarchy plugin remove mrbass.window-snap
```

Then delete the Window Snap block from `~/.config/hypr/bindings.lua` (and the
optional `general.snap` block from `looknfeel.lua` if you added it). The plugin
never edits your Hyprland config itself — the bindings above are yours to add
and remove.

## Requirements

Hyprland ≥ 0.56 (Lua dispatchers), Omarchy with `omarchy-shell`, `socat`, `setpriv`.
Tested on Omarchy 4.6.0rc4 with Hyprland 0.57.2.

## Testing

```bash
node tests/snap-model.test.mjs        # geometry, no compositor needed
foot --title SnapProbe sleep 60 &     # disposable window for the live test
python3 tests/live.py                 # drives the real plugin; moves your cursor
```

The live test only ever snaps the `SnapProbe` window: it parks the cursor on it
first (so `follow_mouse` can't hand focus to another window) and aborts if focus
lands anywhere else.

## License

MIT — see [LICENSE](LICENSE).

## Notes

- `hl.dsp.window.float({ action = "set" })` is a *toggle* on Hyprland 0.56; the
  plugin uses `"enable"` / `"disable"`, which are idempotent.
- If behaviour looks stale after editing the plugin, `omarchy restart shell` —
  hot-reload can serve a previous version during rapid edits.
