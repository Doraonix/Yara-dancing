"""Run the trajectory pipeline for every dance in a config file.

  python process.py wuji.json WORKDIR [--only ID]

For each dance: pose extraction (skipped if WORKDIR/tracks/ID.npz exists),
cleaning, phrase composition, and a debug overlay sheet for checking by eye.
All outputs stay in WORKDIR; nothing is sent anywhere.
"""
import argparse, json, os, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser(); ap.add_argument("config"); ap.add_argument("work"); ap.add_argument("--only")
ap.add_argument("--model", default=None)
a = ap.parse_args()
cfg = json.load(open(a.config)); W = a.work
os.makedirs(f"{W}/tracks", exist_ok=True); os.makedirs(f"{W}/check", exist_ok=True)
py = sys.executable
model = a.model or f"{W}/models/pose_landmarker_heavy.task"
base = os.path.dirname(os.path.abspath(a.config))
for d in cfg["dances"]:
    if a.only and d["id"] != a.only: continue
    i = d["id"]; src = os.path.join(base, d["src"]); crop = ",".join(map(str, d["crop"]))
    raw, clean, comp = f"{W}/tracks/{i}.npz", f"{W}/tracks/{i}.json", f"{W}/tracks/{i}.comp.json"
    if not os.path.exists(raw):
        subprocess.run([py, f"{here}/extract_pose.py", src, raw, "--crop", crop, "--model", model], check=True)
    r = subprocess.run([py, f"{here}/clean_tracks.py", raw, clean, "--t0", str(d["t0"]), "--t1", str(d["t1"]), "--report"],
                       check=True, capture_output=True, text=True)
    print(i, "clean", r.stdout.strip())
    r = subprocess.run([py, f"{here}/compose.py", clean, comp, "--report"], check=True, capture_output=True, text=True)
    rep = json.loads(r.stdout); print(i, "compose", {k: rep[k] for k in ("candidates", "chosen", "lead", "frames_kept_pct")})
    subprocess.run([py, f"{here}/debug_overlay.py", src, raw, clean, f"{W}/check/{i}.jpg", "--crop", crop, "--every", "1.0"], check=True)
