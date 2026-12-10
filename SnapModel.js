// Pure geometry + parsing for BassSnap. No Qt, no I/O — so it can be
// unit-tested with plain node (tests/snap-model.test.mjs) and loaded by QML
// via `import "SnapModel.js" as SnapModel`.
.pragma library

// Hyprland monitor JSON -> usable rectangle in *logical* pixels. `reserved`
// is [left, top, right, bottom]; width/height are physical so divide by scale.
function workArea(mon) {
  var scale = Number(mon.scale) > 0 ? Number(mon.scale) : 1
  var r = Array.isArray(mon.reserved) ? mon.reserved : [0, 0, 0, 0]
  var left = Number(r[0]) || 0, top = Number(r[1]) || 0
  var right = Number(r[2]) || 0, bottom = Number(r[3]) || 0
  var w = Math.round(Number(mon.width) / scale) - left - right
  var h = Math.round(Number(mon.height) / scale) - top - bottom
  if (!(w > 0 && h > 0)) return null
  return { x: Number(mon.x) + left, y: Number(mon.y) + top, width: w, height: h }
}

// Every pixel assigned exactly once, even for odd sizes.
function snapRect(a, zone) {
  var lw = Math.floor(a.width / 2), rw = a.width - lw
  var th = Math.floor(a.height / 2), bh = a.height - th
  var rx = a.x + lw, by = a.y + th
  var t1 = Math.floor(a.width / 3), t2 = Math.floor(a.width / 3), t3 = a.width - t1 - t2
  switch (zone) {
    case "left": return { x: a.x, y: a.y, width: lw, height: a.height }
    case "right": return { x: rx, y: a.y, width: rw, height: a.height }
    case "top": return { x: a.x, y: a.y, width: a.width, height: th }
    case "bottom": return { x: a.x, y: by, width: a.width, height: bh }
    case "top-left": return { x: a.x, y: a.y, width: lw, height: th }
    case "top-right": return { x: rx, y: a.y, width: rw, height: th }
    case "bottom-left": return { x: a.x, y: by, width: lw, height: bh }
    case "bottom-right": return { x: rx, y: by, width: rw, height: bh }
    case "left-third": return { x: a.x, y: a.y, width: t1, height: a.height }
    case "center-third": return { x: a.x + t1, y: a.y, width: t2, height: a.height }
    case "right-third": return { x: a.x + t1 + t2, y: a.y, width: t3, height: a.height }
    case "left-two-thirds": return { x: a.x, y: a.y, width: t1 + t2, height: a.height }
    case "right-two-thirds": return { x: a.x + t1, y: a.y, width: t2 + t3, height: a.height }
    case "maximize": return { x: a.x, y: a.y, width: a.width, height: a.height }
    case "center": {
      var w = Math.max(1, Math.floor(a.width * 3 / 4)), h = Math.max(1, Math.floor(a.height * 3 / 4))
      return { x: a.x + Math.floor((a.width - w) / 2), y: a.y + Math.floor((a.height - h) / 2), width: w, height: h }
    }
  }
  return null
}

// Pointer near a work-area edge -> zone. "top" alone means "show the picker",
// the caller decides what to do with it.
function zoneFromCursor(a, cx, cy, threshold) {
  var nl = cx <= a.x + threshold, nr = cx >= a.x + a.width - threshold
  var nt = cy <= a.y + threshold, nb = cy >= a.y + a.height - threshold
  if (nt && nl) return "top-left"
  if (nt && nr) return "top-right"
  if (nb && nl) return "bottom-left"
  if (nb && nr) return "bottom-right"
  if (nt) return "top"
  if (nl) return "left"
  if (nr) return "right"
  return null
}

// The Windows 11 "snap layouts" card: a row of little layout thumbnails, each
// made of cells. Returns flat hit-testable cells laid out inside `box`
// (logical px). Each thumbnail is a mini work-area drawn to the same
// proportions so the cells look like where the window will go.
var LAYOUTS = [
  ["left", "right"],
  ["left-two-thirds", "right-third"],
  ["left-third", "right-two-thirds"],
  ["left-third", "center-third", "right-third"],
  ["top-left", "top-right", "bottom-left", "bottom-right"],
  ["maximize"]
]

