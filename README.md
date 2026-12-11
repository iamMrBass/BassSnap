<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/bassnap-lockup-transparent.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/bassnap-lockup-transparent-light.svg">
    <img src="assets/bassnap-lockup-transparent.svg" alt="BassSnap" width="560">
  </picture>
</p>

<p align="center">
  <b>Windows-style window snapping for <a href="https://omarchy.org">Omarchy</a>.</b><br>
  Drag a window to an edge and it snaps into place, with a live preview of where it lands.
</p>

<p align="center">
  <a href="https://github.com/iamMrBass/BassSnap/actions/workflows/test.yml"><img src="https://github.com/iamMrBass/BassSnap/actions/workflows/test.yml/badge.svg" alt="tests"></a>
  <a href="https://github.com/iamMrBass/BassSnap/releases"><img src="https://img.shields.io/github/v/release/iamMrBass/BassSnap?color=B6FF2E&labelColor=0B0C16" alt="release"></a>
  <img src="https://img.shields.io/badge/Omarchy-4.6%2B-B6FF2E?labelColor=0B0C16" alt="Omarchy 4.6+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-E8F0F2?labelColor=0B0C16" alt="MIT"></a>
</p>

<p align="center">
  <a href="https://plugins.omarchy.org/plugin.html?id=mrbass.bassnap"><img src="assets/bassnap-store-badge.svg" alt="Find BassSnap on the Omarchy plugin store" width="420"></a>
</p>

<p align="center">
  <img src="docs/demo.gif" alt="BassSnap demo: a window dragged to the top-left corner snaps to that quarter, snap assist offers the other two windows for the remaining quarters and each click fills one, then the top-edge layout picker places a window in the left half" width="100%">
</p>

## What it does

If you came to Omarchy from Windows or macOS, you probably miss throwing a window
at the side of the screen and having it fill exactly half. BassSnap brings that to
Omarchy, on both tiled and floating workspaces.

**Drag to snap.** Drag any window toward the screen edge. An outline shows where it
will land before you let go:

| Drag the window to… | It snaps to… |
|---|---|
| The left or right edge | That half of the screen |
| A corner | That quarter of the screen |
| The top edge | A **layout picker** opens (see below) |

**Layout picker.** Drag to the top edge and a small card drops down with six layouts:
halves, ⅔ + ⅓, ⅓ + ⅔, thirds, quarters and full screen. Hover a cell to preview it,
let go on it to snap there. Thirds are great on wide and ultrawide monitors.

**Keyboard shortcuts.** No mouse needed:

| Keys | Action |
|---|---|
| <kbd>Super</kbd> + <kbd>Alt</kbd> + <kbd>←</kbd> / <kbd>→</kbd> | Snap the active window left / right |
| <kbd>Super</kbd> + <kbd>Alt</kbd> + <kbd>↑</kbd> | Maximize |
| <kbd>Super</kbd> + <kbd>Alt</kbd> + <kbd>↓</kbd> | **Restore** the window to exactly how it was (a tiled window goes back to tiled) |
| <kbd>Super</kbd> + <kbd>D</kbd> | **Show desktop** (press again to bring the windows back) |

**Snap assist.** Once a window is snapped, the empty part of that layout shows your other
windows as tiles, each with a picture of the window. Click one and it snaps into place; if
the layout has more empty zones, the next one is offered; hover a different empty zone and
the choices move there. Click anywhere else, or press <kbd>Esc</kbd>, and it goes away
without moving anything. Space that snapped windows already hold is never offered: a window
in the left half takes both left quarters. The pictures are taken when the tiles appear and
only drawn on your screen; nothing is saved or sent anywhere.

**Show desktop.** <kbd>Super</kbd> + click on an empty bit of desktop and every window
on that screen flies off past the nearest edge. <kbd>Super</kbd> + click the desktop again
and they fly back to exactly where they were, tiled windows back in their tiles.
<kbd>Super</kbd> + <kbd>D</kbd> does the same from the keyboard, handy when windows cover
the whole screen. Nothing else brings them back, so you can click around the desktop freely.

**It gets the details right:**

