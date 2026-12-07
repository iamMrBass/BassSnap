import QtQuick
import Quickshell.Io

// Bounded, deadline-guarded access to hyprctl.
//
// Everything BassSnap asks of the compositor goes through here, so a stalled
// Hyprland can never make the plugin pile up work:
//
//   queries   at most `maxQueries` hyprctl processes exist, ever. Each one is
//             killed after `queryDeadlineMs`. A request that finds no free slot
//             is refused. Either way the callback still runs, exactly once,
//             with null, so callers always unwind.
//   commands  window commands run one batch at a time. At most `maxQueued`
//             wait; a newer batch for the same `key` replaces the older one;
//             the oldest is dropped when the queue is full. A batch older than
//             `commandTtlMs` when its turn comes is discarded instead of run,
//             so nothing stale lands when the compositor recovers. The running
//             batch is killed after `commandDeadlineMs`.
Item {
  id: hq

  property string bin: "hyprctl"
  property int maxQueries: 6
  property int queryDeadlineMs: 1500
  property int maxQueued: 8
  property int commandDeadlineMs: 2000
  property int commandTtlMs: 1500

  // Diagnostics (shown by `omarchy-shell mrbass.bassnap state`).
  property int created: 0          // query processes that exist (<= maxQueries)
  property int queries: 0
  property int refused: 0          // no free slot
  property int timedOut: 0         // query killed at its deadline
  property int batches: 0
  property int dropped: 0          // commands discarded (stale, superseded, queue full, timed out)
  signal note(string message)

  function stats() {
    return { processes: created, idle: idle.length, queued: queue.length, queries: queries, refused: refused,
             timedOut: timedOut, batches: batches, dropped: dropped }
  }

  // ------------------------------------------------------------- queries
  property var idle: []

  function query(cmd, onDone) {
    var p = idle.pop()
    if (!p) {
      if (created >= maxQueries) {
        refused += 1
        note("query " + cmd + " refused: " + maxQueries + " already running")
        if (onDone) Qt.callLater(onDone, null)
        return
      }
      created += 1
      p = queryComponent.createObject(hq)
    }
    queries += 1
    p.start(cmd, onDone)
  }

  Component {
    id: queryComponent
    Process {
      id: q
      property var onDone: null
      property string cmd: ""
      property bool abandoned: false

      function start(c, cb) {
        cmd = c
        onDone = cb
        abandoned = false
        command = [hq.bin, "-j", c]
        deadline.restart()
        running = true
      }

      // Runs the callback at most once.
      function finish(value) {
        var cb = onDone
        onDone = null
        deadline.stop()
        if (cb) cb(value)
      }

      stdout: StdioCollector { id: col; waitForEnd: true }

      onExited: {
        var parsed = null
        if (!abandoned) {
          try { parsed = JSON.parse(col.text || "null") } catch (e) { parsed = null }
        }
        hq.idle.push(q)
        finish(parsed)
      }

      property Timer deadline: Timer {
        interval: hq.queryDeadlineMs
        onTriggered: {
          q.abandoned = true
          hq.timedOut += 1
          hq.note("query " + q.cmd + " timed out after " + hq.queryDeadlineMs + " ms, killed")
          q.finish(null)        // unblock the caller now
          q.running = false     // SIGTERM; the slot frees when the process exits
          q.reap.restart()
        }
      }

      // Still alive a second after SIGTERM: force it.
      property Timer reap: Timer {
        interval: 1000
        onTriggered: if (q.running) q.signal(9)
      }
    }
  }

  // ------------------------------------------------------------ commands
  property var queue: []          // [{ lua, key, at, onDropped }]

  // opts.key        a newer batch with the same key replaces a queued older one
  // opts.onDropped  called with the reason if the batch is discarded unrun
  function dispatch(lua, opts) {
    var o = opts || {}
    var item = { lua: lua, key: o.key || "", at: Date.now(), onDropped: o.onDropped || null }
    if (item.key) {
      for (var i = 0; i < queue.length; i++) {
        if (queue[i].key === item.key) { drop(queue.splice(i, 1)[0], "superseded"); break }
      }
    }
    while (queue.length >= maxQueued) drop(queue.shift(), "queue full")
    queue.push(item)
    pump()
  }

  function drop(item, why) {
    dropped += 1
    note("window command dropped: " + why)
    if (item.onDropped) Qt.callLater(item.onDropped, why)
  }

  // `busy` is ours, not Process.running: that only turns true once the process
  // has really started, so it can't gate a burst of calls in the same tick.
  property bool busy: false

  function pump() {
    if (busy) return
    while (queue.length) {
      var item = queue.shift()
      if (Date.now() - item.at > commandTtlMs) { drop(item, "stale"); continue }
      busy = true
      runner.current = item
      runner.killed = false
      runner.command = [bin, "--batch", item.lua]
      batches += 1
      runnerDeadline.restart()
      runner.running = true
      return
    }
  }

  function finishRun() {
    if (!busy) return
    runnerDeadline.stop()
    runnerReap.stop()
    var item = runner.current
    runner.current = null
    busy = false
    if (runner.killed && item) drop(item, "timed out")
    pump()
  }

  Process {
    id: runner
    property var current: null
    property bool killed: false
    stdout: StdioCollector { waitForEnd: true }
    onExited: hq.finishRun()
  }

  Timer {
    id: runnerDeadline
    interval: hq.commandDeadlineMs
    onTriggered: {
      runner.killed = true
      runner.running = false      // SIGTERM
      runnerReap.restart()
    }
  }

  // The batch ignored SIGTERM, or never started: force it and move on.
  Timer {
    id: runnerReap
    interval: 1000
    onTriggered: {
      if (runner.running) runner.signal(9)
      else hq.finishRun()
    }
  }
}
