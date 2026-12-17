"""Run MediaPipe Pose Landmarker (heavy) on a cropped region of a video.

Usage: python extract_pose.py VIDEO OUT.npz --crop x0,y0,x1,y1 [--fps 60]
Saves per-frame timestamps and all 33 landmarks (x, y, z, visibility, presence)
in normalised coordinates of the cropped frame. Runs fully offline.
"""
import argparse, subprocess, json, sys
import numpy as np
import mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision

ap = argparse.ArgumentParser()
ap.add_argument("video"); ap.add_argument("out")
ap.add_argument("--crop", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--fps", type=float, default=60)
ap.add_argument("--width", type=int, default=720)
a = ap.parse_args()

x0, y0, x1, y1 = map(int, a.crop.split(","))
cw, ch = x1 - x0, y1 - y0
W = a.width; H = int(round(ch * W / cw / 2) * 2)
cmd = ["ffmpeg", "-v", "error", "-i", a.video, "-vf",
       f"crop={cw}:{ch}:{x0}:{y0},fps={a.fps},scale={W}:{H}", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
proc = subprocess.Popen(cmd, stdout=subprocess.PIPE)

opts = vision.PoseLandmarkerOptions(
    base_options=mpt.BaseOptions(model_asset_path=a.model),
    running_mode=vision.RunningMode.VIDEO, num_poses=1,
    min_pose_detection_confidence=0.5, min_pose_presence_confidence=0.5, min_tracking_confidence=0.5)
lm = vision.PoseLandmarker.create_from_options(opts)

ts, L = [], []
n = 0; fsz = W * H * 3
while True:
    buf = proc.stdout.read(fsz)
    if len(buf) < fsz: break
    img = np.frombuffer(buf, np.uint8).reshape(H, W, 3)
    t = n / a.fps
    res = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=img), int(round(t * 1000)))
    arr = np.full((33, 5), np.nan, np.float32)
    if res.pose_landmarks:
        for i, p in enumerate(res.pose_landmarks[0]):
            arr[i] = (p.x, p.y, p.z, p.visibility, p.presence)
    ts.append(t); L.append(arr); n += 1
    if n % 120 == 0: print(f"{n} frames", file=sys.stderr, flush=True)
proc.wait(); lm.close()
np.savez_compressed(a.out, t=np.array(ts), lm=np.stack(L), crop=np.array([x0, y0, x1, y1]), size=np.array([W, H]))
print(f"done {n} frames, {np.isnan(np.stack(L)[:,0,0]).sum()} without pose")
