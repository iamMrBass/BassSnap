# Changelog

All notable changes to BassSnap. Versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

### Changed
- README: a button and a line under Install that link to BassSnap's page on the Omarchy
  plugin store.

## [2.2.0] - 2026-12-10

### Added
- **Snap assist:** after you snap a window, the rest of that layout is offered to your
  other windows. The empty zone shows them as tiles with a picture of each window; click one and it snaps there,
  then the next empty zone is offered. Click anywhere else or press <kbd>Esc</kbd> and it
  goes away without moving anything. Works after edge, corner, picker and keyboard snaps.
  A zone is skipped when snapped windows already cover half of it or more, so a window
  in the left half takes both left quarters. Everything fades; nothing flies across the screen.
- Hover any other empty zone and the choices move there, so you decide which spot to fill.
- `omarchy-shell mrbass.bassnap assistDismiss` and `assistPick <address>`.

### Changed
- README: new demo recording that shows snap assist, and a note that BassSnap has only been
  tested with a single monitor so far.

### Fixed
- Restore memory: the position a window had before it was snapped is now forgotten when
  that window closes. It used to stay until the shell restarted, and a new window that
  got the same address could have been "restored" to the closed window's old spot.
- Show desktop: Super + click on the desktop did nothing when another plugin kept a
  full-screen layer up (desktop icons, a cursor effect). Layers that cover the whole
  screen no longer count as "not the desktop"; bars and docks still do.

## [2.1.2] - 2026-12-06

### Fixed
- Show desktop: windows no longer come back on their own. They used to return whenever
  one of them got focus, which a plain click on the desktop could trigger. Now only
  Super + click on the desktop or Super + D brings them back.
- A frozen Hyprland can no longer make BassSnap pile up work. It now runs at most six
  `hyprctl` queries at once and kills any that take longer than 1.5 s. Window commands
  wait in a queue of at most eight, a newer command for the same window replaces the
  older one, and commands that are more than 1.5 s old are discarded instead of run, so
  nothing stale fires when Hyprland recovers. Repeated drag starts during a stall are
  ignored. Covered by `tests/stall/run.sh`.

## [2.1.1] - 2026-12-06

### Fixed
- Theme colours are read through `Commons.Color`, so they keep working on Qt 6.12, which
  adds its own `Color` type.

## [2.1.0] - 2026-12-05

### Added
- **Show desktop:** Super + click the empty desktop to fly every window on that screen off
  past the nearest edge; Super + click again to bring them back to
  exactly where they were. Tiled windows go back to their tiles. Needs one new bind, see
  the README. Also on <kbd>Super</kbd> + <kbd>D</kbd> (`omarchy-shell mrbass.bassnap desktop`).

## [2.0.0] - 2026-12-05

### Changed
- **Renamed to BassSnap.** The plugin id is now `mrbass.bassnap` (was `mrbass.window-snap`)
  and drag events are `bassnap,drag-start` / `bassnap,drag-end`. The old `window-snap,…`
  events are still accepted. See "Upgrading from Window Snap 1.x" in the README.
- The optional Hyprland add-on is now `hypr-plugin/bassnap-drag.cpp`.
- New logo and README.

### Added
- Snap without holding Super: the optional Hyprland add-on reports every window drag,
  including titlebar drags on floating workspaces.
- Titlebars stay on screen: snapped windows are fitted so the window *and* its titlebar
  and border fill the zone.

### Fixed
- Key bindings in the docs used `omarchy-shell shell call`, which doesn't reach service
  plugins on Omarchy 4.6, so the shortcuts did nothing.
- The drag-end bind could be missed when Super was released before the mouse button.

## [1.0.0] - 2026-09-05

- First release as Window Snap: drag to edges and corners, layout picker, keyboard
  shortcuts with restore.

[2.2.0]: https://github.com/iamMrBass/BassSnap/releases/tag/v2.2.0
[2.1.2]: https://github.com/iamMrBass/BassSnap/releases/tag/v2.1.2
[2.1.1]: https://github.com/iamMrBass/BassSnap/releases/tag/v2.1.1
[2.1.0]: https://github.com/iamMrBass/BassSnap/releases/tag/v2.1.0
[2.0.0]: https://github.com/iamMrBass/BassSnap/releases/tag/v2.0.0
[1.0.0]: https://github.com/iamMrBass/BassSnap/releases/tag/v1.0.0
