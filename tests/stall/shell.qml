import QtQuick
import Quickshell

// Drives HyprQueue against a fake hyprctl that never answers, then one that
// does. Prints one RESULT line; tests/stall/run.sh checks it.
ShellRoot {
  id: t
  property string dir: Quickshell.env("STALL_DIR")
  property int qCalls: 0
  property int qNulls: 0
  property int dDropped: 0
  property var out: ({})

  HyprQueue { id: hq; bin: t.dir + "/hang" }

  Component.onCompleted: {
    for (var i = 0; i < 40; i++) hq.query("clients", function(v) { t.qCalls += 1; if (v === null) t.qNulls += 1 })
    for (var j = 0; j < 30; j++) hq.dispatch("dispatch noop " + j, { onDropped: function() { t.dDropped += 1 } })
    for (var k = 0; k < 5; k++) hq.dispatch("dispatch same " + k, { key: "win:0x1", onDropped: function() { t.dDropped += 1 } })
    early.start()
  }

  Timer { id: early; interval: 500; onTriggered: { t.out.early = hq.stats(); late.start() } }

  // Past both deadlines: everything must have unwound and nothing may be queued.
  Timer {
    id: late; interval: 3200
    onTriggered: {
      t.out.late = hq.stats()
      t.out.qCalls = t.qCalls; t.out.qNulls = t.qNulls; t.out.dDropped = t.dDropped
      hq.bin = t.dir + "/ok"          // the compositor "recovers"
      hq.query("clients", function(v) { t.out.recoveredQuery = v })
      hq.dispatch("dispatch after-recovery")
      done.start()
    }
  }

  Timer {
    id: done; interval: 900
    onTriggered: { t.out.end = hq.stats(); console.log("RESULT " + JSON.stringify(t.out)); Qt.quit() }
  }
}
