"""Contact sheet: video frames with raw landmarks (dots) and cleaned trails (lines).
Usage: python debug_overlay.py VIDEO RAW.npz CLEAN.json OUT.jpg --crop x0,y0,x1,y1 [--every 1.0]
"""
import argparse, json, subprocess
import numpy as np, cv2
ap = argparse.ArgumentParser()
ap.add_argument("video"); ap.add_argument("raw"); ap.add_argument("clean"); ap.add_argument("out")
ap.add_argument("--crop", required=True); ap.add_argument("--every", type=float, default=1.0)
ap.add_argument("--trail", type=float, default=0.6)
a = ap.parse_args()
x0, y0, x1, y1 = map(int, a.crop.split(","))
C = json.load(open(a.clean)); d = np.load(a.raw); traw = d["t"]; L = d["lm"]
W, H = 300, int(300 * (y1 - y0) / (x1 - x0))
COL = {"lw": (40, 40, 230), "rw": (230, 120, 30), "la": (30, 170, 30), "ra": (200, 30, 200)}
J = {"lw": 15, "rw": 16, "la": 27, "ra": 28}
fps = C["fps"]; tiles = []
tt = np.arange(0.2, C["duration"], a.every)
for t in tt:
    ts = C["t0"] + t
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{ts:.3f}", "-i", a.video, "-frames:v", "1", "-vf",
                          f"crop={x1-x0}:{y1-y0}:{x0}:{y0},scale={W}:{H}", "-pix_fmt", "bgr24", "-f", "rawvideo", "-"],
                         capture_output=True).stdout
    img = np.frombuffer(raw, np.uint8).reshape(H, W, 3).copy()
    img = (img * 0.55 + 255 * 0.45).astype(np.uint8)
    for k, j in J.items():
        # raw trail dots
        m = (traw >= ts - a.trail) & (traw <= ts)
        for p in L[m, j, :2]:
            if not np.isnan(p).any(): cv2.circle(img, (int(p[0] * W), int(p[1] * H)), 2, COL[k], -1)
        for s in C["tracks"][k]:
            xy = np.array(s["xy"]); ii = s["i0"] + np.arange(len(xy))
            sel = (ii / fps >= t - a.trail) & (ii / fps <= t)
            pts = (xy[sel] * [W, H]).astype(np.int32)
            if len(pts) > 1: cv2.polylines(img, [pts], False, COL[k], 2, cv2.LINE_AA)
    cv2.putText(img, f"{t:.1f}s", (6, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 2)
    tiles.append(img)
cols = 8
while len(tiles) % cols: tiles.append(np.full_like(tiles[0], 255))
rows = [np.hstack(tiles[i:i + cols]) for i in range(0, len(tiles), cols)]
cv2.imwrite(a.out, np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 85])
