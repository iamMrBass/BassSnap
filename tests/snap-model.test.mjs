// Run: node tests/snap-model.test.mjs
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import path from "node:path"
import vm from "node:vm"
import fs from "node:fs"

// SnapModel.js is a QML .import library (no module syntax). Evaluate it in a
// sandbox so tests exercise the exact file the shell loads.
const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, "..", "SnapModel.js"), "utf8").replace(/^\.pragma library\s*$/m, "")
const ctx = {}
vm.createContext(ctx)
vm.runInContext(source, ctx)
const M = ctx
// Objects built inside the vm realm carry a different Object prototype, so
// deepStrictEqual rejects them. Compare by value instead.
const eq = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b))

let passed = 0
function test(name, fn) {
  fn()
  passed += 1
  console.log("ok -", name)
}

const area = { x: 0, y: 24, width: 1920, height: 1020 }

test("halves fill the work area without overlap", () => {
  const left = M.snapRect(area, "left")
  const right = M.snapRect(area, "right")
  eq(left, { x: 0, y: 24, width: 960, height: 1020 })
  eq(right, { x: 960, y: 24, width: 960, height: 1020 })
  assert.equal(left.x + left.width, right.x)
})

test("quarters split odd dimensions with no gap", () => {
  const odd = { x: 10, y: 20, width: 101, height: 81 }
  eq(M.snapRect(odd, "top-left"), { x: 10, y: 20, width: 50, height: 40 })
  eq(M.snapRect(odd, "top-right"), { x: 60, y: 20, width: 51, height: 40 })
  eq(M.snapRect(odd, "bottom-left"), { x: 10, y: 60, width: 50, height: 41 })
  eq(M.snapRect(odd, "bottom-right"), { x: 60, y: 60, width: 51, height: 41 })
})

test("thirds cover the full width", () => {
  const l = M.snapRect(area, "left-third")
  const c = M.snapRect(area, "center-third")
  const r = M.snapRect(area, "right-third")
  assert.equal(l.width + c.width + r.width, area.width)
  assert.equal(l.x + l.width, c.x)
  assert.equal(c.x + c.width, r.x)
})

test("maximize is the whole work area", () => {
  eq(M.snapRect(area, "maximize"), area)
})

test("unknown zone returns null", () => {
  assert.equal(M.snapRect(area, "diagonal"), null)
})

test("work area subtracts reserved edges", () => {
  const mon = { x: -1920, y: 0, width: 1920, height: 1080, reserved: [12, 24, 18, 36], scale: 1 }
  eq(M.workArea(mon), { x: -1908, y: 24, width: 1890, height: 1020 })
})

test("work area divides pixel size by scale", () => {
  const mon = { x: 0, y: 0, width: 3840, height: 2160, reserved: [0, 48, 0, 0], scale: 2 }
  eq(M.workArea(mon), { x: 0, y: 48, width: 1920, height: 1032 })
})

test("cursor near an edge resolves the windows zone", () => {
  const t = 24
  assert.equal(M.zoneFromCursor(area, 1, 500, t), "left")
  assert.equal(M.zoneFromCursor(area, 1919, 500, t), "right")
  assert.equal(M.zoneFromCursor(area, 1, 25, t), "top-left")
  assert.equal(M.zoneFromCursor(area, 1919, 25, t), "top-right")
  assert.equal(M.zoneFromCursor(area, 1, 1043, t), "bottom-left")
  assert.equal(M.zoneFromCursor(area, 1919, 1043, t), "bottom-right")
})

test("top edge is the layout picker, not an immediate zone", () => {
  assert.equal(M.zoneFromCursor(area, 960, 25, 24), "top")
  assert.equal(M.zoneFromCursor(area, 960, 540, 24), null)
})

test("layout picker lays out its cells inside the given box", () => {
  const cells = M.pickerCells({ x: 100, y: 100, width: 400, height: 200 })
  assert.ok(cells.length >= 6)
  for (const c of cells) {
    assert.ok(c.x >= 100 && c.x + c.width <= 500, c.zone)
    assert.ok(c.y >= 100 && c.y + c.height <= 300, c.zone)
    assert.ok(typeof c.zone === "string")
  }
})

test("picker hit-test returns the cell under the cursor", () => {
  const cells = M.pickerCells({ x: 0, y: 0, width: 400, height: 200 })
  const first = cells[0]
  const cx = first.x + first.width / 2
  const cy = first.y + first.height / 2
  assert.equal(M.pickerHit(cells, cx, cy), first.zone)
  assert.equal(M.pickerHit(cells, -50, -50), null)
})

test("parses a socket2 line into event + data", () => {
  eq(M.parseEvent("activewindowv2>>5581e0"), { name: "activewindowv2", data: "5581e0" })
  eq(M.parseEvent("custom>>a,b,c"), { name: "custom", data: "a,b,c" })
  assert.equal(M.parseEvent("garbage"), null)
})

