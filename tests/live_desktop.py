#!/usr/bin/env python3
"""Live test for BassSnap show-desktop: real Super+click via a virtual
mouse+keyboard on workspace 9 (empty), with 3 throwaway foot windows
(2 floating, 1 tiled). Checks fly-off, click-on-window does nothing,
fly-back to exact geometry, tiled stays tiled, and that nothing but
Super+click / the desktop IPC brings them back."""
import fcntl, json, os, struct, subprocess, sys, time

WS = 9
def hy(*a): return subprocess.run(["hyprctl", *a], capture_output=True, text=True).stdout
def j(c): return json.loads(hy("-j", c))
def disp(l): hy("dispatch", l)
def ipc(*a): return subprocess.run(["omarchy-shell", "mrbass.bassnap", *a], capture_output=True, text=True).stdout.strip()

UI_SET_EVBIT, UI_SET_KEYBIT, UI_SET_ABSBIT = 0x40045564, 0x40045565, 0x40045567
UI_DEV_SETUP, UI_ABS_SETUP, UI_DEV_CREATE, UI_DEV_DESTROY = 0x405c5503, 0x401c5504, 0x5501, 0x5502
EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
BTN_LEFT, KEY_LEFTMETA = 0x110, 125
mon = next(m for m in j("monitors") if m["focused"])
MX, MY, MW, MH = mon["x"], mon["y"], mon["width"], mon["height"]

class Dev:
    def __init__(s):
        s.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        for ev in (EV_KEY, EV_ABS, EV_SYN): fcntl.ioctl(s.fd, UI_SET_EVBIT, ev)
        for k in (BTN_LEFT, KEY_LEFTMETA): fcntl.ioctl(s.fd, UI_SET_KEYBIT, k)
        for code, mx in ((0, MW - 1), (1, MH - 1)):
            fcntl.ioctl(s.fd, UI_SET_ABSBIT, code)
            fcntl.ioctl(s.fd, UI_ABS_SETUP, struct.pack("H2xiiiiii", code, 0, 0, mx, 0, 0, 0))
        fcntl.ioctl(s.fd, UI_DEV_SETUP, struct.pack("HHHH80si", 3, 0x1209, 0xba56, 1, b"BassSnap test input", 0))
        fcntl.ioctl(s.fd, UI_DEV_CREATE); time.sleep(1.0)
    def ev(s, t, c, v): os.write(s.fd, struct.pack("llHHi", 0, 0, t, c, v))
    def syn(s): s.ev(EV_SYN, 0, 0)
    def at(s, x, y):
        # nudge first: evdev drops an absolute event equal to the last one
        s.ev(EV_ABS, 0, int(x) - MX + 3); s.ev(EV_ABS, 1, int(y) - MY + 3); s.syn(); time.sleep(0.03)
        s.ev(EV_ABS, 0, int(x) - MX); s.ev(EV_ABS, 1, int(y) - MY); s.syn(); time.sleep(0.08)
    def super_click(s, x, y, mod=True):
        s.at(x, y)
        if mod: s.ev(EV_KEY, KEY_LEFTMETA, 1); s.syn(); time.sleep(0.05)
        s.ev(EV_KEY, BTN_LEFT, 1); s.syn(); time.sleep(0.06)
        s.ev(EV_KEY, BTN_LEFT, 0); s.syn(); time.sleep(0.05)
        if mod: s.ev(EV_KEY, KEY_LEFTMETA, 0); s.syn()
        time.sleep(0.9)
    def close(s):
        try: fcntl.ioctl(s.fd, UI_DEV_DESTROY)
        finally: os.close(s.fd)

def mine():
    return {c["class"]: c for c in j("clients") if c["class"].startswith("bsdesk")}
def geo(c): return (tuple(c["at"]), tuple(c["size"]), c["floating"])
def visible(c):
    a = (MX, MY, MX + MW, MY + MH)
    x, y = c["at"]; w, h = c["size"]
    return x < a[2] and x + w > a[0] and y < a[3] and y + h > a[1]

ok = True
def expect(name, cond):
    global ok
    print(("PASS " if cond else "FAIL ") + name); ok &= bool(cond)

