"""Run pose detection on captured player frames and compare with the page's line position.
python align_check.py OUTDIR/align.json MODEL"""
import json, sys
import numpy as np, mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision
rows = json.load(open(sys.argv[1]))
lm = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=sys.argv[2]), running_mode=vision.RunningMode.IMAGE))
J = {"lw": 15, "rw": 16}
errs = []
for r in rows:
    if r["x"] is None: print(r["i"], f"t={r['t']:.2f}", "lead hand not tracked at this moment (no line), skipped"); continue
    img = mp.Image.create_from_file(r["file"]); W, H = img.width, img.height
    res = lm.detect(img)
    if not res.pose_landmarks: print(r["i"], "no pose in screenshot"); continue
    P = res.pose_landmarks[0]; dpr = W / 412
    q = P[J[r["lead"]]]; x, y = q.x * W / dpr, q.y * H / dpr
    sh = np.array([(P[11].x + P[12].x) / 2 * W, (P[11].y + P[12].y) / 2 * H]) / dpr
    hp = np.array([(P[23].x + P[24].x) / 2 * W, (P[23].y + P[24].y) / 2 * H]) / dpr
    torso = np.linalg.norm(sh - hp)
    e = float(np.hypot(x - r["x"], y - r["y"])); errs.append(e / torso)
    print(f"#{r['i']} t={r['t']:5.2f}s  line ({r['x']:6.1f},{r['y']:6.1f})  wrist in frame ({x:6.1f},{y:6.1f})  off {e:5.1f}px = {100*e/torso:4.1f}% torso  vis {q.visibility:.2f}")
lm.close()
print(f"median offset {100*np.median(errs):.1f}% of torso, max {100*np.max(errs):.1f}%  (n={len(errs)})")
