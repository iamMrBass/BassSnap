"""BassSnap demo GIF: scale the recording down, draw a crisp pointer from the recorded
track, wrap it in the brand frame, write docs/demo.gif.

Usage: python tools/make_demo_gif.py <dir with bassnap-demo.mp4 + bassnap-demo-cursor.json> <repo> [--no-pointer]
Needs ffmpeg, Pillow and cairosvg (`uv run --with pillow --with cairosvg python tools/make_demo_gif.py ...`).
"""
import io, json, os, subprocess, sys
import cairosvg
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat

D, REPO = sys.argv[1], sys.argv[2]
POINTER = "--no-pointer" not in sys.argv
OUT_W, FPS = 1280, 15
meta = json.load(open(os.path.join(D, "bassnap-demo-cursor.json")))
track, marks = meta["track"], meta["marks"]
MW, MH = meta["monitor"]
S = OUT_W / MW
VID = os.path.join(D, "bassnap-demo.mp4")

ARROW = ["X...........", "XX..........", "XOX.........", "XOOX........", "XOOOX.......", "XOOOOX......",
         "XOOOOOX.....", "XOOOOOOX....", "XOOOOOOOX...", "XOOOOOOOOX..", "XOOOOOXXXXX.", "XOOXOOX.....",
         "XOX.XOOX....", "XX..XOOX....", "X....XOOX...", ".....XOOX...", "......XX...."]
GRAB = ["...XX.XX.XX...", "..XOOXOOXOOXX.", "..XOOOOOOOOOOX", ".XXOOOOOOOOOOX", "XOOXOOOOOOOOOX",
        "XOOOOOOOOOOOOX", ".XOOOOOOOOOOOX", "..XOOOOOOOOOX.", "...XOOOOOOOOX.", "....XOOOOOOX..", "....XOOOOOOX..",
        "....XXXXXXXX.."]

def sprite(rows, u):
    im = Image.new("RGBA", (len(rows[0]) * u, len(rows) * u), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    for j, r in enumerate(rows):
        for i, c in enumerate(r):
            if c != ".":
                d.rectangle((i*u, j*u, i*u + u - 1, j*u + u - 1), fill=(11, 12, 22, 255) if c == "X" else (240, 244, 246, 255))
    return im
U = 2
arrow, grab = sprite(ARROW, U), sprite(GRAB, U)

# --- line the pointer track up with the video. Just before the action starts the recorder
# script moves one window 500 px left; the strip it uncovers changes in exactly one frame.
fx, fy, fw_, fh_ = meta["sync_from"]; tx = meta["sync_to"][0]
strip = (tx + fw_ + 40, fy + 80, fx - tx - 80, fh_ - 160)          # window before the move, bare desktop after
t_sync = marks["sync"]
probe = os.path.join(D, "probe"); os.makedirs(probe, exist_ok=True)
for f in os.listdir(probe): os.remove(os.path.join(probe, f))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", VID, "-t", "5", "-vf",
                f"fps=60,crop={strip[2]}:{strip[3]}:{strip[0]}:{strip[1]},scale=160:-1", os.path.join(probe, "%04d.png")], check=True)
pf = sorted(os.listdir(probe)); base = Image.open(os.path.join(probe, pf[0])).convert("L")
v_sync = None
for k, f in enumerate(pf):
    # The mean, not the peak: one noisy pixel from the video encoder is not the window moving.
    # The threshold is low because a dark terminal over a dark wallpaper changes little;
    # a still screen measures 0.0 here, the first frame of the move about 0.8.
    if ImageStat.Stat(ImageChops.difference(base, Image.open(os.path.join(probe, f)).convert("L"))).mean[0] > 0.3:
        v_sync = k / 60; break
if v_sync is None or not -1.5 <= v_sync - t_sync <= 0.5:
    sys.exit(f"could not line the pointer up with the video (move seen at {v_sync}, track says {t_sync})")
OFF = v_sync - t_sync            # video time = track time + OFF
print("track move", round(t_sync, 3), "video shows it at", round(v_sync, 3), "offset", round(OFF, 3))

def pos(t):
    lo = track[0]
    for p in track:
        if p[0] <= t: lo = p
        else: break
    return lo

