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
