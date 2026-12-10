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

test("parseDesktopClick reads the Super+click event", () => {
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

test("isBackdropLayer: full-screen layers and our own overlays are not obstacles; bars and docks are", () => {
  const screen = { x: 0, y: 0, width: 3840, height: 2160 }
  assert.equal(M.isBackdropLayer("bassdesk", { x: 0, y: 0, width: 3840, height: 2160 }, screen), true)
  assert.equal(M.isBackdropLayer("wiggle-cursor-proxy", { x: 0, y: 0, width: 3840, height: 2160 }, screen), true)
  assert.equal(M.isBackdropLayer("bassnap-assist", { x: 0, y: 0, width: 100, height: 100 }, screen), true)
  assert.equal(M.isBackdropLayer("omarchy-notifications", { x: 3309, y: 0, width: 531, height: 2160 }, screen), true)
  assert.equal(M.isBackdropLayer("omarchy-bar", { x: 0, y: 2136, width: 3840, height: 24 }, screen), false)
  assert.equal(M.isBackdropLayer("omarchy-dock", { x: 0, y: 1942, width: 3840, height: 194 }, screen), false)
  // a second monitor's full-screen layer is judged against its own screen
  assert.equal(M.isBackdropLayer("x", { x: 3840, y: 0, width: 1920, height: 1080 }, { x: 3840, y: 0, width: 1920, height: 1080 }), true)
  assert.equal(M.isBackdropLayer("x", { x: 0, y: 0, width: 3840, height: 2160 }, undefined), false)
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

// ------------------------------------------------------------ snap assist
const big = { x: 0, y: 0, width: 3840, height: 2136 }
const D = [2, 32, 2, 2]
const win = (address, x, y, w, h, extra = {}) => ({ address, title: address, class: "app", at: [x, y], size: [w, h],
  floating: true, mapped: true, hidden: false, pinned: false, fullscreen: 0, workspace: { name: "1" }, focusHistoryID: 0, ...extra })
// a window (with titlebar) filling a zone exactly
const filling = (address, zone, extra) => {
  const r = M.insetRect(M.snapRect(big, zone), D)
  return win(address, r.x, r.y, r.width, r.height, extra)
}

test("layoutFor: picker layout wins, edges fall back, maximize has none", () => {
  eq(M.layoutFor("left", -1), ["left", "right"])
  eq(M.layoutFor("top-right", -1), ["top-left", "top-right", "bottom-left", "bottom-right"])
  eq(M.layoutFor("left-third", 3), ["left-third", "center-third", "right-third"])
  eq(M.layoutFor("left-third", 2), ["left-third", "right-two-thirds"])
  eq(M.layoutFor("left-third", 0), ["left-third", "right-two-thirds"])   // wrong index -> first match
  eq(M.layoutFor("bottom", -1), ["top", "bottom"])
  assert.equal(M.layoutFor("maximize", 5), null)
  assert.equal(M.layoutFor("center", -1), null)
})

test("assistPlan offers the other half to the other windows, newest first", () => {
  const clients = [filling("0xa", "left"), win("0xb", 500, 500, 800, 600, { focusHistoryID: 2 }),
                   win("0xc", 900, 300, 800, 600, { focusHistoryID: 1 })]
  const plan = M.assistPlan(big, "left", -1, "0xa", clients, "1", {}, D)
  eq(plan.zones.map(z => z.zone), ["right"])
  eq(plan.zones[0].rect, { x: 1920, y: 0, width: 1920, height: 2136 })
  eq(plan.candidates.map(c => c.address), ["0xc", "0xb"])
})

test("assistPlan skips zones that are already filled, and the windows in them", () => {
  const clients = [filling("0xa", "top-left"), filling("0xb", "top-right"), win("0xc", 900, 300, 800, 600)]
  const plan = M.assistPlan(big, "top-left", -1, "0xa", clients, "1", { "0xb": D }, [0, 0, 0, 0])
  eq(plan.zones.map(z => z.zone), ["bottom-left", "bottom-right"])
  eq(plan.candidates.map(c => c.address), ["0xc"])
  // both halves filled -> nothing to offer
  assert.equal(M.assistPlan(big, "left", -1, "0xa", [filling("0xa", "left"), filling("0xb", "right"), win("0xc", 1, 1, 9, 9)], "1", {}, D), null)
})

test("assistPlan ignores other workspaces, hidden, pinned and fullscreen windows", () => {
  const clients = [filling("0xa", "left"), win("0xb", 5, 5, 800, 600, { workspace: { name: "2" } }),
                   win("0xc", 5, 5, 800, 600, { workspace: { name: "special:minimized" } }),
                   win("0xd", 5, 5, 800, 600, { hidden: true }), win("0xe", 5, 5, 800, 600, { pinned: true }),
                   win("0xf", 5, 5, 800, 600, { fullscreen: 2 }), win("0x10", 5, 5, 800, 600, { mapped: false })]
  assert.equal(M.assistPlan(big, "left", -1, "0xa", clients, "1", {}, D), null)
  // and no assist for maximize or with no other window
  assert.equal(M.assistPlan(big, "maximize", 5, "0xa", [filling("0xa", "maximize"), win("0xb", 5, 5, 800, 600)], "1", {}, D), null)
  assert.equal(M.assistPlan(big, "left", -1, "0xa", [filling("0xa", "left")], "1", {}, D), null)
})

test("assistPlan: a window in the left half takes both left quarters", () => {
  // his case: left half held, top-right held, a window dropped bottom-right -> nothing to offer
  const clients = [filling("0xa", "bottom-right"), filling("0xb", "left"), filling("0xc", "top-right"), win("0xd", 2354, 1287, 1100, 760)]
  assert.equal(M.assistPlan(big, "bottom-right", -1, "0xa", clients, "1", {}, D), null)
  // top-right free -> only that is offered, and the left-half window is not a candidate
  const plan = M.assistPlan(big, "bottom-right", -1, "0xa", [clients[0], clients[1], clients[3]], "1", {}, D)
  eq(plan.zones.map(z => z.zone), ["top-right"])
  eq(plan.candidates.map(c => c.address), ["0xd"])
})

test("assistPlan: two quarters take a half; one quarter takes half of it too", () => {
  const two = [filling("0xa", "right"), filling("0xb", "top-left"), filling("0xc", "bottom-left"), win("0xd", 900, 300, 800, 600)]
  assert.equal(M.assistPlan(big, "right", -1, "0xa", two, "1", {}, D), null)
  const one = [filling("0xa", "right"), filling("0xb", "top-left"), win("0xd", 900, 300, 800, 600)]
  assert.equal(M.assistPlan(big, "right", -1, "0xa", one, "1", {}, D), null)
})

test("assistPlan: loose and maximized windows do not take a zone, and are offered", () => {
  const maxed = filling("0xb", "maximize")
  const loose = win("0xc", 2000, 100, 1700, 1900)          // big, but not snapped anywhere
  const plan = M.assistPlan(big, "left", -1, "0xa", [filling("0xa", "left"), maxed, loose], "1", {}, D)
  eq(plan.zones.map(z => z.zone), ["right"])
  eq(plan.candidates.map(c => c.address).sort(), ["0xb", "0xc"])
  // a window snapped underneath the one just snapped is still offered the other side
  const under = M.assistPlan(big, "left", -1, "0xa", [filling("0xa", "left"), filling("0xb", "left")], "1", {}, D)
  eq(under.candidates.map(c => c.address), ["0xb"])
})

test("placedZone and overlapArea", () => {
  assert.equal(M.placedZone(big, M.snapRect(big, "left-third"), 12), "left-third")
  assert.equal(M.placedZone(big, M.snapRect(big, "maximize"), 12), null)
  assert.equal(M.placedZone(big, { x: 300, y: 300, width: 900, height: 600 }, 12), null)
  assert.equal(M.overlapArea({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }), 25)
  assert.equal(M.overlapArea({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 }), 0)
})

test("zoneAt finds the offered zone under the pointer", () => {
  const zones = ["top-right", "bottom-left", "bottom-right"].map(zone => ({ zone, rect: M.snapRect(big, zone) }))
  assert.equal(M.zoneAt(zones, 3000, 300), "top-right")
  assert.equal(M.zoneAt(zones, 300, 1800), "bottom-left")
  assert.equal(M.zoneAt(zones, 3000, 1800), "bottom-right")
  assert.equal(M.zoneAt(zones, 300, 300), null)        // the snapped window's own quarter
  assert.equal(M.zoneAt([], 300, 300), null)
})

test("assistPlan never offers windows on the skip list", () => {
  const clients = [filling("0xa", "left"), win("0xb", 500, 500, 800, 600), win("0xc", -5000, 300, 800, 600)]
  const plan = M.assistPlan(big, "left", -1, "0xa", clients, "1", {}, D, { "0xc": true })
  eq(plan.candidates.map(c => c.address), ["0xb"])
  assert.equal(M.assistPlan(big, "left", -1, "0xa", clients, "1", {}, D, { "0xb": true, "0xc": true }), null)
})

test("assistFlow: sixteen windows still fit a third of a 1080p screen", () => {
  const zone = { x: 1280, y: 0, width: 640, height: 1056 }
  const tiles = M.assistFlow(zone, Array(16).fill(1.78), { pad: 42, gap: 13, header: 36, inner: 10, maxPreview: 253 })
  assert.equal(tiles.length, 16)
  for (const t of tiles) {
    assert.ok(t.x >= zone.x && t.x + t.width <= zone.x + zone.width, "x")
    assert.ok(t.y >= zone.y && t.y + t.height <= zone.y + zone.height, "y")
  }
})

test("pickerCellAt returns the cell with its layout", () => {
  const cells = M.pickerCells({ x: 0, y: 0, width: 600, height: 150 })
  const c = cells.find(k => k.zone === "left-third" && k.layout === 3)
  const hit = M.pickerCellAt(cells, c.x + 1, c.y + 1)
  assert.equal(hit.zone, "left-third"); assert.equal(hit.layout, 3)
  assert.equal(M.pickerCellAt(cells, -1, -1), null)
})

test("assistFlow: same-height tiles shaped like their windows, inside the zone, no overlap", () => {
  const zone = { x: 1920, y: 0, width: 1920, height: 1068 }
  const o = { pad: 40, gap: 24, header: 34, inner: 10, maxPreview: 480 }
  for (const aspects of [[1.78], [1.78, 1.33], [1.78, 1.9, 0.9, 1.6], [3.4, 0.3, 1, 1, 1, 1, 1.78], Array(16).fill(1.6)]) {
    const tiles = M.assistFlow(zone, aspects, o)
    assert.equal(tiles.length, aspects.length)
    for (const [i, t] of tiles.entries()) {
      assert.ok(t.x >= zone.x + 40 && t.x + t.width <= zone.x + zone.width - 40, `x ${aspects.length}/${i}`)
      assert.ok(t.y >= zone.y + 40 && t.y + t.height <= zone.y + zone.height - 40, `y ${aspects.length}/${i}`)
      assert.equal(t.height, tiles[0].height)
      // the preview box keeps the window's shape (clamped to 0.7 .. 2.2)
      const ph = t.height - 34 - 10, pw = t.width - 20
      const want = Math.min(2.2, Math.max(0.7, aspects[i]))
      assert.ok(Math.abs(pw / ph - want) < 0.03, `shape ${pw}/${ph} vs ${want}`)
    }
    for (let i = 0; i < tiles.length; i++) for (let j = i + 1; j < tiles.length; j++) {
      const a = tiles[i], b = tiles[j]
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, "overlap")
    }
  }
  eq(M.assistFlow(zone, [], o), [])
})

test("assistFlow: four windows in a quarter make two balanced rows and use the space", () => {
  const zone = { x: 0, y: 0, width: 1920, height: 1068 }
  const tiles = M.assistFlow(zone, [1.78, 1.78, 1.78, 1.78], { pad: 40, gap: 24, header: 34, inner: 10, maxPreview: 480 })
  const rows = [...new Set(tiles.map(t => t.y))]
  assert.equal(rows.length, 2)
  assert.equal(tiles.filter(t => t.y === rows[0]).length, 2)
  const used = tiles[3].y + tiles[3].height - tiles[0].y
  assert.ok(used > 0.85 * (1068 - 80), `uses the height: ${used}`)
  // rows are centred: same left and right margin
  const left = Math.min(...tiles.map(t => t.x)), right = 1920 - Math.max(...tiles.map(t => t.x + t.width))
  assert.ok(Math.abs(left - right) <= 1)
})

test("forgetSaved: a closed window's pre-snap geometry is dropped, the rest kept", () => {
  const saved = { "0x559f25e5f380": { floating: true, at: [10, 20], size: [300, 200] }, "0x559f2634f610": { floating: true, at: [75, 188], size: [2000, 1726] } }
  // socket2 closewindow sends the address without 0x
  const next = M.forgetSaved(saved, "559f25e5f380")
  eq(Object.keys(next), ["0x559f2634f610"])
  eq(next["0x559f2634f610"], saved["0x559f2634f610"])
  eq(Object.keys(saved).length, 2)   // the input is not mutated
  eq(Object.keys(M.forgetSaved(saved, "0x559F25E5F380")), ["0x559f2634f610"])   // 0x and case do not matter
})

test("forgetSaved: an unknown or empty address changes nothing and returns the same object", () => {
  const saved = { "0x559f2634f610": { floating: false, at: [0, 0], size: [1, 1] } }
  assert.equal(M.forgetSaved(saved, "559f25e5f380"), saved)
  assert.equal(M.forgetSaved(saved, ""), saved)
  assert.equal(M.forgetSaved(saved, undefined), saved)
  // a longer address that merely ends the same is a different window
  assert.equal(M.forgetSaved(saved, "1559f2634f610"), saved)
  eq(M.forgetSaved({}, "559f2634f610"), {})
  assert.equal(M.forgetSaved(null, "559f2634f610"), null)
})

console.log(`\n${passed} passed`)
