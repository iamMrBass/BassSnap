import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "SnapModel.js" as Snap

// BassSnap service. Runs for the whole session inside omarchy-shell.
//
// Flow:
//   SUPER + LMB press  -> Hyprland emits custom>>bassnap,drag-start
//   (Omarchy's own bind on the same chord does the actual drag)
//   ... cursor polled at ~60Hz, an outline follows the candidate zone,
//       the layout picker appears when you hover the top edge ...
//   SUPER + LMB release -> custom>>bassnap,drag-end -> we snap.
//
// State is kept only for the window that was under the pointer when the
// drag started, so a focus change mid-drag can't retarget the snap.
Item {
  id: root

  property var shell: null
  property var manifest: null

  // ---------------------------------------------------------------- config
  property int edgeThreshold: 32          // px from work-area edge to arm a zone
  property int pollMs: 16                 // cursor poll while dragging
  // Picker card scales with the work area so it's legible on 1080p and 4K.
  readonly property int pickerWidth: area ? Math.round(Math.min(area.width * 0.20, 760)) : 620
  readonly property int pickerHeight: Math.round(pickerWidth * 0.24)
  property int pickerTopMargin: 12

  // ---------------------------------------------------------------- state
  property bool dragging: false
  property string dragAddress: ""
  property var dragWindow: null           // hyprctl client JSON at drag start
  property var monitors: []               // hyprctl -j monitors
  property var area: null                 // work area of the monitor under cursor
  property string screenName: ""          // monitor name the overlay draws on
  property real cursorX: 0
  property real cursorY: 0
  property string hoverZone: ""           // zone under cursor ("" = none)
  property bool pickerOpen: false
  property string pickerZone: ""          // zone under cursor inside the picker
  property var pickerCells: []
  property int pickerLayout: -1           // picker thumbnail the hovered cell belongs to
  property var previewRect: null          // logical global rect to outline
  readonly property bool overlayVisible: dragging && (previewRect !== null || pickerOpen)

  // Original geometry per address so `restore` can undo a snap.
  property var saved: ({})

  // ---------------------------------------------------------------- hyprctl
  // All compositor access goes through HyprQueue: a fixed number of query
  // processes, a deadline on each, and a short bounded queue of window
  // commands that are discarded once stale. See HyprQueue.qml.
  HyprQueue {
    id: hypr
    onNote: function(message) { root.log(message) }
  }

  // The callback always runs exactly once; it gets null when the query was
  // refused or timed out.
  function hyprJson(cmd, onDone) { hypr.query(cmd, onDone) }

  function dispatch(lua, opts) { hypr.dispatch(lua, opts) }

  // ------------------------------------------------------------- geometry
  function monitorAt(x, y) {
    for (var i = 0; i < monitors.length; i++) {
      var m = monitors[i]
      var s = Number(m.scale) > 0 ? Number(m.scale) : 1
      var w = m.width / s, h = m.height / s
      if (x >= m.x && x < m.x + w && y >= m.y && y < m.y + h) return m
    }
    return monitors.length ? monitors[0] : null
  }

  function pickerBox() {
    if (!area) return null
    return {
      x: area.x + Math.round((area.width - pickerWidth) / 2),
      y: area.y + pickerTopMargin,
      width: pickerWidth,
      height: pickerHeight
    }
  }

  // ---------------------------------------------------------------- drag
  // Arming a drag takes a few queries. Only one arming runs at a time, and a
  // drag-end (or a failed query) cancels it, so repeated drag-starts during a
  // compositor stall add no work and a late answer can't start a ghost drag.
  property bool arming: false
  property int armGeneration: 0

  function beginDrag(addrHint) {
    root.log("drag-start hint=" + addrHint + " dragging=" + dragging + " arming=" + arming)
    if (dragging || arming) return
    closeAssist("drag")
    // A new gesture supersedes any settle/verify retry left over from the
    // previous one; otherwise a stale reapply can land on top of this drag.
    // The generation bump also disarms any verify callback already in flight.
    settle.stop()
    verify.stop()
    settle.generation += 1
    arming = true
    armGeneration += 1
    var gen = armGeneration
    function current() { return gen === root.armGeneration }
    function giveUp(why) {
      if (!current()) return
      root.arming = false
      root.log("drag not armed: " + why)
    }
    hyprJson("cursorpos", function(cur) {
      if (!current()) return
      if (!cur) return giveUp("no cursor position")
      hyprJson("monitors", function(mons) {
        if (!current()) return
        if (!Array.isArray(mons)) return giveUp("no monitors")
        root.monitors = mons
        function arm(hit) {
          if (!current()) return
          if (!hit || !hit.address) return giveUp("no window")
          root.arming = false
          root.dragWindow = hit
          root.dragAddress = String(hit.address)
          root.cursorX = cur.x
          root.cursorY = cur.y
          root.dragging = true
          root.hoverZone = ""
          root.previewRect = null
          root.pickerOpen = false
          root.pickerLayout = -1
          poll.start()
        }
        // The bassnap-drag Hyprland plugin names the dragged window, so any
        // drag (titlebar, Super+drag) is covered without guessing.
        if (addrHint) {
          root.hyprJson("clients", function(clients) {
            if (!current()) return
            if (!Array.isArray(clients)) return giveUp("clients query failed")
            for (var i = 0; i < clients.length; i++)
              if (String(clients[i].address) === addrHint) return arm(clients[i])
            giveUp("no client " + addrHint)
          })
          return
        }
        // Keybind path: Hyprland raw-focuses the grabbed window when its own
        // drag bind fires on the same press, so the active window IS the one
        // being dragged. Don't hit-test the client list: overlapping floating
        // windows make that guess wrong.
        root.hyprJson("activewindow", arm)
      })
    })
  }

  property bool cursorQueryPending: false
  function tick() {
    if (!dragging || cursorQueryPending) return
    cursorQueryPending = true
    hyprJson("cursorpos", function(cur) {
      root.cursorQueryPending = false
      if (!cur || !root.dragging) return
      root.cursorX = cur.x
      root.cursorY = cur.y
      var mon = root.monitorAt(cur.x, cur.y)
      if (!mon) return
      root.screenName = String(mon.name || "")
      root.area = Snap.workArea(mon)
      if (!root.area) return

      // Picker takes priority while the pointer is inside it.
      var box = root.pickerBox()
      if (root.pickerOpen && box) {
        var cells = Snap.pickerCells(box)
        if (JSON.stringify(cells) !== JSON.stringify(root.pickerCells)) root.pickerCells = cells
        var cell = Snap.pickerCellAt(cells, cur.x, cur.y)
        var z = cell ? cell.zone : null
        root.pickerZone = z || ""
        root.pickerLayout = cell ? cell.layout : -1
        var insideBox = cur.x >= box.x && cur.x < box.x + box.width && cur.y >= box.y && cur.y < box.y + box.height
        if (insideBox) {
          root.previewRect = z ? Snap.snapRect(root.area, z) : null
          root.hoverZone = z || ""
          return
        }
        // Leaving the picker downward closes it; staying near the top keeps it.
        if (cur.y > box.y + box.height + 48) root.pickerOpen = false
      }

      var zone = Snap.zoneFromCursor(root.area, cur.x, cur.y, root.edgeThreshold)
      if (zone === "top") {
        root.pickerOpen = true
        var nextCells = Snap.pickerCells(root.pickerBox())
        if (JSON.stringify(nextCells) !== JSON.stringify(root.pickerCells)) root.pickerCells = nextCells
        root.hoverZone = "maximize"
        root.previewRect = Snap.snapRect(root.area, "maximize")
        return
      }
      root.hoverZone = zone || ""
      root.previewRect = zone ? Snap.snapRect(root.area, zone) : null
    })
  }

  function endDrag() {
    if (arming) {
      // Released before the drag finished arming: cancel it.
      armGeneration += 1
      arming = false
      root.log("drag ended before it armed")
    }
    if (!dragging) return
    poll.stop()
    var zone = pickerOpen && pickerZone ? pickerZone : hoverZone
    var layout = pickerOpen && pickerZone ? pickerLayout : -1
    var addr = dragAddress
    var original = dragWindow
    var a = area
    root.log("release zone=" + zone + " picker=" + pickerOpen + " pickerZone=" + pickerZone + " hover=" + hoverZone + " addr=" + addr)
    dragging = false
    pickerOpen = false
    previewRect = null
    hoverZone = ""
    pickerZone = ""
    if (!zone || !addr || !a) return
    // Hyprland's own drag-end runs on the same button release and re-places
    // the window (floats a tiled one at the cursor). Apply after that has
    // landed, otherwise its drop overwrites ours. Retry once in case the
    // compositor's release lands later than ours.
    settle.zone = zone
    settle.addr = addr
    settle.original = original
    settle.area = a
    settle.layout = layout
    settle.attempts = 0
    settle.generation += 1
    settle.restart()
  }

  Timer {
    id: settle
    interval: 60
    property string zone: ""
    property string addr: ""
    property var original: null
    property var area: null
    property int layout: -1
    property int attempts: 0
    property int generation: 0
    property var target: null     // where the window itself must land (zone minus decorations)
    onTriggered: {
      root.area = settle.area
      settle.target = null
      root.reapplying = settle.attempts > 0
      root.applySnap(settle.addr, settle.zone, settle.original, settle.layout)
      root.reapplying = false
      settle.attempts += 1
      // Verify: if the window didn't land, apply once more a beat later.
      verify.restart()
    }
  }

  Timer {
    id: verify
    interval: 120
    onTriggered: {
      var r = settle.target
      if (!r) return
      var gen = settle.generation
      root.hyprJson("clients", function(clients) {
        if (gen !== settle.generation) return   // superseded by a newer gesture
        if (!Array.isArray(clients)) return
        for (var i = 0; i < clients.length; i++) {
          var c = clients[i]
          if (String(c.address) !== settle.addr) continue
          var ok = c.floating && Math.abs(c.at[0] - r.x) <= 3 && Math.abs(c.at[1] - r.y) <= 3
            && Math.abs(c.size[0] - r.width) <= 3 && Math.abs(c.size[1] - r.height) <= 3
          if (!ok && settle.attempts < 3) {
            root.log("reapplying " + settle.zone + " (attempt " + (settle.attempts + 1) + ") got", JSON.stringify([c.at, c.size, c.floating]))
            settle.restart()
          }
          return
        }
      })
    }
  }

  Timer { id: poll; interval: root.pollMs; repeat: true; onTriggered: root.tick() }

  // ---------------------------------------------------------------- apply
  function remember(addr, win) {
    if (!win || saved[addr]) return
    var next = ({})
    for (var k in saved) next[k] = saved[k]
    next[addr] = { floating: !!win.floating, at: win.at, size: win.size }
    saved = next
  }

  // Decorations (titlebar, border) sit OUTSIDE the window's own geometry, so a
  // window placed at the zone's top edge has its titlebar pushed off screen.
  // `hyprctl snapdeco` (from hypr-plugin/bassnap-drag.cpp) reports each window's
  // [left, top, right, bottom] decoration size; shrink the zone by that much.
  // Without the Hyprland plugin the query fails and the zone is used as is.
  function withDecorations(addr, r, onDone) {
    hyprJson("snapdeco", function(all) {
      var e = all && all[addr]
      if (!Array.isArray(e) || e.length !== 4) return onDone(r)
      onDone(Snap.insetRect(r, e))
    })
  }

  property bool reapplying: false
  function applySnap(addr, zone, original, layout) {
    if (!reapplying) closeAssist("snap")
    if (!area) { root.log("applySnap no area"); return }
    var zr = Snap.snapRect(area, zone)
    if (!zr) { root.log("applySnap bad zone " + zone); return }
    remember(addr, original)
    withDecorations(addr, zr, function(r) {
      root.log("apply " + zone + " -> " + JSON.stringify(r) + " on " + addr)
      settle.target = r
      var w = '"address:0x' + addr.replace(/^0x/, "") + '"'
      root.dispatch(
        'dispatch hl.dsp.window.float({ action = "enable", window = ' + w + ' }); ' +
        'dispatch hl.dsp.window.resize({ x = ' + r.width + ', y = ' + r.height + ', window = ' + w + ' }); ' +
        'dispatch hl.dsp.window.move({ x = ' + r.x + ', y = ' + r.y + ', window = ' + w + ' }); ' +
        'dispatch hl.dsp.focus({ window = ' + w + ' })',
        { key: "win:" + addr }
      )
      // Offer the rest of the layout to the other windows once this one has
      // landed. A reapply restarts the wait.
      if (root.reapplying) return
      assistDelay.pending = { addr: addr, zone: zone, layout: layout === undefined ? -1 : layout,
                              area: root.area, screenName: root.screenName }
      assistDelay.restart()
    })
  }

  // --------------------------------------------------------- snap assist
  // After a snap, every still-empty zone of that layout is offered to the
  // other windows on the workspace: the next empty zone shows them as tiles.
  // Click a tile and that window snaps there; click anywhere else (or press
  // Escape) and the assist goes away. Nothing moves unless a tile is clicked.
  property bool assistEnabled: true
  property var assist: null         // { screenName, area, zones: [{zone, rect}], candidates: [...] }
  property int assistGeneration: 0
  property string assistHover: ""
  // What is drawn. Follows `assist`, but keeps the last one while it fades
  // out. The tiles live in a ListModel so a pick removes one row and the rest
  // glide to their new places instead of being rebuilt.
  property var assistView: null        // { screenName, area, zones }
  property var assistAllZones: []      // every zone offered when it opened
  property bool assistFresh: false
  property bool assistGlide: false     // zone and tiles glide only between picks
  readonly property int assistMs: 280
  ListModel { id: assistModel }
  onAssistChanged: {
    if (!assist) return
    assistView = { screenName: assist.screenName, area: assist.area, zones: assist.zones }
    if (assistFresh) {
      assistFresh = false
      assistAllZones = assist.zones
      assistModel.clear()
      for (var i = 0; i < assist.candidates.length; i++) {
        var c = assist.candidates[i]
        assistModel.append({ address: c.address, title: c.title, appClass: c.class })
      }
      return
    }
    var keep = ({})
    for (var k = 0; k < assist.candidates.length; k++) keep[assist.candidates[k].address] = true
    for (var r = assistModel.count - 1; r >= 0; r--) if (!keep[assistModel.get(r).address]) assistModel.remove(r)
  }
  function assistDropRow(address) {
    for (var r = assistModel.count - 1; r >= 0; r--) if (assistModel.get(r).address === address) assistModel.remove(r)
  }
  readonly property var assistTiles: {
    if (!assistView) return []
    var a = assistView.area
    return Snap.assistGrid(assistView.zones[0].rect, assistModel.count, {
      pad: Math.round(a.height * 0.035), gap: Math.round(a.height * 0.014),
      ratio: 0.68, maxWidth: Math.round(a.width * 0.17)
    })
  }

  Timer {
    id: assistDelay
    interval: 90
    property var pending: null
    onTriggered: { var p = pending; pending = null; if (p) root.openAssist(p) }
  }

  function openAssist(p) {
    if (!assistEnabled || dragging || arming) return
    assistGeneration += 1
    var gen = assistGeneration
    hyprJson("clients", function(clients) {
      if (gen !== root.assistGeneration || !Array.isArray(clients)) return
      var ws = null
      for (var i = 0; i < clients.length; i++)
        if (String(clients[i].address) === p.addr && clients[i].workspace) ws = String(clients[i].workspace.name)
      if (ws === null) return
      root.hyprJson("snapdeco", function(deco) {
        if (gen !== root.assistGeneration || root.dragging || root.arming) return
        var plan = Snap.assistPlan(p.area, p.zone, p.layout, p.addr, clients, ws, deco || {}, [0, 0, 0, 0])
        if (!plan) return
        root.assistHover = ""
        root.assistGlide = false
        root.assistFresh = true
        root.assist = { screenName: p.screenName, area: p.area, zones: plan.zones, candidates: plan.candidates.slice(0, 16) }
        root.log("assist: " + plan.zones.length + " zone(s), " + plan.candidates.length + " window(s)")
      })
    })
  }

  // Hover another offered zone and the choices move there: the pointer picks
  // which zone is being filled. A short dwell keeps a pass-through from
  // dragging the tiles along.
  Timer { id: assistDwell; interval: 70; property string zone: ""; onTriggered: root.focusAssist(zone) }

  function assistPointer(x, y) {
    if (!assist) return
    var z = Snap.zoneAt(assist.zones, x, y)
    if (!z || z === assist.zones[0].zone) { assistDwell.stop(); return }
    if (assistDwell.running && assistDwell.zone === z) return
    assistDwell.zone = z
    assistDwell.restart()
  }

  function focusAssist(zone) {
    var a = assist
    if (!a || a.zones[0].zone === zone) return false
    var front = null, rest = []
    for (var i = 0; i < a.zones.length; i++) {
      if (a.zones[i].zone === zone) front = a.zones[i]
      else rest.push(a.zones[i])
    }
    if (!front) return false
    assistHover = ""
    assistGlide = true
    assist = { screenName: a.screenName, area: a.area, zones: [front].concat(rest), candidates: a.candidates }
    root.log("assist focus " + zone)
    return true
  }

  function closeAssist(why) {
    assistDwell.stop()
    assistDelay.stop()
    assistDelay.pending = null
    assistGeneration += 1
    if (!assist) return
    assist = null
    assistHover = ""
    root.log("assist closed: " + why)
  }

  function pickAssist(address) {
    var a = assist
    if (!a) return false
    var picked = null, rest = []
    for (var i = 0; i < a.candidates.length; i++) {
      if (a.candidates[i].address === address) picked = a.candidates[i]
      else rest.push(a.candidates[i])
    }
    if (!picked) return false
    var zone = a.zones[0]
    var from = null
    for (var t = 0; t < a.candidates.length; t++) if (a.candidates[t].address === address) from = assistTiles[t]
    if (from) ghost.fly(from, zone.rect)
    remember(address, picked)
    root.log("assist pick " + address + " -> " + zone.zone)
    withDecorations(address, zone.rect, function(r) {
      var w = '"address:0x' + address.replace(/^0x/, "") + '"'
      root.dispatch(
        'dispatch hl.dsp.window.float({ action = "enable", window = ' + w + ' }); ' +
        'dispatch hl.dsp.window.resize({ x = ' + r.width + ', y = ' + r.height + ', window = ' + w + ' }); ' +
        'dispatch hl.dsp.window.move({ x = ' + r.x + ', y = ' + r.y + ', window = ' + w + ' }); ' +
        'dispatch hl.dsp.window.alter_zorder({ mode = "top", window = ' + w + ' }); ' +
        'dispatch hl.dsp.focus({ window = ' + w + ' })',
        { key: "win:" + address }
      )
    })
    var zones = a.zones.slice(1)
    assistHover = ""
    assistGlide = true
    assistDropRow(address)
    if (zones.length && rest.length) assist = { screenName: a.screenName, area: a.area, zones: zones, candidates: rest }
    else { assist = null; root.log("assist done") }
    return true
  }

  // A candidate closed while the assist is showing.
  function assistForget(address) {
    var a = assist
    if (!a) return
    var rest = a.candidates.filter(function(c) { return c.address !== address })
    if (rest.length === a.candidates.length) return
    if (!rest.length) return closeAssist("no windows left")
    assist = { screenName: a.screenName, area: a.area, zones: a.zones, candidates: rest }
  }

  function toplevelFor(address) {
    var want = String(address).replace(/^0x/, "").toLowerCase()
    var list = Hyprland.toplevels ? Hyprland.toplevels.values : []
    for (var i = 0; i < list.length; i++)
      if (String(list[i].address).replace(/^0x/, "").toLowerCase() === want) return list[i].wayland || null
    return null
  }

  function iconFor(appClass) {
    var entry = appClass ? DesktopEntries.heuristicLookup(appClass) : null
    var path = entry && entry.icon ? Quickshell.iconPath(entry.icon, true) : ""
    return path || Quickshell.iconPath("application-x-executable", true)
  }

  // Keyboard snaps and restores run one at a time: a held key or a stalled
  // compositor can't stack them up.
  property bool keyBusy: false

  function snapActive(zone) {
    if (keyBusy) return
    keyBusy = true
    hyprJson("activewindow", function(win) {
      if (!win || !win.address) { root.keyBusy = false; return }
      hyprJson("monitors", function(mons) {
        root.keyBusy = false
        if (!Array.isArray(mons)) return
        root.monitors = mons
        var mon = null
        for (var i = 0; i < mons.length; i++) if (mons[i].id === win.monitor) mon = mons[i]
        if (!mon) return
        root.area = Snap.workArea(mon)
        root.screenName = String(mon.name || "")
        root.applySnap(String(win.address), zone, win, -1)
      })
    })
  }

  function restoreActive() {
    closeAssist("restore")
    if (keyBusy) return
    keyBusy = true
    hyprJson("activewindow", function(win) {
      root.keyBusy = false
      if (!win || !win.address) return
      var addr = String(win.address)
      var s = root.saved[addr]
      if (!s) return
      var w = '"address:0x' + addr.replace(/^0x/, "") + '"'
      if (s.floating) {
        root.dispatch(
          'dispatch hl.dsp.window.float({ action = "enable", window = ' + w + ' }); ' +
          'dispatch hl.dsp.window.resize({ x = ' + s.size[0] + ', y = ' + s.size[1] + ', window = ' + w + ' }); ' +
          'dispatch hl.dsp.window.move({ x = ' + s.at[0] + ', y = ' + s.at[1] + ', window = ' + w + ' })',
          { key: "win:" + addr }
        )
      } else {
        root.dispatch('dispatch hl.dsp.window.float({ action = "disable", window = ' + w + ' })', { key: "win:" + addr })
      }
      var next = ({})
      for (var k in root.saved) if (k !== addr) next[k] = root.saved[k]
      root.saved = next
    })
  }

  // -------------------------------------------------------- show desktop
  // Super+click on bare desktop: every window on that monitor's workspace
  // flies off past its nearest screen edge (Hyprland animates the move).
  // Super+click the desktop again, or call `desktop` again: they fly back to
  // exactly where they were. Nothing else brings them back: focus changes
  // (plain clicks on the desktop, Alt+Tab, apps raising themselves) are
  // ignored on purpose. Tiled windows are floated for the trip and re-tiled
  // on return.
  property var hiddenByWs: ({})     // workspace id -> { focus, wins: [{address, at, size, floating}] }
  property bool desktopBusy: false

  function layerRects(layers) {
    var out = []
    for (var mon in layers) {
      var lv = layers[mon] && layers[mon].levels
      for (var k in lv) {
        if (String(k) === "0") continue                       // wallpaper
        for (var i = 0; i < lv[k].length; i++) {
          var l = lv[k][i]
          var ns = String(l.namespace || "")
          if (ns === "bassnap" || ns.indexOf("notification") >= 0) continue   // click-through overlays
          out.push({ x: l.x, y: l.y, width: l.w, height: l.h })
        }
      }
    }
    return out
  }

  function setHidden(ws, entry) {
    var next = ({})
    for (var k in hiddenByWs) if (k !== String(ws)) next[k] = hiddenByWs[k]
    if (entry) next[String(ws)] = entry
    hiddenByWs = next
  }

  function desktopClick(x, y, force) {
    if (desktopBusy) return
    closeAssist("show desktop")
    desktopBusy = true
    hyprJson("monitors", function(mons) {
      if (!Array.isArray(mons)) { root.desktopBusy = false; return }
      root.monitors = mons
      var mon = root.monitorAt(x, y)
      if (!mon || !mon.activeWorkspace) { root.desktopBusy = false; return }
      var ws = String(mon.activeWorkspace.id)
      var area = Snap.workArea(mon)
      root.hyprJson("clients", function(clients) {
        if (!Array.isArray(clients)) { root.desktopBusy = false; return }
        var onWs = clients.filter(function(c) {
          return c.mapped && !c.hidden && c.workspace && String(c.workspace.id) === ws && !c.pinned
        })
        root.hyprJson("layers", function(layers) {
          root.hyprJson("snapdeco", function(deco) {
            var fallback = [0, 40, 0, 0]     // Omarchy titlebar when the add-on isn't loaded
            var onDesk = force || Snap.isDesktopAt(area, onWs, root.layerRects(layers || {}), deco || {}, x, y, fallback)
            root.log("desktop-click ws=" + ws + " at " + Math.round(x) + "," + Math.round(y) + " desktop=" + onDesk + " hidden=" + !!root.hiddenByWs[ws])
            if (onDesk) {
              if (root.hiddenByWs[ws]) root.bringBack(ws)
              else root.flyOff(ws, mon, mons, onWs)
            }
            root.desktopBusy = false
          })
        })
      })
    })
  }

  function flyOff(ws, mon, mons, wins) {
    if (!wins.length) return
    var s = Number(mon.scale) > 0 ? Number(mon.scale) : 1
    var screen = { x: mon.x, y: mon.y, width: Math.round(mon.width / s), height: Math.round(mon.height / s) }
    var bounds = Snap.unionRect(mons.map(function(m) {
      var ms = Number(m.scale) > 0 ? Number(m.scale) : 1
      return { x: m.x, y: m.y, width: Math.round(m.width / ms), height: Math.round(m.height / ms) }
    }))
    hyprJson("activewindow", function(active) {
      var keep = []
      var cmds = []
      for (var i = 0; i < wins.length; i++) {
        var c = wins[i]
        if (c.fullscreen) continue
        keep.push({ address: String(c.address), at: c.at, size: c.size, floating: !!c.floating })
        var t = Snap.flyAway({ x: c.at[0], y: c.at[1], width: c.size[0], height: c.size[1] }, screen, bounds, 120)
        var w = '"address:0x' + String(c.address).replace(/^0x/, "") + '"'
        if (!c.floating) {
          cmds.push('dispatch hl.dsp.window.float({ action = "enable", window = ' + w + ' })')
          cmds.push('dispatch hl.dsp.window.resize({ x = ' + c.size[0] + ', y = ' + c.size[1] + ', window = ' + w + ' })')
          cmds.push('dispatch hl.dsp.window.move({ x = ' + c.at[0] + ', y = ' + c.at[1] + ', window = ' + w + ' })')
        }
        cmds.push('dispatch hl.dsp.window.move({ x = ' + Math.round(t.x) + ', y = ' + Math.round(t.y) + ', window = ' + w + ' })')
      }
      if (!keep.length) return
      root.setHidden(ws, { focus: active && active.address ? String(active.address) : "", wins: keep })
      root.log("fly off " + keep.length + " windows on ws " + ws)
      // If the command is discarded unrun, the windows never left: forget them.
      root.dispatch(cmds.join("; "), { onDropped: function() { root.setHidden(ws, null) } })
    })
  }

  function bringBack(ws) {
    var entry = hiddenByWs[String(ws)]
    if (!entry) return
    setHidden(ws, null)
    hyprJson("clients", function(clients) {
      // No answer from the compositor: the windows are still away, so keep
      // their positions for the next try instead of forgetting them.
      if (!Array.isArray(clients)) { root.setHidden(ws, entry); root.log("bring back: no client list, kept"); return }
      var alive = ({})
      for (var i = 0; i < clients.length; i++) alive[String(clients[i].address)] = true
      var cmds = []
      for (var j = 0; j < entry.wins.length; j++) {
        var s = entry.wins[j]
        if (!alive[s.address]) continue                        // closed while away
        var w = '"address:0x' + s.address.replace(/^0x/, "") + '"'
        cmds.push('dispatch hl.dsp.window.move({ x = ' + s.at[0] + ', y = ' + s.at[1] + ', window = ' + w + ' })')
        if (!s.floating) cmds.push('dispatch hl.dsp.window.float({ action = "disable", window = ' + w + ' })')
      }
      if (entry.focus && alive[entry.focus])
        cmds.push('dispatch hl.dsp.focus({ window = "address:0x' + entry.focus.replace(/^0x/, "") + '" })')
      root.log("bring back " + entry.wins.length + " windows on ws " + ws)
      // If the command is discarded unrun, the windows are still away: keep
      // their positions so the next Super+click / Super+D can bring them back.
      if (cmds.length) root.dispatch(cmds.join("; "), { onDropped: function() { root.setHidden(ws, entry) } })
    })
  }

  // ------------------------------------------------------------ socket2
  // socat line-buffered on a unix socket; setpriv pdeathsig so the reader
  // dies with the shell instead of lingering across restarts.
  Process {
    id: events
    command: ["setpriv", "--pdeathsig", "TERM", "socat", "-u",
      "UNIX-CONNECT:" + Quickshell.env("XDG_RUNTIME_DIR") + "/hypr/" + Quickshell.env("HYPRLAND_INSTANCE_SIGNATURE") + "/.socket2.sock",
      "STDOUT"]
    running: true
    stdout: SplitParser {
      onRead: function(line) {
        var ev = Snap.parseEvent(line)
        if (!ev) return
        if (ev.name === "custom") {
          var click = Snap.parseDesktopClick(ev.data)
          if (click) return root.desktopClick(click.x, click.y, false)
          var drag = Snap.parseDrag(ev.data)
          if (!drag) return
          if (drag.phase === "start") root.beginDrag(drag.address)
          else root.endDrag()
        } else if (ev.name === "closewindow") {
          if (root.dragging && ev.data === root.dragAddress.replace(/^0x/, "")) root.endDrag()
          root.assistForget("0x" + ev.data)
        }
      }
    }
    onExited: eventsRestart.restart()
  }
  Timer { id: eventsRestart; interval: 1000; onTriggered: events.running = true }

  // ------------------------------------------------------------------ IPC
  // `omarchy-shell mrbass.bassnap <method> [arg]` lands here.
  IpcHandler {
    target: "mrbass.bassnap"
    function snap(zone: string): string { root.snapActive(zone); return "ok" }
    function restore(): string { root.restoreActive(); return "ok" }
    function state(): string {
      return JSON.stringify({ dragging: root.dragging, arming: root.arming, zone: root.hoverZone, picker: root.pickerOpen,
                              assist: root.assist ? { zone: root.assist.zones[0].zone, rect: root.assist.zones[0].rect,
                                zones: root.assist.zones.map(function(z) { return z.zone }),
                                candidates: root.assist.candidates.map(function(c) { return { address: c.address, title: c.title } }),
                                tiles: root.assistTiles } : null,
                              saved: Object.keys(root.saved), hypr: hypr.stats(), trace: root.trace })
    }
    // Snap assist: pick a window for the offered zone, or dismiss it.
    function assistPick(address: string): string { return root.pickAssist(address) ? "ok" : "none" }
    function assistFocus(zone: string): string { return root.focusAssist(zone) ? "ok" : "none" }
    function assistDismiss(): string { root.closeAssist("ipc"); return "ok" }
    function picker(): string {
      return JSON.stringify({ width: root.pickerWidth, height: root.pickerHeight, top: root.pickerTopMargin })
    }
    function ping(): string { return "ok" }
    // Show desktop on the monitor under the pointer, without the click check
    // (for a keyboard bind). Same toggle as Super+click on the desktop.
    function desktop(): string {
      root.hyprJson("cursorpos", function(cur) { if (cur) root.desktopClick(cur.x, cur.y, true) })
      return "ok"
    }
    function peek(): string { return JSON.stringify(root.hiddenByWs) }
  }
  property var trace: []
  function log(m) { trace.push(m); if (trace.length > 30) trace.shift(); trace = trace.slice() }

  // -------------------------------------------------------------- overlay
  // One transparent, click-through, full-screen surface per monitor. Only the
  // one whose output is under the cursor draws; the others stay empty.
  Variants {
    model: Quickshell.screens
    PanelWindow {
      id: panel
      required property var modelData
      screen: modelData
      readonly property bool mine: root.overlayVisible && String(modelData.name) === root.screenName
      visible: mine || outline.opacity > 0.001 || card.opacity > 0.001
      anchors { top: true; bottom: true; left: true; right: true }
      color: "transparent"
      exclusionMode: ExclusionMode.Ignore
      WlrLayershell.namespace: "bassnap"
      WlrLayershell.layer: WlrLayer.Overlay
      WlrLayershell.keyboardFocus: WlrKeyboardFocus.None
      mask: Region {}   // visual only — never intercept the drag

      // Global logical coords -> this surface's local coords.
      readonly property real ox: modelData.x
      readonly property real oy: modelData.y

      // Snap outline. A dim wash plus a heavy bordered frame — 16 % accent over
      // a dark theme is invisible, so the fill is stronger and the frame reads
      // on its own.
      Rectangle {
        id: outline
        property var retainedRect: ({ x: 0, y: 0, width: 0, height: 0 })
        property string retainedLabel: ""
        Connections {
          target: root
          function onPreviewRectChanged() {
            if (root.previewRect) {
              outline.retainedRect = root.previewRect
              outline.retainedLabel = root.hoverZone.replace(/-/g, " ")
            }
          }
        }
        opacity: panel.mine && root.previewRect !== null ? 1 : 0
        visible: opacity > 0.001
        Behavior on opacity { NumberAnimation { duration: 150; easing.type: Easing.OutCubic } }
        x: retainedRect.x - panel.ox + 6
        y: retainedRect.y - panel.oy + 6
        width: Math.max(0, retainedRect.width - 12)
        height: Math.max(0, retainedRect.height - 12)
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.accent, 0.20)
        border.color: Commons.Color.accent
        border.width: 2
        Behavior on x { NumberAnimation { duration: 220; easing.type: Easing.OutQuart } }
        Behavior on y { NumberAnimation { duration: 220; easing.type: Easing.OutQuart } }
        Behavior on width { NumberAnimation { duration: 220; easing.type: Easing.OutQuart } }
        Behavior on height { NumberAnimation { duration: 220; easing.type: Easing.OutQuart } }

        // Inner light line so the frame separates from windows of the same hue.
        Rectangle {
          anchors.fill: parent
          anchors.margins: 6
          radius: Math.max(0, parent.radius - 6)
          color: "transparent"
          border.color: Util.alpha(Commons.Color.foreground, 0.18)
          border.width: 2
        }

        // Zone label, centered — tells you exactly where it will land.
        Rectangle {
          anchors.centerIn: parent
          width: label.implicitWidth + Style.space(40)
          height: label.implicitHeight + Style.space(24)
          radius: Style.cornerRadius
          color: Util.alpha(Commons.Color.background, 0.92)
          border.color: Commons.Color.accent
          border.width: 2
          Text {
            id: label
            anchors.centerIn: parent
            text: (({ "left": "←", "right": "→", "top": "↑", "bottom": "↓",
              "top left": "↖", "top right": "↗", "bottom left": "↙", "bottom right": "↘",
              "left third": "←", "right third": "→", "center third": "↔",
              "left two thirds": "←", "right two thirds": "→", "maximize": "⛶", "center": "↔" })[outline.retainedLabel] || "↔") + "  " + outline.retainedLabel
            color: Commons.Color.foreground
            font.family: Style.font.family
            font.pixelSize: Style.font.title
            font.weight: Font.DemiBold
          }
        }
      }

      // Layout picker card
      Rectangle {
        id: card
        visible: opacity > 0.001
        readonly property var box: root.pickerBox()
        x: box ? box.x - panel.ox : 0
        y: box ? box.y - panel.oy : 0
        width: box ? box.width : 0
        height: box ? box.height : 0
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.popups.background, 0.97)
        border.color: Commons.Color.popups.border
        border.width: 1
        opacity: panel.mine && root.pickerOpen ? 1 : 0
        transform: Translate { y: (1 - card.opacity) * -10 }
        Behavior on opacity { NumberAnimation { duration: 220; easing.type: Easing.OutQuart } }

        // Compact picker: thumbnails only; the destination label stays in the outline.

        Repeater {
          model: root.pickerCells
          Rectangle {
            required property var modelData
            readonly property bool hot: root.pickerZone === modelData.zone
            x: modelData.x - (card.box ? card.box.x : 0)
            y: modelData.y - (card.box ? card.box.y : 0)
            width: modelData.width
            height: modelData.height
            radius: Math.max(2, Style.cornerRadius / 2)
            color: hot ? Commons.Color.accent : Util.alpha(Commons.Color.popups.text, 0.18)
            border.color: hot ? Commons.Color.foreground : Util.alpha(Commons.Color.popups.text, 0.55)
            border.width: hot ? 2 : 1
            Behavior on color { ColorAnimation { duration: 140; easing.type: Easing.OutCubic } }
            Behavior on border.color { ColorAnimation { duration: 140 } }

          }
        }
      }
    }
  }

  // ---------------------------------------------------------- snap assist
  // Takes clicks and Escape while it is showing; the snapped window stays
  // fully visible, the zones still on offer are dimmed. Nothing pops: the
  // whole thing fades in once the surface is up and fades out on close, the
  // highlight and the tiles glide to the next zone after a pick, a filled zone
  // fades away under its window, and the picked tile grows into its zone.
  OverlayWindow {
    id: assistWindow
    shown: root.assist !== null || fader.opacity > 0.001
    WlrLayershell.namespace: "bassnap-assist"

    readonly property var wantScreen: {
      var name = root.assistView ? root.assistView.screenName : ""
      for (var i = 0; i < Quickshell.screens.length; i++)
        if (String(Quickshell.screens[i].name) === name) return Quickshell.screens[i]
      return null
    }
    Binding { target: assistWindow; property: "screen"; value: assistWindow.wantScreen; when: !!assistWindow.wantScreen }

    readonly property real ox: screen ? screen.x : 0
    readonly property real oy: screen ? screen.y : 0
    // Start the fade and the tiles only once the surface is really on screen.
    readonly property bool live: root.assist !== null && contentRevealed

    MouseArea {
      anchors.fill: parent
      enabled: root.assist !== null
      hoverEnabled: true
      acceptedButtons: Qt.LeftButton | Qt.RightButton | Qt.MiddleButton
      onPositionChanged: function(mouse) { root.assistPointer(mouse.x + assistWindow.ox, mouse.y + assistWindow.oy) }
      onClicked: root.closeAssist("clicked away")
    }

    Item {
      anchors.fill: parent
      focus: true
      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Escape) { root.closeAssist("escape"); event.accepted = true }
      }
    }

    Item {
      id: fader
      anchors.fill: parent
      opacity: assistWindow.live ? 1 : 0
      Behavior on opacity { NumberAnimation { duration: assistWindow.live ? 240 : 200; easing.type: Easing.OutCubic } }
      onOpacityChanged: if (opacity === 0 && root.assist === null) { assistModel.clear(); root.assistView = null }

      // Every zone that was on offer. One fades away as its window arrives.
      Repeater {
        model: root.assistAllZones
        Rectangle {
          required property var modelData
          readonly property bool open: {
            var z = root.assistView ? root.assistView.zones : []
            for (var i = 0; i < z.length; i++) if (z[i].zone === modelData.zone) return true
            return false
          }
          x: modelData.rect.x - assistWindow.ox + 6
          y: modelData.rect.y - assistWindow.oy + 6
          width: Math.max(0, modelData.rect.width - 12)
          height: Math.max(0, modelData.rect.height - 12)
          radius: Style.cornerRadius
          color: Util.alpha(Commons.Color.background, 0.62)
          border.color: Util.alpha(Commons.Color.foreground, 0.35)
          border.width: 2
          opacity: open ? 1 : 0
          Behavior on opacity { NumberAnimation { duration: root.assistMs; easing.type: Easing.OutCubic } }
        }
      }

      // Highlight on the zone being filled now. Glides to the next zone.
      Rectangle {
        id: currentZone
        readonly property var rect: root.assistView ? root.assistView.zones[0].rect : ({ x: 0, y: 0, width: 0, height: 0 })
        x: rect.x - assistWindow.ox + 6
        y: rect.y - assistWindow.oy + 6
        width: Math.max(0, rect.width - 12)
        height: Math.max(0, rect.height - 12)
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.background, 0.72)
        border.color: Commons.Color.accent
        border.width: 2
        Behavior on x { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
        Behavior on y { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
        Behavior on width { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
        Behavior on height { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
      }

      // The open windows, as tiles inside the zone being filled.
      Repeater {
        model: assistModel
        Rectangle {
          id: tile
          required property string address
          required property string title
          required property string appClass
          required property int index
          readonly property var box: root.assistTiles[index] || ({ x: 0, y: 0, width: 0, height: 0 })
          readonly property bool hot: root.assistHover === address
          readonly property int headerHeight: Math.max(Style.space(26), Math.round(height * 0.13))
          property real enter: 0                       // 0 -> 1 as the tile rises in
          property real lift: hot ? 1 : 0              // 0 -> 1 under the pointer
          Behavior on lift { NumberAnimation { duration: 160; easing.type: Easing.OutCubic } }
          SequentialAnimation {
            running: assistWindow.live
            PauseAnimation { duration: 40 + Math.min(tile.index * 30, 240) }
            NumberAnimation { target: tile; property: "enter"; to: 1; duration: 260; easing.type: Easing.OutQuart }
          }
          x: box.x - assistWindow.ox
          y: box.y - assistWindow.oy
          width: box.width
          height: box.height
          Behavior on x { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
          Behavior on y { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
          Behavior on width { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
          Behavior on height { enabled: root.assistGlide; NumberAnimation { duration: root.assistMs; easing.type: Easing.OutQuart } }
          transform: Translate { y: (1 - tile.enter) * 18 }
          opacity: enter
          scale: (0.95 + 0.05 * enter) * (1 + 0.025 * lift)
          radius: Style.cornerRadius
          color: hot ? Util.alpha(Commons.Color.accent, 0.22) : Util.alpha(Commons.Color.popups.background, 0.97)
          border.color: hot ? Commons.Color.accent : Commons.Color.popups.border
          border.width: hot ? 2 : 1
          Behavior on color { ColorAnimation { duration: 160; easing.type: Easing.OutCubic } }
          Behavior on border.color { ColorAnimation { duration: 160 } }

          Image {
            id: appIcon
            x: Style.space(10)
            y: Math.round((tile.headerHeight - height) / 2) + 2
            width: Math.round(tile.headerHeight * 0.62)
            height: width
            sourceSize.width: width
            sourceSize.height: height
            source: root.iconFor(tile.appClass)
            asynchronous: true
          }
          Text {
            anchors.left: appIcon.right
            anchors.leftMargin: Style.space(8)
            anchors.right: parent.right
            anchors.rightMargin: Style.space(10)
            anchors.verticalCenter: appIcon.verticalCenter
            text: tile.title
            textFormat: Text.PlainText
            elide: Text.ElideRight
            maximumLineCount: 1
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: Math.max(10, Math.min(Style.font.title, Math.round(tile.headerHeight * 0.42)))
          }

          // Picture of the window, kept to its own shape. A still, taken as the
          // tile appears: cheap, so many tiles cost nothing while they sit there.
          Item {
            id: shotArea
            x: Style.space(10)
            y: tile.headerHeight + 4
            width: tile.width - Style.space(20)
            height: tile.height - y - Style.space(10)
            Rectangle {
              visible: shot.hasContent
              anchors.fill: shot
              anchors.margins: -1
              color: "transparent"
              border.color: Util.alpha(Commons.Color.popups.text, 0.35)
              border.width: 1
              z: 1
            }
            ScreencopyView {
              id: shot
              anchors.centerIn: parent
              captureSource: root.toplevelFor(tile.address)
              paintCursor: false
              constraintSize: Qt.size(shotArea.width, shotArea.height)
              opacity: hasContent ? 1 : 0
              Behavior on opacity { NumberAnimation { duration: 200; easing.type: Easing.OutCubic } }
            }
            // No picture available: show the app icon large instead.
            Image {
              anchors.centerIn: parent
              visible: !shot.hasContent
              width: Math.round(Math.min(shotArea.width, shotArea.height) * 0.45)
              height: width
              sourceSize.width: width
              sourceSize.height: height
              source: appIcon.source
              asynchronous: true
            }
          }

          MouseArea {
            anchors.fill: parent
            enabled: root.assist !== null
            hoverEnabled: true
            acceptedButtons: Qt.LeftButton
            cursorShape: Qt.PointingHandCursor
            onEntered: { assistDwell.stop(); root.assistHover = tile.address }
            onExited: if (root.assistHover === tile.address) root.assistHover = ""
            onClicked: root.pickAssist(tile.address)
          }
        }
      }

      // The picked tile grows into its zone and fades as the window arrives.
      Rectangle {
        id: ghost
        property real tx: 0
        property real ty: 0
        property real tw: 0
        property real th: 0
        visible: opacity > 0.001
        opacity: 0
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.accent, 0.20)
        border.color: Commons.Color.accent
        border.width: 2
        function fly(from, to) {
          fly_.stop()
          x = from.x - assistWindow.ox; y = from.y - assistWindow.oy; width = from.width; height = from.height
          tx = to.x - assistWindow.ox + 6; ty = to.y - assistWindow.oy + 6
          tw = Math.max(0, to.width - 12); th = Math.max(0, to.height - 12)
          opacity = 0.95
          fly_.start()
        }
        ParallelAnimation {
          id: fly_
          NumberAnimation { target: ghost; property: "x"; to: ghost.tx; duration: root.assistMs; easing.type: Easing.OutQuart }
          NumberAnimation { target: ghost; property: "y"; to: ghost.ty; duration: root.assistMs; easing.type: Easing.OutQuart }
          NumberAnimation { target: ghost; property: "width"; to: ghost.tw; duration: root.assistMs; easing.type: Easing.OutQuart }
          NumberAnimation { target: ghost; property: "height"; to: ghost.th; duration: root.assistMs; easing.type: Easing.OutQuart }
          NumberAnimation { target: ghost; property: "opacity"; to: 0; duration: root.assistMs + 60; easing.type: Easing.InQuad }
        }
      }
    }
  }
}
