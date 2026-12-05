#!/usr/bin/env python3
"""Live verification of mrbass.window-snap against a disposable window."""
import json, subprocess, sys, time

def hy(*a):
    return subprocess.run(["hyprctl", *a], capture_output=True, text=True).stdout

def j(cmd):
    return json.loads(hy("-j", cmd))

def win(addr):
    return next((c for c in j("clients") if c["address"] == addr), None)

def geom(addr):
    c = win(addr)
    return (c["at"][0], c["at"][1], c["size"][0], c["size"][1], c["floating"]) if c else None

def ipc(*a):
    return subprocess.run(["omarchy", "shell", "mrbass.window-snap", *a], capture_output=True, text=True).stdout.strip()

def focus(addr):
    # A real SUPER+click raw-focuses the grabbed window before the bind fires.
    # Park the cursor on the probe first: with follow_mouse on, a floating
    # window under the pointer (common on all-floating desktops) can take focus
    # back, and the test would then snap the user's own window instead.
    c = win(addr)
    if not c:
        sys.exit("ABORT: probe window is gone")
    hy("dispatch", f'hl.dsp.cursor.move({{ x = {c["at"][0] + c["size"][0] // 2}, y = {c["at"][1] + c["size"][1] // 2} }})')
    hy("dispatch", f'hl.dsp.focus({{ window = "address:{addr}" }})')
    time.sleep(0.15)
    active = j("activewindow").get("address")
    if active != addr:
        print(f"ABORT: focus went to {active}, not the probe {addr}; refusing to snap someone else's window")
        sys.exit(2)

def reset(addr):
    # Floating keeps the probe above other floating windows, so the cursor
    # parked on it really is over it.
    hy("dispatch", f'hl.dsp.window.float({{ action = "enable", window = "address:{addr}" }})')
    hy("dispatch", f'hl.dsp.window.resize({{ x = 900, y = 600, window = "address:{addr}" }})')
    time.sleep(0.3)

probe = next(c for c in j("clients") if c["title"] == "SnapProbe")
addr = probe["address"]
reset(addr)
ipc("restore")
time.sleep(0.2)
mon = next(m for m in j("monitors") if m["id"] == probe["monitor"])
L, T, R, B = mon["reserved"]
area = (mon["x"] + L, mon["y"] + T, mon["width"] - L - R, mon["height"] - T - B)
start = geom(addr)
assert start, "probe window vanished during setup"
print("probe", addr, "start", start, "area", area)

def expect(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    return cond

ok = True

# 1. keyboard snap right via IPC (same path as SUPER+ALT+RIGHT)
focus(addr)
ipc("snap", "right")
time.sleep(0.4)
g = geom(addr)
half = area[2] // 2
ok &= expect("keyboard snap right -> right half, floating",
             g and abs(g[0] - (area[0] + half)) <= 3 and abs(g[2] - (area[2] - half)) <= 3 and g[4])

# 2. restore -> back to tiled
ipc("restore")
time.sleep(0.4)
g = geom(addr)
ok &= expect("restore -> back to the pre-snap geometry",
             g and g[4] and g[2] == start[2] and g[3] == start[3])

# 3. simulated drag to the left edge: start event, cursor at left edge, end event
focus(addr)
hy("dispatch", f'hl.dsp.cursor.move({{ x = {area[0] + area[2]//2}, y = {area[1] + area[3]//2} }})')
time.sleep(0.1)
hy("dispatch", 'hl.dsp.event("window-snap,drag-start")')
time.sleep(0.15)
st = json.loads(ipc("state"))
ok &= expect("drag-start arms plugin on the probe window", st["dragging"])
hy("dispatch", f'hl.dsp.cursor.move({{ x = {area[0] + 2}, y = {area[1] + area[3]//2} }})')
time.sleep(0.2)
st = json.loads(ipc("state"))
ok &= expect("cursor at left edge -> zone=left previewed", st["zone"] == "left")
layers = hy("layers")
ok &= expect("overlay layer surface is mapped", "window-snap" in layers)
hy("dispatch", 'hl.dsp.event("window-snap,drag-end")')
time.sleep(0.5)
g = geom(addr)
ok &= expect("drag-end -> snapped to left half",
             g and abs(g[0] - area[0]) <= 3 and abs(g[2] - half) <= 3 and g[4])
st = json.loads(ipc("state"))
ok &= expect("overlay hidden after release", not st["dragging"] and not st["picker"])

# 4. drag to top -> picker opens; hover a cell (left-third) and release
time.sleep(0.6)   # let stage 3's settle/verify retries fully drain first
focus(addr)
hy("dispatch", 'hl.dsp.event("window-snap,drag-start")')
time.sleep(0.15)
hy("dispatch", f'hl.dsp.cursor.move({{ x = {area[0] + area[2]//2}, y = {area[1] + 2} }})')
time.sleep(0.25)
st = json.loads(ipc("state"))
ok &= expect("cursor at top -> picker opens", st["picker"])
# Ask the plugin for its picker box, then SnapModel for the cell centers, so
# the test can never drift from the real geometry.
pk = json.loads(ipc("picker"))
here = __import__("os").path.dirname(__import__("os").path.abspath(__file__))
cells = json.loads(subprocess.run(["node", f"{here}/picker-cells.mjs", *map(str, [*area, pk["width"], pk["height"], pk["top"]])],
                                  capture_output=True, text=True).stdout)["cells"]
lt = next(k for k in cells if k["zone"] == "left-third")
cx, cy = lt["cx"], lt["cy"]
hy("dispatch", f'hl.dsp.cursor.move({{ x = {cx}, y = {cy} }})')
time.sleep(0.25)
st = json.loads(ipc("state"))
ok &= expect("hovering picker cell -> zone=left-third", st["zone"] == "left-third")
hy("dispatch", 'hl.dsp.event("window-snap,drag-end")')
time.sleep(1.0)   # settle (60ms) + verify (120ms) + up to 2 reapplies
g = geom(addr)
print("   picker release geom:", g, "want x", area[0], "w", area[2]//3)
ok &= expect("release on picker cell -> left third",
             g and abs(g[0] - area[0]) <= 3 and abs(g[2] - area[2]//3) <= 3)

ipc("restore")
print("\nALL PASS" if ok else "\nFAILURES")
sys.exit(0 if ok else 1)