START, END = marks["start"] + OFF, marks["end"] + OFF
fr = os.path.join(D, "frames"); os.makedirs(fr, exist_ok=True)
for f in os.listdir(fr): os.remove(os.path.join(fr, f))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{START:.3f}", "-t", f"{END - START:.3f}", "-i", VID, "-vf",
                f"fps={FPS},scale={OUT_W}:-1:flags=lanczos", os.path.join(fr, "%05d.png")], check=True)
files = sorted(os.listdir(fr))
fw, fh = Image.open(os.path.join(fr, files[0])).size

# --- brand frame: dark card, stepped-corner lime border, titlebar with the mark + caption
ACC, INK, BODY, PANEL, MUTED = (182, 255, 46), (11, 12, 22), (232, 240, 242), (21, 24, 40), (106, 110, 149)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
if not os.path.exists(FONT):
    import glob
    FONT = (glob.glob("/usr/share/fonts/**/*Mono*Bold*.ttf", recursive=True) + glob.glob("/usr/share/fonts/**/*.ttf", recursive=True))[0]
PAD, BAR, B, N = 22, 46, 4, 8
W, H = fw + 2 * PAD, fh + 2 * PAD + BAR

def notched(d, box, n, **kw):
    x0, y0, x1, y1 = box
    d.polygon([(x0+n, y0), (x1-n, y0), (x1-n, y0+n), (x1, y0+n), (x1, y1-n), (x1-n, y1-n), (x1-n, y1),
               (x0+n, y1), (x0+n, y1-n), (x0, y1-n), (x0, y0+n), (x0+n, y0+n)], **kw)

card = Image.new("RGB", (W, H), INK); d = ImageDraw.Draw(card)
notched(d, (6, 6, W - 7, H - 7), N, fill=ACC)
notched(d, (6 + B, 6 + B, W - 7 - B, H - 7 - B), N - 2, fill=PANEL)
icon = Image.open(io.BytesIO(cairosvg.svg2png(url=os.path.join(REPO, "assets/bassnap-icon.svg"), output_width=28))).convert("RGBA")
card.paste(icon, (PAD + 2, PAD - 2 + (BAR - 28) // 2), icon)
f1, f2 = ImageFont.truetype(FONT, 19), ImageFont.truetype(FONT, 17)
ty = PAD + (BAR - 24) // 2
d.text((PAD + 40, ty), "BassSnap", font=f1, fill=BODY)
d.text((PAD + 40 + d.textlength("BassSnap  ", font=f1), ty + 2), "real drags and clicks, recorded on Omarchy 4.6", font=f2, fill=(150, 156, 190))
for i, c in enumerate([BODY, MUTED, MUTED]):
    x = W - PAD - 14 - i * 26
    d.rectangle((x, ty + 4, x + 12, ty + 16), fill=c)
sx, sy = PAD, PAD + BAR
d.rectangle((sx - 2, sy - 2, sx + fw + 1, sy + fh + 1), fill=(40, 46, 70))

out = os.path.join(D, "framed"); os.makedirs(out, exist_ok=True)
for f in os.listdir(out): os.remove(os.path.join(out, f))
for k, f in enumerate(files):
    im = Image.open(os.path.join(fr, f)).convert("RGBA")
    if POINTER:
        _, x, y, down = pos(START + k / FPS - OFF)
        spr, hot = (grab, (7 * U, 6 * U)) if down else (arrow, (0, 0))
        im.alpha_composite(spr, (max(0, min(fw - spr.width, int(x * S) - hot[0])), max(0, min(fh - spr.height, int(y * S) - hot[1]))))
    c = card.copy(); c.paste(im.convert("RGB"), (sx, sy)); c.save(os.path.join(out, f))
os.makedirs(os.path.join(REPO, "docs"), exist_ok=True)
gif = os.path.join(REPO, "docs/demo.gif")
subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", os.path.join(out, "%05d.png"), "-vf",
                "split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
                "-loop", "0", gif], check=True)
json.dump({"offset": OFF, "start": START, "fps": FPS, "frames": len(files),
           "beats": {k: round((v + OFF - START) * FPS) for k, v in marks.items()}}, open(os.path.join(D, "gif-meta.json"), "w"))
print(len(files), "frames", (W, H), os.path.getsize(gif), "bytes", round(len(files) / FPS, 1), "s")
