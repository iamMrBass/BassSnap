#!/usr/bin/env python3
"""Records the BassSnap demo on an empty workspace 9 with a real (virtual) mouse.

Opens three throwaway terminal windows, then with real titlebar drags and clicks:
  1. drags one to the top-left corner (quarter snap) and fills the other quarters
     through snap assist (click a tile, hover another zone, click a tile);
  2. drags it to the top edge and picks the left half in the layout picker.
Writes ~/Videos/bassnap-demo.mp4 and bassnap-demo-cursor.json (pointer track, sync
point and beat times) for tools/make_demo_gif.py. Everything it opens or changes is
closed or put back in `finally`; it stops if the active workspace changes.
"""
import fcntl, json, os, signal, struct, subprocess, sys, time

WS = 9
HOME = os.path.expanduser("~")
PLUGIN = HOME + "/.config/omarchy/plugins/mrbass.bassnap"
VID = HOME + "/Videos/bassnap-demo.mp4"
TRACK = HOME + "/Videos/bassnap-demo-cursor.json"
FONT = "Adwaita Mono:size=13"
BAT = "bat --paging=never --color=always --style=plain --theme=ansi --wrap=never "
APPS = {  # app-id -> (title shown on the snap assist tile, command); nothing personal on screen
    "bassdemo1": ("System", "fastfetch --structure OS:Kernel:WM:Theme:CPU:GPU:Memory; printf '\\n'; exec sleep 600"),
    "bassdemo2": ("SnapModel.js", BAT + PLUGIN + "/SnapModel.js | head -n 90; exec sleep 600"),
    "bassdemo3": ("README.md", BAT + PLUGIN + "/README.md | sed -n '20,110p'; exec sleep 600"),
}
MESSY = {"bassdemo3": (1500, 820, 1700, 1000), "bassdemo2": (900, 560, 1600, 950), "bassdemo1": (420, 330, 1500, 900)}
CRASH_TOAST = "Process crashed: quickshell"

def run(*a): return subprocess.run(a, capture_output=True, text=True).stdout
def hy(*a): return run("hyprctl", *a)
def j(c): return json.loads(hy("-j", c))
def disp(lua): hy("dispatch", lua)
def snap(*a): return run("omarchy-shell", "mrbass.bassnap", *a).strip()
def state(): return json.loads(snap("state") or "{}")
def shell_pid(): return run("pgrep", "-f", "quickshell -n -p /usr/share/omarchy/shell").split()[:1]
def on_ws(): return [c for c in j("clients") if str(c["workspace"]["name"]) == str(WS)]

mon = next(m for m in j("monitors") if m["focused"])
MX, MY, MW, MH = mon["x"], mon["y"], mon["width"], mon["height"]
L, T = MX + mon["reserved"][0], MY + mon["reserved"][1]
W, H = MW - mon["reserved"][0] - mon["reserved"][2], MH - mon["reserved"][1] - mon["reserved"][3]

T0 = [None]; TRACK_PTS = []; MARKS = {}
def now(): return round(time.monotonic() - T0[0], 4)
def mark(name): MARKS[name] = now()
def guard():
    if j("activeworkspace")["name"] != str(WS): raise SystemExit("ABORT: active workspace changed")

