#!/usr/bin/env python3
"""Live test for BassSnap snap assist, on empty workspace 9 with three
throwaway foot windows and a real (virtual uinput) pointer + keyboard.

Checks: a titlebar drag to the left edge snaps and then offers the right half
to the other windows; clicking a tile snaps that window there; clicking away
or pressing Escape dismisses it and moves nothing; a zone that is already
filled is not offered; a quarter snap walks through the remaining quarters.
Windows on other workspaces must end exactly where they started."""
import fcntl, glob, json, os, struct, subprocess, sys, time

WS = 9
SHOTS = os.path.expanduser("~/.cache/bassnap-assist")
os.makedirs(SHOTS, exist_ok=True)
if "WAYLAND_DISPLAY" not in os.environ:
    socks = sorted(glob.glob("/run/user/%d/wayland-[0-9]" % os.getuid()), key=os.path.getmtime)
    if socks: os.environ["WAYLAND_DISPLAY"] = os.path.basename(socks[-1])

def hy(*a): return subprocess.run(["hyprctl", *a], capture_output=True, text=True).stdout
def j(c): return json.loads(hy("-j", c))
def disp(l): hy("dispatch", l)
def ipc(*a): return subprocess.run(["omarchy-shell", "mrbass.bassnap", *a], capture_output=True, text=True).stdout.strip()
def state(): return json.loads(ipc("state"))
def shot(name): subprocess.run(["grim", f"{SHOTS}/{name}.png"])
def mark(name): print(f"MARK {name} {time.time():.3f}", flush=True)

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
BTN_LEFT, KEY_ESC = 0x110, 1
mon = next(m for m in j("monitors") if m["focused"])
MX, MY, MW, MH = mon["x"], mon["y"], mon["width"], mon["height"]
L, T, R, B = mon["reserved"]
AREA = (MX + L, MY + T, MW - L - R, MH - T - B)

class Dev:
    def __init__(s):
        s.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        s.held = False
        for ev in (EV_KEY, EV_ABS, EV_SYN): fcntl.ioctl(s.fd, 0x40045564, ev)
        for k in (BTN_LEFT, KEY_ESC): fcntl.ioctl(s.fd, 0x40045565, k)
        for code, mx in ((0, MW - 1), (1, MH - 1)):
            fcntl.ioctl(s.fd, 0x40045567, code)
            fcntl.ioctl(s.fd, 0x401c5504, struct.pack("H2xiiiiii", code, 0, 0, mx, 0, 0, 0))
        fcntl.ioctl(s.fd, 0x405c5503, struct.pack("HHHH80si", 3, 0x1209, 0xba57, 1, b"BassSnap assist test input", 0))
        fcntl.ioctl(s.fd, 0x5501); time.sleep(1.0)
        s.x = s.y = 0
    def ev(s, t, c, v): os.write(s.fd, struct.pack("llHHi", 0, 0, t, c, v))
    def syn(s): s.ev(EV_SYN, 0, 0)
    def at(s, x, y):
        s.ev(EV_ABS, 0, int(x) - MX); s.ev(EV_ABS, 1, int(y) - MY); s.syn(); s.x, s.y = x, y; time.sleep(0.012)
    def glide(s, x, y, steps=30):
        x0, y0 = s.x, s.y
        for i in range(1, steps + 1):
            t = i / steps; t = t * t * (3 - 2 * t)
            s.at(x0 + (x - x0) * t, y0 + (y - y0) * t)
        s.at(x + 1, y + 1); s.at(x, y); time.sleep(0.1)
    def button(s, down):
        s.held = down; s.ev(EV_KEY, BTN_LEFT, 1 if down else 0); s.syn(); time.sleep(0.08)
    def click(s, x, y, name=None):
        s.glide(x, y, 12); time.sleep(0.15)
        if name: mark(name)
        s.button(True); s.button(False); time.sleep(0.9)
    def drag(s, x0, y0, x1, y1):
        s.glide(x0, y0, 12); time.sleep(0.15)
        s.button(True)
        s.glide(x0 + 40, y0 + 40, 8)       # cross the drag threshold
        time.sleep(0.3)                    # let the plugin arm
        s.glide(x1, y1, 40); time.sleep(0.5)
        s.button(False); time.sleep(1.2)   # settle + verify + assist delay
    def key(s, k):
        s.ev(EV_KEY, k, 1); s.syn(); time.sleep(0.05); s.ev(EV_KEY, k, 0); s.syn(); time.sleep(0.6)
    def close(s):
        try:
            if s.held: s.button(False)
            fcntl.ioctl(s.fd, 0x5502)
        finally: os.close(s.fd)

