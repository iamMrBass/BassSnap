# Window Snap for Omarchy

Windows-style window snapping for Hyprland, packaged as an
[Omarchy shell plugin](https://omarchy.org/manual/shell-plugins).

![Window Snap demo — drag to an edge for halves and quarters, drag to the top for the snap-layout picker](docs/demo.gif)

- Drag a window to the **left / right edge** → outline preview → release to snap it to that half.
- Drag into a **corner** → snaps to that quarter.
- Drag to the **top edge** → a snap-layout picker appears (halves, ⅔+⅓, ⅓+⅔, thirds, quad, maximize). Hover a cell to preview, release on it to snap.
- **Super + Alt + ← / →** snap the active window left / right, **↑** maximizes, **↓** restores it to how it was (tiled windows go back to tiled).

Snapping respects the bar and other reserved edges, works per monitor, keeps
titlebars on screen, and never intercepts the drag itself: Hyprland still owns
the gesture, the plugin only draws the preview and places the window on release.

## Requirements

- Omarchy 4.6 or newer (tested on 4.6.0rc4) with Hyprland ≥ 0.56 (Lua config)
- `socat` and `setpriv` (`util-linux`), both present on a stock Omarchy install
- Optional, for dragging without Super: `g++` and the Hyprland headers (shipped with the `hyprland` package)

## Install

```bash
omarchy plugin add https://github.com/iamMrBass/omarchy-window-snap.git --enable
```

The plugin never edits your Hyprland config. Add the bindings yourself to
`~/.config/hypr/bindings.lua`:

```lua
local snap = function(action)
  return "omarchy-shell mrbass.window-snap " .. action
end

-- Omarchy binds SUPER + LMB to hl.dsp.window.drag(). o.bind_hold adds a press
-- half and a release half on the same chord, so the plugin hears when the drag
-- starts and ends, even if you let go of SUPER before the mouse button.
o.bind_hold("SUPER + mouse:272",
  "Window Snap: drag begins", hl.dsp.event("window-snap,drag-start"),
  "Window Snap: drag ends", hl.dsp.event("window-snap,drag-end"))

o.bind("SUPER + ALT + LEFT", "Snap window left", snap("snap left"))
o.bind("SUPER + ALT + RIGHT", "Snap window right", snap("snap right"))
o.bind("SUPER + ALT + UP", "Maximize window", snap("snap maximize"))
o.bind("SUPER + ALT + DOWN", "Restore window layout", snap("restore"))
```

Hyprland reloads the file on save; `hyprctl configerrors` should print nothing.
Super + drag a window to an edge to try it.

> Use `omarchy-shell mrbass.window-snap …` as above, not
> `omarchy-shell shell call mrbass.window-snap …`: on Omarchy 4.6 `shell call`
> only reaches panels and overlays, so the keys would silently do nothing.

### Optional: snap on every drag, no Super needed

On floating workspaces you move windows by their titlebar, without Super. The
small Hyprland plugin in [`hypr-plugin/snapdrag.cpp`](hypr-plugin/snapdrag.cpp)
reports every window drag to Window Snap, and also tells it how tall the
titlebar is so snapped windows keep it on screen. Build it from the cloned
plugin folder:

```bash
mkdir -p ~/.local/share/window-snap-drag
g++ -shared -fPIC -std=c++2b -O2 $(pkg-config --cflags pixman-1 libdrm hyprland) \
  ~/.config/omarchy/plugins/mrbass.window-snap/hypr-plugin/snapdrag.cpp \
  -o ~/.local/share/window-snap-drag/snapdrag-1.1.so
hyprctl plugin load ~/.local/share/window-snap-drag/snapdrag-1.1.so
```

Load it on every start by adding this line to `~/.config/hypr/hyprland.lua`:

```lua
pcall(hl.plugin.load, os.getenv("HOME") .. "/.local/share/window-snap-drag/snapdrag-1.1.so")
```

Then remove the `o.bind_hold("SUPER + mouse:272", …)` block from your bindings;
the Hyprland plugin covers that drag too.

- **Rebuild after every Hyprland update.** A plugin built for another Hyprland
  version refuses to load (snapping then falls back to the Super bind if you kept it).
- Hyprland caches plugins by path: give a rebuilt `.so` a new file name
  (`snapdrag-1.2.so`, …) and update the `hyprland.lua` line, or restart Hyprland.

Optional, magnetic edges while free-dragging floating windows, in `looknfeel.lua`:

```lua
hl.config({ general = { snap = { enabled = true, monitor_gap = 24, window_gap = 16, respect_gaps = true } } })
```

## Uninstall

```bash
omarchy plugin remove mrbass.window-snap
```

Then delete the Window Snap block from `~/.config/hypr/bindings.lua` (and the
optional `general.snap` block from `looknfeel.lua`). If you built the optional
Hyprland plugin, also remove its line from `hyprland.lua` and run:

```bash
hyprctl plugin unload ~/.local/share/window-snap-drag/snapdrag-1.1.so
rm -r ~/.local/share/window-snap-drag
```

## IPC

```bash
omarchy-shell mrbass.window-snap snap left   # left|right|top|bottom|top-left|…|maximize|center
omarchy-shell mrbass.window-snap restore
omarchy-shell mrbass.window-snap state
```

## How it works

```
drag starts ──▶ custom>>window-snap,drag-start[,<address>] on Hyprland's socket2
                (from the Super bind, or from the optional Hyprland plugin)
                Service.qml polls the cursor (~60 Hz) and picks the zone
                from the monitor's work area
                ──▶ outline / picker drawn on a click-through overlay layer
drag ends   ──▶ custom>>window-snap,drag-end
                ──▶ float + resize + move the dragged window (zone minus its
                    titlebar/border), verified by read-back, retried if
                    Hyprland's own drag-end landed later than ours
```

| File | Role |
|---|---|
| `manifest.json` | Omarchy plugin manifest (`kinds: ["service"]`) |
| `Service.qml` | Event listener, cursor poll, overlay, IPC (`snap`, `restore`, `state`, `ping`) |
| `SnapModel.js` | Pure geometry: work area, zones, picker layout, event parsing |
| `hypr-plugin/snapdrag.cpp` | Optional Hyprland plugin: drag events for every drag, `hyprctl snapdeco` |
| `tests/snap-model.test.mjs` | Unit tests for the model |
| `tests/live.py` | End-to-end test against a running Hyprland and a disposable `foot` window |
| `preview.png`, `docs/` | Marketplace card and the demo above |

## Testing

```bash
node tests/snap-model.test.mjs        # geometry, no compositor needed
foot --title SnapProbe sleep 60 &     # disposable window for the live test
python3 tests/live.py                 # drives the real plugin; moves your cursor
```

The live test only ever snaps the `SnapProbe` window: it parks the cursor on it
first (so `follow_mouse` can't hand focus to another window) and aborts if focus
lands anywhere else.

## Notes

- `hl.dsp.window.float({ action = "set" })` is a toggle on Hyprland 0.56; the
  plugin uses `"enable"` / `"disable"`, which are idempotent.
- If behaviour looks stale after editing the plugin, run `omarchy restart shell`.

## License

MIT, see [LICENSE](LICENSE).