test("insetRect keeps a 32px titlebar inside the zone", () => {
  // top-left half of a 3840x2136 screen, titlebar 30 + border 2 on top, border 2 elsewhere
  const zone = M.snapRect({ x: 0, y: 0, width: 3840, height: 2136 }, "left")
  const r = M.insetRect(zone, [2, 32, 2, 2])
  eq(r, { x: 2, y: 32, width: 1916, height: 2102 })
  // window + decorations == zone exactly
  assert.equal(r.y - 32, zone.y)
  assert.equal(r.y + r.height + 2, zone.y + zone.height)
  // no decorations -> unchanged; junk -> treated as 0
  eq(M.insetRect(zone, [0, 0, 0, 0]), zone)
  eq(M.insetRect(zone, [null, "x", -5, undefined]), zone)
})

test("parseDrag reads bassnap events and still accepts 1.x window-snap ones", () => {
  eq(M.parseDrag("bassnap,drag-start"), { phase: "start", address: "" })
  eq(M.parseDrag("bassnap,drag-start,0x55de8870d820"), { phase: "start", address: "0x55de8870d820" })
  eq(M.parseDrag("bassnap,drag-end"), { phase: "end", address: "" })
  eq(M.parseDrag("window-snap,drag-start"), { phase: "start", address: "" })
  eq(M.parseDrag("window-snap,drag-start,0xabc"), { phase: "start", address: "0xabc" })
  eq(M.parseDrag("window-snap,drag-end"), { phase: "end", address: "" })
  // junk and other plugins' events are ignored
  assert.equal(M.parseDrag("bassnap,drag-start,not-an-address"), null)
  assert.equal(M.parseDrag("bassnap,resize"), null)
  assert.equal(M.parseDrag("someone-else,drag-start"), null)
  assert.equal(M.parseDrag(""), null)
})

test("parseDesktopClick reads the Shift+click event", () => {
  eq(M.parseDesktopClick("bassnap,desktop-click,1920,1080"), { x: 1920, y: 1080 })
  eq(M.parseDesktopClick("bassnap,desktop-click,-12.5,40"), { x: -12.5, y: 40 })
  assert.equal(M.parseDesktopClick("bassnap,desktop-click"), null)
  assert.equal(M.parseDesktopClick("bassnap,desktop-click,a,b"), null)
  assert.equal(M.parseDesktopClick("bassnap,drag-start"), null)
})

test("isDesktopAt: windows (with titlebar), bars and outside the work area are not desktop", () => {
  const area = { x: 0, y: 0, width: 3840, height: 2136 }
  const wins = [{ address: "0xa", at: [100, 132], size: [800, 600] }]
  const deco = { "0xa": [2, 32, 2, 2] }
  const dock = [{ x: 0, y: 1942, width: 3840, height: 194 }]
  assert.equal(M.isDesktopAt(area, wins, dock, deco, 2000, 1000), true)
  assert.equal(M.isDesktopAt(area, wins, dock, deco, 500, 400), false)   // inside the window
  assert.equal(M.isDesktopAt(area, wins, dock, deco, 500, 110), false)   // on its titlebar
  assert.equal(M.isDesktopAt(area, wins, dock, deco, 500, 95), true)     // just above it
  assert.equal(M.isDesktopAt(area, wins, dock, deco, 2000, 2000), false) // on the dock
  assert.equal(M.isDesktopAt(area, wins, dock, deco, 2000, 2150), false) // on the bar (outside area)
  // no decoration info -> fallback titlebar guess still protects the titlebar
  assert.equal(M.isDesktopAt(area, wins, [], {}, 500, 110, [0, 40, 0, 0]), false)
})

test("flyAway sends each window past its nearest screen edge, beyond all monitors", () => {
  const screen = { x: 0, y: 0, width: 3840, height: 2160 }
  const bounds = { x: 0, y: 0, width: 5760, height: 2160 }   // second monitor on the right
  eq(M.flyAway({ x: 100, y: 500, width: 800, height: 600 }, screen, bounds, 80), { edge: "left", x: -880, y: 500 })
  eq(M.flyAway({ x: 3000, y: 500, width: 800, height: 600 }, screen, bounds, 80), { edge: "right", x: 5840, y: 500 })
  eq(M.flyAway({ x: 1500, y: 20, width: 800, height: 300 }, screen, bounds, 80), { edge: "top", x: 1500, y: -380 })
  eq(M.flyAway({ x: 1500, y: 1700, width: 800, height: 400 }, screen, bounds, 80), { edge: "bottom", x: 1500, y: 2240 })
})

test("unionRect covers every monitor", () => {
  eq(M.unionRect([{ x: 0, y: 0, width: 3840, height: 2160 }, { x: 3840, y: -200, width: 1920, height: 1080 }]),
     { x: 0, y: -200, width: 5760, height: 2360 })
  assert.equal(M.unionRect([]), null)
})

console.log(`\n${passed} passed`)