orig_ws = j("activeworkspace")["id"]; orig_cur = hy("cursorpos").strip()
D = None
try:
    disp(f'hl.dsp.focus({{ workspace = "{WS}" }})'); time.sleep(0.4)
    if any(str(c["workspace"]["name"]) == str(WS) for c in j("clients")): sys.exit("ws not empty")
    for n in ("bsdesk1", "bsdesk2", "bsdesk3"):
        subprocess.Popen(["foot", "--app-id", n, "sleep", "120"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for _ in range(40):
        if len(mine()) == 3: break
        time.sleep(0.1)
    w = mine()
    area = (MX + mon["reserved"][0], MY + mon["reserved"][1])
    # bsdesk1 floating top-left-ish, bsdesk2 floating right, bsdesk3 TILED
    for n, (x, y, ww, hh) in {"bsdesk1": (300, 300, 1000, 700), "bsdesk2": (2300, 900, 1100, 800)}.items():
        a = w[n]["address"]
        disp(f'hl.dsp.window.float({{ action = "enable", window = "address:{a}" }})')
        disp(f'hl.dsp.window.resize({{ x = {ww}, y = {hh}, window = "address:{a}" }})')
        disp(f'hl.dsp.window.move({{ x = {x}, y = {y}, window = "address:{a}" }})')
    a3 = w["bsdesk3"]["address"]
    disp(f'hl.dsp.window.float({{ action = "enable", window = "address:{a3}" }})')
    disp(f'hl.dsp.window.resize({{ x = 900, y = 500, window = "address:{a3}" }})')
    disp(f'hl.dsp.window.move({{ x = 1500, y = 1300, window = "address:{a3}" }})')
    time.sleep(0.8)
    before = {n: geo(c) for n, c in mine().items()}
    print("before", before)
    # find a bare desktop point: scan a grid for one outside all windows (+titlebar)
    def empty_point():
        cs = list(mine().values())
        for yy in range(200, MH - 300, 90):
            for xx in range(100, MW - 100, 90):
                if all(not (c["at"][0] - 4 <= xx <= c["at"][0] + c["size"][0] + 4 and c["at"][1] - 44 <= yy <= c["at"][1] + c["size"][1] + 4) for c in cs):
                    return xx, yy
    ep = empty_point()
    print("desktop point", ep, "tiled bsdesk3", before["bsdesk3"])
    D = Dev()

    if ep is None:
        print("note: tiled window fills the free space; test fly-off from IPC instead")
    # 1. Super+click ON a window -> nothing moves
    c1 = mine()["bsdesk1"]
    D.super_click(c1["at"][0] + 200, c1["at"][1] + 200)
    expect("Super+click on a window does nothing", {n: geo(c) for n, c in mine().items()} == before)

    # 2. plain click (no Super) on desktop -> nothing
    if ep:
        D.super_click(*ep, mod=False)
        expect("plain click on desktop does nothing", {n: geo(c) for n, c in mine().items()} == before)

    # 3. Super+click desktop -> all fly off screen
    if ep: D.super_click(*ep)
    else: ipc("desktop"); time.sleep(0.9)
    time.sleep(0.6)
    after = mine()
    print("away", {n: geo(c) for n, c in after.items()})
    expect("all 3 windows flew off screen", all(not visible(c) for c in after.values()))
    expect("windows still exist (not closed/minimized)", len(after) == 3)

    # 4. Super+click desktop again -> back exactly
    pt = ep or (MW // 2, MH // 2)
    D.super_click(*pt)
    time.sleep(0.8)
    back = {n: geo(c) for n, c in mine().items()}
    print("back", back)
    expect("floating windows back at exact position+size", back["bsdesk1"] == before["bsdesk1"] and back["bsdesk2"] == before["bsdesk2"])
    expect("third window back exactly", back["bsdesk3"] == before["bsdesk3"])

    # 5. away again: ONLY Super+click / Super+D may bring them back
    D.super_click(*pt); time.sleep(0.5)
    expect("away again", all(not visible(c) for c in mine().values()))
    time.sleep(0.6)
    disp(f'hl.dsp.focus({{ window = "address:{mine()["bsdesk2"]["address"]}" }})'); time.sleep(1.0)
    expect("focusing a hidden window does NOT bring them back", all(not visible(c) for c in mine().values()))
    D.super_click(*pt, mod=False); D.super_click(*pt, mod=False)
    expect("plain double click on the desktop does NOT bring them back", all(not visible(c) for c in mine().values()))
    time.sleep(3.0)
    expect("still away after waiting", all(not visible(c) for c in mine().values()))
    D.super_click(*pt); time.sleep(0.8)
    back2 = {n: geo(c) for n, c in mine().items()}
    expect("Super+click brings all back exactly", back2 == before)
    # 6. tiled window (fills the screen, so no desktop to click): keyboard/IPC path
    disp(f'hl.dsp.window.float({{ action = "disable", window = "address:{mine()["bsdesk1"]["address"]}" }})'); time.sleep(0.6)
    tb = geo(mine()["bsdesk1"])
    ipc("desktop"); time.sleep(1.0)
    expect("tiled window flies off too", not visible(mine()["bsdesk1"]))
    ipc("desktop"); time.sleep(1.0)
    ta = geo(mine()["bsdesk1"])
    expect("tiled window comes back tiled in its slot", ta == tb and ta[2] is False)
    print("trace:", json.loads(ipc("state"))["trace"][-6:])
finally:
    if D: D.close()
    subprocess.run(["pkill", "-f", "foot --app-id bsdesk"]); time.sleep(0.3)
    disp(f'hl.dsp.focus({{ workspace = "{orig_ws}" }})')
    try:
        cx, cy = [int(float(v)) for v in orig_cur.split(",")]; disp(f"hl.dsp.cursor.move({{ x = {cx}, y = {cy} }})")
    except Exception: pass
print("ALL PASS" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