function pickerCells(box) {
  var pad = Math.max(10, Math.round(box.height * 0.10))
  var gap = Math.max(8, Math.round(box.width * 0.016))
  var n = LAYOUTS.length
  var thumbW = Math.floor((box.width - pad * 2 - gap * (n - 1)) / n)
  var thumbH = box.height - pad * 2
  var inset = Math.max(2, Math.round(thumbH * 0.03))
  var cells = []
  for (var i = 0; i < n; i++) {
    var tx = box.x + pad + i * (thumbW + gap), ty = box.y + pad
    var mini = { x: tx, y: ty, width: thumbW, height: thumbH }
    var zones = LAYOUTS[i]
    for (var j = 0; j < zones.length; j++) {
      var r = snapRect(mini, zones[j])
      if (!r) continue
      cells.push({ zone: zones[j], layout: i, x: r.x + inset, y: r.y + inset, width: Math.max(1, r.width - inset * 2), height: Math.max(1, r.height - inset * 2) })
    }
  }
  return cells
}

function pickerHit(cells, cx, cy) {
  for (var i = 0; i < cells.length; i++) {
    var c = cells[i]
    if (cx >= c.x && cx < c.x + c.width && cy >= c.y && cy < c.y + c.height) return c.zone
  }
  return null
}

// Shrink a rect by decoration extents [left, top, right, bottom] so the window
// plus its titlebar/border fills exactly the zone.
function insetRect(r, e) {
  var l = Math.max(0, Number(e[0]) || 0), t = Math.max(0, Number(e[1]) || 0)
  var rr = Math.max(0, Number(e[2]) || 0), b = Math.max(0, Number(e[3]) || 0)
  return { x: r.x + l, y: r.y + t, width: Math.max(1, r.width - l - rr), height: Math.max(1, r.height - t - b) }
}

function parseEvent(line) {
  var i = String(line || "").indexOf(">>")
  if (i <= 0) return null
  return { name: line.slice(0, i), data: line.slice(i + 2) }
}

// Drag events posted on socket2 as custom>><prefix>,drag-start[,<address>] and
// custom>><prefix>,drag-end. "bassnap" is current; "window-snap" is what 1.x
// keybinds and the 1.x Hyprland plugin send, accepted so upgrades keep working.
var DRAG_PREFIXES = ["bassnap,", "window-snap,"]

function parseDrag(data) {
  var s = String(data || "")
  for (var i = 0; i < DRAG_PREFIXES.length; i++) {
    var p = DRAG_PREFIXES[i]
    if (s.indexOf(p) !== 0) continue
    var rest = s.slice(p.length)
    if (rest === "drag-end") return { phase: "end", address: "" }
    if (rest === "drag-start") return { phase: "start", address: "" }
    if (rest.indexOf("drag-start,") === 0) {
      var addr = rest.slice("drag-start,".length)
      return /^0x[0-9a-fA-F]+$/.test(addr) ? { phase: "start", address: addr } : null
    }
    return null
  }
  return null
}

// The pre-snap geometry kept for "restore" is keyed by window address. A
// closed window can never be restored, and Hyprland reuses addresses, so its
// entry must go: otherwise a later window at the same address would "restore"
// to a stranger's old position. `address` may come with or without 0x (socket2
// sends it bare). Returns the same object when there is nothing to drop.
function forgetSaved(saved, address) {
  var want = String(address || "").replace(/^0x/i, "").toLowerCase()
  if (!saved || !want) return saved
  var next = ({}), dropped = false
  for (var k in saved) {
    if (String(k).replace(/^0x/i, "").toLowerCase() === want) dropped = true
    else next[k] = saved[k]
  }
  return dropped ? next : saved
}