def mine(): return {c["class"]: c for c in j("clients") if c["class"].startswith("bsas")}
def deco(a):
    try: return json.loads(hy("snapdeco")).get(a, [0, 0, 0, 0])
    except Exception: return [0, 0, 0, 0]
def outer(c):
    l, t, r, b = deco(c["address"])
    return (c["at"][0] - l, c["at"][1] - t, c["size"][0] + l + r, c["size"][1] + t + b)
def near(a, b, tol=4): return all(abs(x - y) <= tol for x, y in zip(a, b))
def geo(c): return (tuple(c["at"]), tuple(c["size"]))
def place(name, x, y, w, h):
    a = mine()[name]["address"]
    disp(f'hl.dsp.window.float({{ action = "enable", window = "address:{a}" }})')
    disp(f'hl.dsp.window.resize({{ x = {w}, y = {h}, window = "address:{a}" }})')
    disp(f'hl.dsp.window.move({{ x = {x}, y = {y}, window = "address:{a}" }})')
def titlebar(name):
    c = mine()[name]
    return c["at"][0] + c["size"][0] // 2, c["at"][1] - max(8, deco(c["address"])[1] // 2)
def focus(name):
    c = mine()[name]
    disp(f'hl.dsp.cursor.move({{ x = {c["at"][0] + c["size"][0] // 2}, y = {c["at"][1] + c["size"][1] // 2} }})')
    disp(f'hl.dsp.focus({{ window = "address:{c["address"]}" }})'); time.sleep(0.2)
    if j("activewindow").get("address") != c["address"]: sys.exit("ABORT: focus is not on the probe")
def tile_of(st, name):
    addr = mine()[name]["address"]
    i = [c["address"] for c in st["assist"]["candidates"]].index(addr)
    t = st["assist"]["tiles"][i]
    return t["x"] + t["width"] // 2, t["y"] + t["height"] // 2

