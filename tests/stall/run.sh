#!/usr/bin/env bash
# Stall test for HyprQueue: a compositor that stops answering must not make
# BassSnap pile up processes or window commands.
#   usage: tests/stall/run.sh        (needs quickshell and a Wayland session)
set -u
here=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d); trap 'pkill -f "$dir/hangsleep" 2>/dev/null; rm -rf "$dir"' EXIT
cp "$here/shell.qml" "$here/../../HyprQueue.qml" "$dir/"
# A hyprctl that never answers: it execs a private copy of sleep, so the
# test can count exactly these processes.
cp "$(command -v sleep)" "$dir/hangsleep"
printf '#!/bin/sh\necho "$$ $*" >> "%s/started"\nexec "%s/hangsleep" 600\n' "$dir" "$dir" > "$dir/hang"
printf '#!/bin/sh\necho "$*" >> "%s/ran"\necho "{\\"ok\\":1}"\n' "$dir" > "$dir/ok"
chmod +x "$dir/hang" "$dir/ok"; : > "$dir/started"; : > "$dir/ran"

STALL_DIR=$dir timeout 20 quickshell -p "$dir" > "$dir/log" 2>&1 &
qs=$!
sleep 1.0; peak=$(pgrep -fc "$dir/hangsleep 600")
sleep 3.2; after=$(pgrep -fc "$dir/hangsleep 600")
wait $qs
result=$(grep -o 'RESULT {.*' "$dir/log" | sed 's/^RESULT //')
[ -n "$result" ] || { echo "FAIL: no result"; tail -20 "$dir/log"; exit 1; }
STARTED=$(wc -l < "$dir/started") PEAK=$peak AFTER=$after RAN=$(cat "$dir/ran") python3 - "$result" <<'PY'
import json, os, sys
r = json.loads(sys.argv[1]); ok = True
def expect(name, cond, got=""):
    global ok; ok &= bool(cond); print(("PASS " if cond else "FAIL ") + name + (f"  [{got}]" if got != "" else ""))
e, l, end = r["early"], r["late"], r["end"]
peak, after, started = int(os.environ["PEAK"]), int(os.environ["AFTER"]), int(os.environ["STARTED"])
expect("40 queries during a stall start only 6 processes", e["processes"] == 6 and e["refused"] == 34, f'{e["processes"]} started, {e["refused"]} refused')
expect("35 window commands: 1 running, at most 8 queued", e["queued"] <= 8 and e["batches"] == 1, f'{e["queued"]} queued')
expect("OS agrees: at most 7 hyprctl alive at the peak", peak <= 7, f"{peak} alive")
expect("every query callback ran exactly once, with null", r["qCalls"] == 40 and r["qNulls"] == 40, f'{r["qCalls"]} calls')
expect("all 6 stalled queries were killed at the deadline", l["timedOut"] == 6, l["timedOut"])
expect("no hyprctl left alive after the deadlines", after == 0, f"{after} alive")
expect("only 7 hyprctl were ever started", started == 7, started)
expect("nothing left queued; all 35 commands discarded", l["queued"] == 0 and r["dDropped"] == 35 and l["dropped"] == 35, f'{l["dropped"]} dropped')
expect("stale commands did NOT run after recovery", os.environ["RAN"].count("--batch") == 1 and "after-recovery" in os.environ["RAN"], os.environ["RAN"].replace("\n", " | "))
expect("queries work again after recovery", r.get("recoveredQuery") == {"ok": 1})
expect("still only 6 query processes", end["processes"] == 6, end["processes"])
print("ALL PASS" if ok else "SOME FAILED"); sys.exit(0 if ok else 1)
PY