// ---------------------------------------------------------- show desktop
// Super+click on the empty desktop flies the windows off screen; another
// Super+click on the desktop brings them back. The Hyprland bind posts
// custom>>bassnap,desktop-click,<x>,<y> (global logical px of the pointer).
function parseDesktopClick(data) {
  var m = /^bassnap,desktop-click,(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(String(data || ""))
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null
}

function inRect(r, x, y) {
  return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
}

// Layers that do not stand between a click and the desktop: our own overlays,
// notification layers (click-through where empty), and any layer that covers
// its whole screen. A bar or dock never does; a layer that does is a desktop
// surface (icons) or a click-through effect overlay from another plugin, and
// counting it would make every point "not desktop".
function isBackdropLayer(namespace, rect, screen) {
  if (namespace.indexOf("bassnap") === 0 || namespace.indexOf("notification") >= 0) return true
  if (!screen) return false
  return rect.x <= screen.x && rect.y <= screen.y
    && rect.x + rect.width >= screen.x + screen.width && rect.y + rect.height >= screen.y + screen.height
}

// Is (x, y) on bare desktop? Not on any of `wins` (hyprctl clients, with their
// titlebar/border: `deco` maps address -> [l, t, r, b], missing = `fallback`),
// not on a bar/dock layer (`layers` = rects), and inside the work area.
function isDesktopAt(area, wins, layers, deco, x, y, fallback) {
  if (!area || !inRect(area, x, y)) return false
  var fb = fallback || [0, 0, 0, 0]
  for (var i = 0; i < wins.length; i++) {
    var w = wins[i]
    var e = (deco && deco[w.address]) || fb
    var r = { x: w.at[0] - e[0], y: w.at[1] - e[1], width: w.size[0] + e[0] + e[2], height: w.size[1] + e[1] + e[3] }
    if (inRect(r, x, y)) return false
  }
  for (var j = 0; j < (layers || []).length; j++) if (inRect(layers[j], x, y)) return false
  return true
}

// Where a window flies to: past the nearest edge of the screen it is on, and
// beyond EVERY monitor in that direction (`bounds` = union of all monitors),
// so it never lands on a neighbouring screen.
function flyAway(win, screen, bounds, margin) {
  var g = margin === undefined ? 80 : margin
  var x = win.x, y = win.y, w = win.width, h = win.height
  var cx = x + w / 2, cy = y + h / 2
  var d = [
    ["left", cx - screen.x],
    ["right", screen.x + screen.width - cx],
    ["top", cy - screen.y],
    ["bottom", screen.y + screen.height - cy]
  ]
  d.sort(function(a, b) { return a[1] - b[1] })
  switch (d[0][0]) {
    case "left": return { edge: "left", x: bounds.x - w - g, y: y }
    case "right": return { edge: "right", x: bounds.x + bounds.width + g, y: y }
    case "top": return { edge: "top", x: x, y: bounds.y - h - g }
    default: return { edge: "bottom", x: x, y: bounds.y + bounds.height + g }
  }
}

function unionRect(rects) {
  if (!rects.length) return null
  var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (var i = 0; i < rects.length; i++) {
    var r = rects[i]
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

// ------------------------------------------------------------ snap assist
// After a window is snapped into one zone of a layout, the rest of that layout
// is offered to the other windows: each still-empty zone shows the open
// windows as tiles, and picking one snaps it there (like Windows' Snap Assist).

function pickerCellAt(cells, cx, cy) {
  for (var i = 0; i < cells.length; i++) if (inRect(cells[i], cx, cy)) return cells[i]
  return null
}

// The layout a zone belongs to. `layoutIndex` is the picker thumbnail the zone
// was chosen from; edge and corner snaps pass -1 and get the first layout that
// has the zone. Layouts with a single zone (maximize) have nothing to assist.
function layoutFor(zone, layoutIndex) {
  var found = null
  if (typeof layoutIndex === "number" && layoutIndex >= 0 && layoutIndex < LAYOUTS.length
      && LAYOUTS[layoutIndex].indexOf(zone) >= 0) found = LAYOUTS[layoutIndex]
  else if (zone === "top" || zone === "bottom") found = ["top", "bottom"]
  else for (var i = 0; i < LAYOUTS.length && !found; i++) if (LAYOUTS[i].indexOf(zone) >= 0) found = LAYOUTS[i]
  return found && found.length > 1 ? found : null
}

// A window's rect including its titlebar/border (`e` = [l, t, r, b]).
function outerRect(win, e) {
  return { x: win.at[0] - e[0], y: win.at[1] - e[1], width: win.size[0] + e[0] + e[2], height: win.size[1] + e[1] + e[3] }
}

function sameRect(a, b, tol) {
  return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol
    && Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol
}

// Zones a window can be parked in. A window sitting in one of these counts as
// "placed": it holds that space. Maximized and centred windows do not.
var PLACE_ZONES = ["left", "right", "top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right",
  "left-third", "center-third", "right-third", "left-two-thirds", "right-two-thirds"]

function placedZone(area, outer, tol) {
  for (var i = 0; i < PLACE_ZONES.length; i++)
    if (sameRect(outer, snapRect(area, PLACE_ZONES[i]), tol)) return PLACE_ZONES[i]
  return null
}

function overlapArea(a, b) {
  var w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  var h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

// What to offer after `snapped` (address) landed in `zone`.
//   clients   hyprctl clients; only those on workspace `wsName` count
//   deco      address -> [l, t, r, b]; missing = `fallback`
// Returns null when there is nothing to do, else
//   { zones: [{ zone, rect }], candidates: [{ address, title, class, at, size, floating }] }
// A zone is taken, and not offered, when windows already placed in a snap
// zone cover half of it or more: a window in the left half takes both left
// quarters. The windows holding a taken zone are not offered either.
// Candidates are ordered most recently used first. `skip` (address -> true)
// names windows that are never offered, e.g. ones show desktop has put away.
function assistPlan(area, zone, layoutIndex, snapped, clients, wsName, deco, fallback, skip) {
  var layout = layoutFor(zone, layoutIndex)
  if (!area || !layout) return null
  var fb = fallback || [0, 0, 0, 0]
  var wins = []
  for (var i = 0; i < (clients || []).length; i++) {
    var c = clients[i]
    if (!c || !c.address || String(c.address) === String(snapped)) continue
    if (skip && skip[c.address]) continue
    if (c.mapped === false || c.hidden || c.pinned || c.fullscreen) continue
    if (!c.workspace || String(c.workspace.name) !== String(wsName)) continue
    if (!Array.isArray(c.at) || !Array.isArray(c.size) || !(c.size[0] > 1 && c.size[1] > 1)) continue
    if (!c.title && !c.class) continue
    var o = outerRect(c, (deco && deco[c.address]) || fb)
    wins.push({ client: c, outer: o, placed: placedZone(area, o, 12) !== null })
  }
  var holding = {}
  var zones = []
  for (var z = 0; z < layout.length; z++) {
    if (layout[z] === zone) continue
    var rect = snapRect(area, layout[z])
    var size = rect.width * rect.height
    var covered = 0, holders = []
    for (var w = 0; w < wins.length; w++) {
      if (!wins[w].placed) continue
      var part = overlapArea(wins[w].outer, rect) / size
      if (part >= 0.25) { covered += part; holders.push(wins[w].client.address) }
    }
    if (covered >= 0.5) for (var h = 0; h < holders.length; h++) holding[holders[h]] = true
    else zones.push({ zone: layout[z], rect: rect })
  }
  var candidates = []
  for (var k = 0; k < wins.length; k++) {
    var x = wins[k].client
    if (holding[x.address]) continue
    candidates.push({ address: String(x.address), title: String(x.title || x.class || ""), class: String(x.class || ""),
                      at: x.at, size: x.size, floating: !!x.floating, order: Number(x.focusHistoryID) || 0 })
  }
  candidates.sort(function(a, b) { return a.order - b.order })
  if (!zones.length || !candidates.length) return null
  return { zones: zones, candidates: candidates }
}

// The offered zone under the pointer, or null.
function zoneAt(zones, x, y) {
  for (var i = 0; i < (zones || []).length; i++) if (inRect(zones[i].rect, x, y)) return zones[i].zone
  return null
}

// Lay tiles out in centred rows where every tile has the same height and a
// width that follows its window's shape, so each preview fills its tile with
// the same margin all round (no letterbox bands). `aspects` = width / height
// per window. A tile is `header` tall above its preview and has `inner` px
// around it. Rows are balanced, and the preview height is the largest that
// fits, up to `maxPreview`.
function assistFlow(rect, aspects, opts) {
  var o = opts || {}
  var pad = o.pad === undefined ? 32 : o.pad
  var gap = o.gap === undefined ? 20 : o.gap
  var header = o.header === undefined ? 34 : o.header
  var inner = o.inner === undefined ? 10 : o.inner
  var maxPreview = o.maxPreview === undefined ? 480 : o.maxPreview
  var lo = o.minAspect === undefined ? 0.7 : o.minAspect
  var hi = o.maxAspect === undefined ? 2.2 : o.maxAspect
  var n = (aspects || []).length
  if (!n) return []
  var W = rect.width - pad * 2, H = rect.height - pad * 2
  var a = []
  for (var i = 0; i < n; i++) {
    var v = Number(aspects[i])
    a.push(Math.min(hi, Math.max(lo, v > 0 ? v : 1.6)))
  }
  function widths(ph) { return a.map(function(x) { return Math.round(x * ph) + inner * 2 }) }
  // Greedy wrap at `limit`; returns rows of indexes, or null if a tile is wider than the limit.
  function wrap(ws, limit) {
    var rows = [[]], used = 0
    for (var i = 0; i < ws.length; i++) {
      if (ws[i] > limit) return null
      var need = (rows[rows.length - 1].length ? gap : 0) + ws[i]
      if (used + need > limit && rows[rows.length - 1].length) { rows.push([]); used = 0; need = ws[i] }
      rows[rows.length - 1].push(i)
      used += need
    }
    return rows
  }
  function fits(ph) {
    var rows = wrap(widths(ph), W)
    if (!rows) return null
    var th = header + ph + inner
    return rows.length * th + gap * (rows.length - 1) <= H ? rows : null
  }
  var best = 0
  for (var a0 = 24, b0 = Math.max(24, Math.floor(maxPreview)); a0 <= b0;) {
    var mid = Math.floor((a0 + b0) / 2)
    if (fits(mid)) { best = mid; a0 = mid + 1 } else b0 = mid - 1
  }
  if (!best) best = 24
  var ws = widths(best)
  var rows = wrap(ws, W) || [ws.map(function(_, i) { return i })]
  // Balance: the narrowest wrap limit that keeps the same number of rows.
  var count = rows.length
  for (var l = 0, r = W; l <= r;) {
    var m = Math.floor((l + r) / 2)
    var t = wrap(ws, m)
    if (t && t.length <= count) { rows = t; r = m - 1 } else l = m + 1
  }
  var th = header + best + inner
  var totalH = rows.length * th + gap * (rows.length - 1)
  var y = rect.y + Math.round((rect.height - totalH) / 2)
  var tiles = []
  for (var ri = 0; ri < rows.length; ri++) {
    var rowW = 0
    for (var c = 0; c < rows[ri].length; c++) rowW += ws[rows[ri][c]] + (c ? gap : 0)
    var x = rect.x + Math.round((rect.width - rowW) / 2)
    for (var c2 = 0; c2 < rows[ri].length; c2++) {
      var idx = rows[ri][c2]
      tiles[idx] = { x: x, y: y, width: ws[idx], height: th }
      x += ws[idx] + gap
    }
    y += th + gap
  }
  return tiles
}