- Snapped windows stay clear of the bar and any other reserved edge.
- Works at any resolution and scale (tested on 4K). Built to work per monitor, but so far
  only tested with a single monitor; if something is off with two or more, please
  [open an issue](https://github.com/iamMrBass/BassSnap/issues).
- **Titlebars stay on screen.** Omarchy's floating windows have a titlebar above the
  window. BassSnap measures it and fits the window *and* its titlebar inside the zone,
  so nothing gets pushed off the top of the screen.
- The outline and picker follow your Omarchy theme colours.
- It never fights Hyprland: Hyprland still moves the window, BassSnap only draws the
  preview and places the window when you let go.
- It never edits your config. You add the key bindings yourself, and removing the
  plugin removes everything.

<p align="center">
  <img src="assets/bassnap-hero.png" alt="How BassSnap works: drag a window to the left edge, the left half lights up, let go and it snaps" width="100%">
</p>

## Install

BassSnap is listed on the [Omarchy plugin store](https://plugins.omarchy.org/plugin.html?id=mrbass.bassnap), where you can
copy the install command from its page. Or add it straight from here:

**1. Add the plugin**

```bash
omarchy plugin add https://github.com/iamMrBass/BassSnap.git --enable
```

**2. Add the key bindings** to `~/.config/hypr/bindings.lua`:

```lua
-- BassSnap
local bassnap = function(action)
  return "omarchy-shell mrbass.bassnap " .. action
end

-- Super + drag: tells BassSnap when a drag starts and ends.
o.bind_hold("SUPER + mouse:272",
  "BassSnap: drag begins", hl.dsp.event("bassnap,drag-start"),
  "BassSnap: drag ends", hl.dsp.event("bassnap,drag-end"))

o.bind("SUPER + ALT + LEFT", "Snap window left", bassnap("snap left"))
o.bind("SUPER + ALT + RIGHT", "Snap window right", bassnap("snap right"))
o.bind("SUPER + ALT + UP", "Maximize window", bassnap("snap maximize"))
o.bind("SUPER + ALT + DOWN", "Restore window", bassnap("restore"))
o.bind("SUPER + D", "Show desktop", bassnap("desktop"))

-- Super + click on the empty desktop: windows fly off screen / come back.
o.bind("SUPER + mouse:272", "BassSnap: show desktop", function()
  local p = hl.get_cursor_pos()
  if p then hl.dispatch(hl.dsp.event("bassnap,desktop-click," .. math.floor(p.x) .. "," .. math.floor(p.y))) end
end, { non_consuming = true })
```

The Super + click bind is non-consuming: Super + drag still moves windows exactly as
before. BassSnap only acts when the click lands on bare desktop.

Save the file; Hyprland reloads it on its own (`hyprctl configerrors` should print nothing).

**3. Try it:** hold <kbd>Super</kbd>, drag a window to the left edge, and let go.

### Optional: snap without holding Super

On floating workspaces you move windows by dragging their titlebar, with no
<kbd>Super</kbd> involved. To snap those drags too, build the tiny Hyprland add-on that
ships with BassSnap ([`hypr-plugin/bassnap-drag.cpp`](hypr-plugin/bassnap-drag.cpp),
about 80 lines). It reports every window drag to BassSnap:

```bash
mkdir -p ~/.local/share/bassnap
g++ -shared -fPIC -std=c++2b -O2 $(pkg-config --cflags pixman-1 libdrm hyprland) \
  ~/.config/omarchy/plugins/mrbass.bassnap/hypr-plugin/bassnap-drag.cpp \
  -o ~/.local/share/bassnap/bassnap-drag-2.0.so
hyprctl plugin load ~/.local/share/bassnap/bassnap-drag-2.0.so
```

Load it on every start by adding this line to the end of `~/.config/hypr/hyprland.lua`:

```lua
pcall(hl.plugin.load, os.getenv("HOME") .. "/.local/share/bassnap/bassnap-drag-2.0.so")
```

With it loaded you can delete the `o.bind_hold("SUPER + mouse:272", …)` block from step 2.

> **After a Hyprland update, rebuild the add-on.** Hyprland refuses to load a plugin built
> for another version; snapping then quietly falls back to the Super bind (if you kept
> it). Hyprland also caches plugins by file name, so give the rebuilt file a new name
> (`bassnap-drag-2.0b.so`) and update the line in `hyprland.lua`.

Optional, magnetic edges while free-dragging floating windows, in `looknfeel.lua`:

```lua
hl.config({ general = { snap = { enabled = true, monitor_gap = 24, window_gap = 16, respect_gaps = true } } })
```

## Update

```bash
omarchy plugin update mrbass.bassnap
```

See [CHANGELOG.md](CHANGELOG.md) for what changed in each release.

## Uninstall

```bash
omarchy plugin remove mrbass.bassnap
```

Then delete the BassSnap block from `~/.config/hypr/bindings.lua` (and the optional
`general.snap` block from `looknfeel.lua`). If you built the optional add-on, also
remove its line from `hyprland.lua` and run:

```bash
hyprctl plugin unload ~/.local/share/bassnap/bassnap-drag-2.0.so
rm -r ~/.local/share/bassnap
```

## Requirements

- Omarchy 4.6 or newer, with Hyprland 0.56 or newer (Lua config). Tested on Omarchy
  4.6.0rc4 and Hyprland 0.57.2.
- `socat` and `setpriv`, both already on a stock Omarchy install.
- Only for the optional add-on: `g++` and the Hyprland headers (part of the `hyprland` package).

## Troubleshooting

| Problem | Fix |
|---|---|
| The keyboard shortcuts do nothing | Make sure the binds call `omarchy-shell mrbass.bassnap …`. The form `omarchy-shell shell call …` doesn't reach service plugins on Omarchy 4.6. |
| Titlebar drags don't snap | That needs the optional add-on. Check it's loaded: `hyprctl plugin list \| grep bassnap`. |
| The add-on stopped loading after an update | Rebuild it (see above). |
| Something looks stale after an update | `omarchy restart shell` |
| Anything else | `omarchy-shell mrbass.bassnap state` shows what BassSnap last did. Please [open an issue](https://github.com/iamMrBass/BassSnap/issues) and paste that output. |

## Upgrading from Window Snap 1.x

BassSnap was called Window Snap (`mrbass.window-snap`) before 2.0. Remove the old plugin
(`omarchy plugin remove mrbass.window-snap`), install BassSnap as above, and in
`bindings.lua` change `mrbass.window-snap` to `mrbass.bassnap` and `window-snap,drag-`
to `bassnap,drag-`. BassSnap still understands the old drag events, so nothing breaks
while you switch.

## How it works

```
drag starts ─▶ custom>>bassnap,drag-start[,<address>] on Hyprland's event socket
               (from the Super bind, or the optional add-on for any drag)
               BassSnap watches the pointer (~60×/s) and picks the zone
               ─▶ outline / picker drawn on a click-through overlay
drag ends   ─▶ custom>>bassnap,drag-end
               ─▶ the window is floated, sized and moved into the zone
                  (minus its titlebar and border), then checked and
                  retried if Hyprland's own drop landed after ours
```

| File | What it is |
|---|---|
| `manifest.json` | Omarchy plugin manifest |
| `Service.qml` | Listens for drags, draws the outline and picker, places windows, IPC |
| `SnapModel.js` | The geometry: zones, picker layout, event parsing (pure, unit-tested) |
| `HyprQueue.qml` | Every call to Hyprland: capped, with deadlines, stale commands dropped |
| `hypr-plugin/bassnap-drag.cpp` | Optional Hyprland add-on: drag events for every drag, titlebar sizes |
| `tests/` | Unit tests and an end-to-end test against a live Hyprland |
| `assets/` | Logo, icon and artwork |

IPC, for scripts and your own key bindings:

```bash
omarchy-shell mrbass.bassnap snap left   # left, right, top, bottom, top-left, …, left-third,
                                         # center-third, right-two-thirds, maximize, center
omarchy-shell mrbass.bassnap restore
omarchy-shell mrbass.bassnap desktop     # show desktop toggle, e.g. for a key bind
omarchy-shell mrbass.bassnap assistDismiss   # close snap assist
omarchy-shell mrbass.bassnap state
```

## Contributing

Bug reports and ideas are welcome: [open an issue](https://github.com/iamMrBass/BassSnap/issues).
Pull requests too; see [CONTRIBUTING.md](CONTRIBUTING.md) for how to run the tests.

## License

[MIT](LICENSE) © iamMrBass