class Pointer:
    def __init__(s):
        s.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        for ev in (1, 3, 0): fcntl.ioctl(s.fd, 0x40045564, ev)
        fcntl.ioctl(s.fd, 0x40045565, 0x110)
        for code, mx in ((0, MW - 1), (1, MH - 1)):
            fcntl.ioctl(s.fd, 0x40045567, code)
            fcntl.ioctl(s.fd, 0x401c5504, struct.pack("H2xiiiiii", code, 0, 0, mx, 0, 0, 0))
        fcntl.ioctl(s.fd, 0x405c5503, struct.pack("HHHH80si", 3, 0x1209, 0xba55, 1, b"BassSnap demo pointer", 0))
        fcntl.ioctl(s.fd, 0x5501)
        s.down = False; s.x, s.y = MX + MW // 2, MY + MH // 2
        time.sleep(1.0)
    def ev(s, t, c, v): os.write(s.fd, struct.pack("llHHi", 0, 0, t, c, v))
    def at(s, x, y):
        s.x, s.y = int(x), int(y)
        if T0[0] is not None: TRACK_PTS.append((now(), s.x - MX, s.y - MY, int(s.down)))
        s.ev(3, 0, s.x - MX); s.ev(3, 1, s.y - MY); s.ev(0, 0, 0)
    def glide(s, x, y, secs=0.6):
        x0, y0 = s.x, s.y; n = max(2, int(secs * 90))
        for i in range(1, n + 1):
            t = i / n; e = t * t * (3 - 2 * t)
            s.at(x0 + (x - x0) * e, y0 + (y - y0) * e); time.sleep(secs / n)
            if i % 12 == 0: guard()
    def button(s, down):
        s.down = down; s.ev(1, 0x110, 1 if down else 0); s.ev(0, 0, 0)
        if T0[0] is not None: TRACK_PTS.append((now(), s.x - MX, s.y - MY, int(down)))
    def click(s):
        s.button(True); time.sleep(0.09); s.button(False)
    def close(s):
        try:
            if s.down: s.button(False)
            fcntl.ioctl(s.fd, 0x5502)
        finally: os.close(s.fd)

def win(app): return next(c for c in j("clients") if c["class"] == app)
def addr(app): return win(app)["address"]
def titlebar(app, dx=0.4):
    """A point on app's titlebar that no other demo window covers."""
    c = win(app); y = c["at"][1] - 16
    others = [o for o in j("clients") if o["class"] in APPS and o["class"] != app]
    free = lambda x: not any(o["at"][0] - 4 <= x <= o["at"][0] + o["size"][0] + 4 and o["at"][1] - 40 <= y <= o["at"][1] + o["size"][1] + 4 for o in others)
    for f in [dx] + [k / 20 for k in range(2, 19)]:
        x = c["at"][0] + int(c["size"][0] * f)
        if free(x): return x, y
    return c["at"][0] + int(c["size"][0] * dx), y
def tile(st, app):
    i = [c["address"] for c in st["assist"]["candidates"]].index(addr(app))
    t = st["assist"]["tiles"][i]
    return t["x"] + t["width"] // 2, t["y"] + t["height"] // 2
def geom(app):
    c = win(app); return [c["at"][0], c["at"][1], c["size"][0], c["size"][1]]

# ---- notifications (same target Omarchy's own omarchy-notification-dismiss uses)
NT = "notifications"
def notif(*a): return run("omarchy-shell", NT, *a).strip()

# ---- BassDesk: his desktop icons are not part of this demo; take them off for the take, put them back after
DESK = HOME + "/.config/omarchy/bassdesk.json"
def desk(*a): return run("omarchy-shell", "mrbass.bassdesk", *a).strip()