ax, ay, aw, ah = AREA
LEFT = (ax, ay, aw // 2, ah); RIGHT = (ax + aw // 2, ay, aw - aw // 2, ah)
TL = (ax, ay, aw // 2, ah // 2); TR = (ax + aw // 2, ay, aw - aw // 2, ah // 2)
BL = (ax, ay + ah // 2, aw // 2, ah - ah // 2)
BR = (ax + aw // 2, ay + ah // 2, aw - aw // 2, ah - ah // 2)

ok = True
def expect(name, cond):
    global ok
    print(("PASS " if cond else "FAIL ") + name); ok &= bool(cond)

orig_ws = j("activeworkspace")["id"]; orig_cur = hy("cursorpos").strip()
others = lambda: sorted((c["address"], tuple(c["at"]), tuple(c["size"])) for c in j("clients") if not c["class"].startswith("bsas"))
others_before = others()
D = None
test_addrs = []
try:
    disp(f'hl.dsp.focus({{ workspace = "{WS}" }})'); time.sleep(0.5)
    if any(str(c["workspace"]["name"]) == str(WS) for c in j("clients")): sys.exit("workspace 9 is not empty")
    for n in ("bsas1", "bsas2", "bsas3"):
        subprocess.Popen(["foot", "--app-id", n, "--title", "Probe " + n[-1], "sh", "-c", "echo snap assist probe " + n[-1] + "; sleep 180"],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        time.sleep(0.25)
    for _ in range(50):
        if len(mine()) == 3: break
        time.sleep(0.1)
    test_addrs[:] = [c["address"] for c in mine().values()]
    def scatter():
        place("bsas1", 1400, 300, 900, 600); place("bsas2", 2500, 1100, 1100, 520); place("bsas3", 600, 1200, 620, 700)
        time.sleep(0.7)
    scatter()
    D = Dev()

    # 1. real titlebar drag to the left edge -> snapped, assist offers the right half
    D.drag(*titlebar("bsas1"), ax + 3, ay + ah // 2)
    st = state()
    expect("drag to the left edge snaps to the left half", near(outer(mine()["bsas1"]), LEFT))
    a = st["assist"]
    expect("assist offers the right half", bool(a) and a["zone"] == "right" and a["zones"] == ["right"])
    expect("assist lists the two other windows", bool(a) and sorted(c["address"] for c in a["candidates"]) == sorted(mine()[n]["address"] for n in ("bsas2", "bsas3")))
    expect("assist layer is mapped", "bassnap-assist" in hy("layers"))
    time.sleep(0.4); shot("1-assist-right")
    before = {n: geo(c) for n, c in mine().items()}

    # 2. click a tile -> that window fills the right half, the other is untouched
    if a:
        D.click(*tile_of(st, "bsas2"), "pick-last")
        expect("clicked window snaps to the right half", near(outer(mine()["bsas2"]), RIGHT))
        expect("the other window did not move", geo(mine()["bsas3"]) == before["bsas3"])
        expect("assist closed after the last zone", state()["assist"] is None and "bassnap-assist" not in hy("layers"))
        shot("2-picked")

    # 3. left is snapped, right is filled -> keyboard snap offers nothing
    focus("bsas1"); ipc("snap", "left"); time.sleep(1.0)
    expect("no assist when the other half is already filled", state()["assist"] is None)

    # 4. quarter: zones top-right, bottom-left, bottom-right; click away -> nothing moves
    scatter()
    D.drag(*titlebar("bsas1"), ax + 3, ay + 3)
    st = state(); a = st["assist"]
    expect("drag to the corner snaps to the top-left quarter", near(outer(mine()["bsas1"]), TL))
    expect("assist offers the three other quarters", bool(a) and a["zones"] == ["top-right", "bottom-left", "bottom-right"])
    time.sleep(0.4); shot("3-assist-quarters")
    before = {n: geo(c) for n, c in mine().items()}
    D.click(ax + aw // 2 + 60, ay + 60)                       # in the dimmed zone, not on a tile
    expect("clicking away closes the assist", state()["assist"] is None)
    expect("clicking away moves nothing", {n: geo(c) for n, c in mine().items()} == before)

    # 5. Escape dismisses too
    focus("bsas1"); mark("open"); ipc("snap", "left"); time.sleep(1.0)
    expect("keyboard snap opens the assist", state()["assist"] is not None)
    before = {n: geo(c) for n, c in mine().items()}
    mark("escape"); D.key(KEY_ESC)
    expect("Escape closes the assist and moves nothing", state()["assist"] is None and {n: geo(c) for n, c in mine().items()} == before)

    # 6. walk the quarters: pick one window per zone
    scatter()
    D.drag(*titlebar("bsas1"), ax + 3, ay + 3)
    st = state()
    if st["assist"]:
        D.click(*tile_of(st, "bsas3"), "pick-next")
        expect("first pick lands top-right", near(outer(mine()["bsas3"]), TR))
        st = state(); a = st["assist"]
        expect("assist moves on to bottom-left with the remaining window", bool(a) and a["zone"] == "bottom-left" and len(a["candidates"]) == 1)
        shot("4-assist-next-zone")
        if a:
            D.click(*tile_of(st, "bsas2"))
            expect("second pick lands bottom-left", near(outer(mine()["bsas2"]), BL))
            expect("assist ends when no windows are left", state()["assist"] is None)
            shot("5-quarters-done")
    else:
        expect("assist opened for the quarter walk", False)

    # 7b. hover another offered zone: the choices move there, and a pick lands there
    scatter()
    D.drag(*titlebar("bsas1"), ax + 3, ay + 3)
    expect("quarter assist starts on top-right", (state()["assist"] or {}).get("zone") == "top-right")
    D.glide(ax + aw // 2 + 200, ay + ah // 2 + 200, 30); mark("hover")
    D.glide(ax + aw - 90, ay + ah - 90, 40); time.sleep(0.7)        # bare part of the bottom-right zone
    st = state(); a = st["assist"]
    expect("hovering the bottom-right outline moves the choices there", bool(a) and a["zones"] == ["bottom-right", "top-right", "bottom-left"])
    expect("tiles sit inside the hovered zone", bool(a) and all(t["x"] >= BR[0] and t["y"] >= BR[1] for t in a["tiles"]))
    shot("8-hover-zone")
    before = {n: geo(c) for n, c in mine().items()}
    expect("hovering alone moves no window", before["bsas2"] == geo(mine()["bsas2"]) and near(outer(mine()["bsas1"]), TL))
    if a:
        D.click(*tile_of(st, "bsas2"), "hover-pick")
        expect("pick lands in the hovered zone (bottom-right)", near(outer(mine()["bsas2"]), BR))
        a = state()["assist"]
        expect("assist goes back to the next free zone", bool(a) and a["zones"] == ["top-right", "bottom-left"])
        expect("assistFocus IPC switches zone", ipc("assistFocus", "bottom-left") == "ok" and state()["assist"]["zone"] == "bottom-left")
    ipc("assistDismiss"); time.sleep(0.4)

    # 8. taken space is not offered: a window holds the left half, drop one bottom-right
    place("bsas1", 2300, 300, 900, 600); place("bsas3", 2500, 1300, 700, 500); time.sleep(0.3)
    l, t, r, b = deco(mine()["bsas2"]["address"])
    place("bsas2", ax + l, ay + t, aw // 2 - l - r, ah - t - b); time.sleep(0.7)
    D.drag(*titlebar("bsas1"), ax + aw - 3, ay + ah - 3)
    st = state(); a = st["assist"]
    expect("drop bottom-right with the left half held: only top-right is offered", bool(a) and a["zones"] == ["top-right"])
    expect("the window holding the left half is not offered", bool(a) and [c["address"] for c in a["candidates"]] == [mine()["bsas3"]["address"]])
    time.sleep(0.5); shot("6-taken-left-half")
    if a:
        D.click(*tile_of(st, "bsas3"))
        expect("pick fills top-right", near(outer(mine()["bsas3"]), TR))
    # now left half + top-right are held: snapping bottom-right offers nothing at all
    focus("bsas1"); ipc("snap", "bottom-right"); time.sleep(1.0)
    expect("every other space taken: no assist", state()["assist"] is None and "bassnap-assist" not in hy("layers"))
    shot("7-all-taken")

    # 7. a new drag while the assist is up closes it
    scatter(); focus("bsas1"); ipc("snap", "left"); time.sleep(1.0)
    expect("assist up before a new drag", state()["assist"] is not None)
    ipc("assistDismiss")
    expect("assistDismiss IPC closes it", state()["assist"] is None)
    # 9. leaving the workspace closes it (the windows on offer live on this one)
    focus("bsas1"); ipc("snap", "left"); time.sleep(1.0)
    expect("assist up before a workspace switch", state()["assist"] is not None)
    if not any(str(c["workspace"]["name"]) == "8" for c in j("clients")):
        disp('hl.dsp.focus({ workspace = "8" })'); time.sleep(0.6)
        expect("switching workspace closes the assist", state()["assist"] is None)
        disp(f'hl.dsp.focus({{ workspace = "{WS}" }})'); time.sleep(0.6)
    else:
        print("SKIP workspace switch check: workspace 8 is in use"); ipc("assistDismiss")
    # 10. animations follow `omarchy toggle animations`; they must be on here
    expect("shell animations are on", state().get("animations") is True)
    # 11. closing the window that was snapped ends the assist
    focus("bsas1"); ipc("snap", "left"); time.sleep(1.0)
    expect("assist up before the snapped window closes", state()["assist"] is not None)
    closing = mine()["bsas1"]["address"]
    expect("snapped window is remembered for restore", closing in state()["saved"])
    still_saved = [a for a in state()["saved"] if a != closing and a in [c["address"] for c in j("clients")]]
    disp(f'hl.dsp.window.close({{ window = "address:{closing}" }})'); time.sleep(0.8)
    expect("closing the snapped window closes the assist", "bsas1" not in mine() and state()["assist"] is None)
    # 12. a closed window's remembered pre-snap position is dropped
    expect("closed window is no longer remembered for restore", closing not in state()["saved"])
    expect("windows still open keep their remembered position", all(a in state()["saved"] for a in still_saved))
    print("trace:", state()["trace"][-8:])
finally:
    if D: D.close()
    ipc("assistDismiss")
    subprocess.run(["pkill", "-f", "foot --app-id bsas"]); time.sleep(0.4)
    disp(f'hl.dsp.focus({{ workspace = "{orig_ws}" }})')
    try:
        cx, cy = [int(float(v)) for v in orig_cur.split(",")]; disp(f"hl.dsp.cursor.move({{ x = {cx}, y = {cy} }})")
    except Exception: pass
time.sleep(0.6)
gone = set(test_addrs) - set(c["address"] for c in j("clients"))
expect("no closed test window is left in the restore memory", not (gone & set(state()["saved"])))
others_after = others()
if others_after != others_before:
    was = {o[0]: o[1:] for o in others_before}; now = {o[0]: o[1:] for o in others_after}
    for k in sorted(set(was) | set(now)):
        if was.get(k) != now.get(k): print("  other window", k, "was", was.get(k, "absent"), "now", now.get(k, "absent"))
# Windows the user opened or closed during the run are not ours to judge: only ones present throughout count.
both = set(o[0] for o in others_before) & set(o[0] for o in others_after)
expect("windows on other workspaces are exactly where they were",
       [o for o in others_after if o[0] in both] == [o for o in others_before if o[0] in both])
print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