out = {"monitor": [MW, MH], "area": [L, T, W, H], "notif_target": NT}
orig_ws = j("activeworkspace")["name"]; orig_cur = hy("cursorpos").strip()
if orig_ws.startswith("special"): sys.exit("on a special workspace; not recording")
if on_ws(): sys.exit(f"workspace {WS} is not empty; refusing")
busy = [l for l in run("pgrep", "-af", r"live[_.a-z]*\.py|gpu-screen-recorder").splitlines() if l.strip()]
if busy: sys.exit("another test or recording is running: " + busy[0][:80])
if snap("peek") != "{}": sys.exit("show desktop has windows away; refusing")
if snap("ping") != "ok": sys.exit("BassSnap is not answering")
if "bassnap-drag" not in hy("plugin", "list"): sys.exit("the drag add-on is not loaded")
if notif("ping") != "ok": sys.exit("notifications are not answering")
if any(w in hy("devices") for w in ("test input", "demo pointer")): sys.exit("another virtual pointer is active")
before = sorted((c["address"], tuple(c["at"]), tuple(c["size"]), str(c["workspace"]["name"])) for c in j("clients"))
pid0 = shell_pid()
desk_before = json.load(open(DESK)) if os.path.exists(DESK) else None
dnd_before = notif("isDnd")
out["notif_count_before"] = notif("count"); out["dnd_before"] = dnd_before
P = rec = None; removed = []; ok = False
sx, sy, sw, sh_ = MESSY["bassdemo3"]
try:
    # crash toasts left by shell restarts (ours and other chats') would sit in the top-right of every frame
    out["dismiss_crash_toasts"] = notif("dismiss", CRASH_TOAST)
    time.sleep(0.6)
    left = notif("count"); out["notif_count_after_dismiss"] = left
    if left not in ("0", ""): raise SystemExit(f"{left} other notification(s) still on screen; not recording over them")
    if dnd_before == "off": out["dnd_set"] = notif("setDnd", "on")
    if desk_before:
        for app in desk_before["icons"]:
            if desk("remove", app) == "removed": removed.append(app)
        out["desk_removed"] = removed
    disp(f'hl.dsp.focus({{ workspace = "{WS}" }})'); time.sleep(0.6); guard()
    for app, (title, cmd) in APPS.items():
        subprocess.Popen(["foot", "--app-id", app, "--title", title, "--font", FONT, "sh", "-c", cmd],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        time.sleep(0.25)
    for _ in range(60):
        if len([c for c in j("clients") if c["class"] in APPS]) == len(APPS): break
        time.sleep(0.1)
    else: raise SystemExit("demo windows did not open")
    def place(app, x, y, w, h, raise_=True):
        a = addr(app)
        disp(f'hl.dsp.window.float({{ action = "enable", window = "address:{a}" }})')
        disp(f'hl.dsp.window.resize({{ x = {w}, y = {h}, window = "address:{a}" }})')
        disp(f'hl.dsp.window.move({{ x = {x}, y = {y}, window = "address:{a}" }})')
        if raise_: disp(f'hl.dsp.focus({{ window = "address:{a}" }})')
    for app, (x, y, w, h) in MESSY.items():
        place(app, x, y, w, h); time.sleep(0.2)
    # the sync window starts 500 px right of its place; its jump back is the sync point
    place("bassdemo3", sx + 500, sy, sw, sh_, raise_=False)
    time.sleep(1.6)                      # let the terminals draw
    P = Pointer(); P.at(L + W // 2 + 500, T + H // 2 + 520)
    hy("eval", 'hl.config({ cursor = { invisible = true } })')
    os.makedirs(os.path.dirname(VID), exist_ok=True)
    rec = subprocess.Popen(["gpu-screen-recorder", "-w", mon["name"], "-f", "60", "-cursor", "no", "-o", VID],
                           stdout=subprocess.DEVNULL, stderr=open("/tmp/bassnap-gsr.log", "w"))
    T0[0] = time.monotonic(); P.at(P.x, P.y)
    time.sleep(1.6)
    a3 = addr("bassdemo3")
    disp(f'hl.dsp.window.move({{ x = {sx}, y = {sy}, window = "address:{a3}" }})'); mark("sync")
    time.sleep(1.5); mark("start")
    time.sleep(0.7)

    # ---- 1. corner snap, then snap assist fills the other quarters
    guard(); x, y = titlebar("bassdemo1")
    P.glide(x, y, 0.55); time.sleep(0.2); P.button(True); time.sleep(0.12)
    P.glide(x + 60, y + 30, 0.14); time.sleep(0.25)
    out["drag1_seen"] = state().get("dragging")
    P.glide(L + 3, T + 3, 0.75); time.sleep(0.55)
    out["drag1_zone"] = state().get("zone"); mark("corner-outline")
    P.button(False); time.sleep(1.3)
    st = state(); a = st.get("assist")
    out["snap1"] = geom("bassdemo1"); out["assist1"] = a and {"zones": a["zones"], "n": len(a["candidates"])}
    if not a or a["zone"] != "top-right" or len(a["candidates"]) != 2: raise SystemExit("snap assist did not open as expected")
    mark("assist-open")
    P.glide(*tile(st, "bassdemo2"), 0.7); time.sleep(0.55); mark("pick1"); P.click(); time.sleep(1.2)
    st = state(); a = st.get("assist")
    out["pick1"] = geom("bassdemo2"); out["assist2"] = a and {"zones": a["zones"], "n": len(a["candidates"])}
    if not a or a["zone"] != "bottom-left": raise SystemExit("assist did not move on to the next zone")
    time.sleep(0.5); mark("assist-next")
    # hover the other empty zone: the choice moves there
    P.glide(L + W // 2 + 260, T + H // 2 + 240, 0.5); P.glide(L + W - 420, T + H - 330, 0.55); time.sleep(0.95)
    st = state(); a = st.get("assist")
    out["assist3"] = a and {"zones": a["zones"], "n": len(a["candidates"])}
    if not a or a["zone"] != "bottom-right": raise SystemExit("hover did not move the choices")
    mark("assist-hover")
    P.glide(*tile(st, "bassdemo3"), 0.5); time.sleep(0.5); mark("pick2"); P.click(); time.sleep(1.3)
    out["pick2"] = geom("bassdemo3"); out["assist_after"] = state().get("assist")
    mark("quarters-done"); time.sleep(0.6)

    # ---- 2. top edge: the layout picker
    guard(); x, y = titlebar("bassdemo1", 0.5)
    P.glide(x, y, 0.6); time.sleep(0.2); P.button(True); time.sleep(0.12)
    P.glide(x + 70, y + 40, 0.15); time.sleep(0.2)
    P.glide(L + W // 2, T + 2, 0.6); time.sleep(0.6)
    out["picker_open"] = state().get("picker"); mark("picker-open")
    pk = json.loads(snap("picker") or "{}")
    cells = json.loads(run("node", PLUGIN + "/tests/picker-cells.mjs", *map(str, [L, T, W, H, pk["width"], pk["height"], pk["top"]])))["cells"]
    by = {(k["zone"], k["layout"]): k for k in cells}
    for key in (("center-third", 3), ("right-two-thirds", 2), ("left", 0)):
        k = by.get(key)
        if k: P.glide(k["cx"], k["cy"], 0.38); time.sleep(0.6)
    out["picker_zone"] = state().get("zone"); mark("picker-left")
    time.sleep(0.2); P.button(False); time.sleep(1.2)
    out["snap2"] = geom("bassdemo1"); out["assist_end"] = state().get("assist")
    P.glide(L + W // 2, T + H // 2 + 200, 0.7); time.sleep(1.5); mark("end")
    out["final"] = {app: geom(app) for app in APPS}
    ok = True
finally:
    hy("eval", 'hl.config({ cursor = { invisible = false } })')
    if rec:
        rec.send_signal(signal.SIGINT)
        try: rec.wait(15)
        except Exception: rec.kill()
    if P: P.close()
    snap("assistDismiss")
    subprocess.run(["pkill", "-f", "foot --app-id bassdemo"]); time.sleep(0.5)
    disp(f'hl.dsp.focus({{ workspace = "{orig_ws}" }})')
    try:
        cx, cy = [int(float(v)) for v in orig_cur.split(",")]; disp(f"hl.dsp.cursor.move({{ x = {cx}, y = {cy} }})")
    except Exception: pass
    if dnd_before == "off": out["dnd_restored"] = notif("setDnd", "off")
    if desk_before:
        for app in removed:
            r = desk("add", app); c, rw = desk_before["positions"].get(app, [None, None])
            if c is not None: r += "/" + desk("move", app, str(c), str(rw))
            out.setdefault("desk_restore", {})[app] = r
        time.sleep(0.8)
        nowd = json.load(open(DESK))
        out["his_desktop_same"] = all(nowd.get(k) == desk_before.get(k) for k in ("icons", "positions", "folders", "iconSize"))
        if not out["his_desktop_same"]: out["desk_now"] = nowd; out["desk_was"] = desk_before
    time.sleep(0.3)
    after = sorted((c["address"], tuple(c["at"]), tuple(c["size"]), str(c["workspace"]["name"])) for c in j("clients"))
    out.update(ok=ok, his_windows_unchanged=before == after, back_on=j("activeworkspace")["name"], was_on=orig_ws,
               left_on_ws=[c["class"] for c in on_ws()], shell_restarted_during=pid0 != shell_pid(),
               cursor_invisible_after=hy("getoption", "cursor:invisible").split("\n")[0],
               dnd_after=notif("isDnd"), saved_after=state().get("saved"), points=len(TRACK_PTS), marks=MARKS,
               video=os.path.getsize(VID) if os.path.exists(VID) else None)
    json.dump({"monitor": [MW, MH], "area": [L, T, W, H], "marks": MARKS, "sync_from": [sx + 500, sy, sw, sh_],
               "sync_to": [sx, sy, sw, sh_], "track": TRACK_PTS}, open(TRACK, "w"))
    print(json.dumps(out, indent=1))
