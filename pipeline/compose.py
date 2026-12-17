"""Turn cleaned trajectories into a sparse, readable composition.

Why the first version looked tangled: every frame of all four limbs was drawn,
so 14 s of motion piled up on the same small area; stepping in place left
knots of tiny loops; and the four limbs had nearly the same weight.

Here each limb's path is
  1. smoothed once more (Gaussian, ~70 ms) to drop small wobbles while keeping
     the main direction of each gesture;
  2. cut into phrases at natural pauses (dips in speed);
  3. scored: big, clear, flowing gestures score high; small or knotted ones low;
  4. selected greedily under a budget, skipping phrases that would cover the
     same area as phrases already chosen.

Roles give the hierarchy: "lead" (the more expressive wrist), "second" (the
other wrist) and "ground" (ankles). The best phrase becomes the "signature",
the single stroke shown on the wall at first.

Usage: python compose.py CLEAN.json OUT.json [--report]
"""
import argparse, json, math
import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks

LIMB_WEIGHT = {"lw": 1.0, "rw": 1.0, "la": 0.5, "ra": 0.5}


def raster(xy, aspect, n=72, r=1):
    """Coarse occupancy grid of a path, for overlap tests."""
    W, H = int(n * aspect) + 1, n
    g = np.zeros((H + 2 * r, W + 2 * r), bool)
    for x, y in xy:
        cx, cy = int(np.clip(x, 0, 1) * W) + r, int(np.clip(y, 0, 1) * H) + r
        g[cy - r:cy + r + 1, cx - r:cx + r + 1] = True
    return g


def phrases_of(xy, fps, torso, aspect):
    """Split a path into phrases at speed dips; return list of (a, b) index ranges."""
    P = xy * np.array([aspect, 1.0]) / torso          # torso units, isotropic
    v = np.linalg.norm(np.gradient(P, axis=0), axis=1) * fps
    vs = gaussian_filter1d(v, 5)
    mins, _ = find_peaks(-vs, prominence=0.6, distance=int(0.3 * fps))
    cuts = [0] + list(mins) + [len(xy) - 1]
    segs = [(cuts[i], cuts[i + 1]) for i in range(len(cuts) - 1)]
    # trim near-still ends of each phrase (the limb resting)
    out = []
    for a, b in segs:
        while a < b and vs[a] < 0.35: a += 1
        while b > a and vs[b] < 0.35: b -= 1
        if (b - a) / fps >= 0.30: out.append((a, b))
    return out, P, vs


def score(P, a, b, fps):
    Q = P[a:b + 1]
    ext = float(np.linalg.norm(Q.max(0) - Q.min(0)))
    length = float(np.sum(np.linalg.norm(np.diff(Q, axis=0), axis=1)))
    tort = length / max(ext, 1e-6)
    # turning: total absolute heading change per unit length (knots turn a lot)
    d = np.diff(Q, axis=0); ang = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    turn = float(np.sum(np.abs(np.diff(ang)))) / max(length, 1e-6)
    s = ext ** 1.3 * math.exp(-max(0.0, tort - 1.8) / 1.0) * math.exp(-max(0.0, turn - 2.5) / 2.0)
    return s, dict(ext=round(ext, 2), length=round(length, 2), tort=round(tort, 2), turn=round(turn, 2),
                   dur=round((b - a) / fps, 2))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("clean"); ap.add_argument("out"); ap.add_argument("--report", action="store_true")
    a = ap.parse_args()
    C = json.load(open(a.clean)); fps = C["fps"]; asp = C["aspect"]; torso = C["torso"]
    D = C["duration"]

    cands, full = [], {}
    quality = C.get("quality", {})
    for limb, strokes in C["tracks"].items():
        full[limb] = []
        # a limb the model mostly lost (e.g. ankles hidden by wide trousers) is
        # kept for nothing but framing: its phrases would be guesses
        trusted = quality.get(limb, 1.0) >= 0.75
        for s in strokes:
            xy = np.array(s["xy"], float)
            if len(xy) < 12: continue
            xy = gaussian_filter1d(xy, 4.0, axis=0, mode="nearest")
            full[limb].append({"i0": s["i0"], "xy": xy.round(4).tolist()})
            segs, P, vs = phrases_of(xy, fps, torso, asp)
            for (p0, p1) in (segs if trusted else []):
                sc, info = score(P, p0, p1, fps)
                if info["ext"] < 0.8: continue
                cands.append(dict(limb=limb, i0=s["i0"] + p0, xy=xy[p0:p1 + 1],
                                  score=sc * LIMB_WEIGHT[limb], info=info))

    # budget scales gently with length
    budget = int(np.clip(round(3 + D / 4.5), 4, 8))
    max_ground = 2
    # greedy pick; re-rank each round so phrases spread across the dance in time
    chosen, union, pool = [], None, list(cands)
    while pool and len(chosen) < budget:
        def adj(c):
            if not chosen: return c["score"]
            dt = min(abs(c["i0"] - x["i0"]) for x in chosen) / fps
            return c["score"] * (0.55 + 0.45 * min(1.0, dt / 2.5))
        pool.sort(key=lambda c: -adj(c))
        c = pool.pop(0)
        if c["limb"] in ("la", "ra") and sum(x["limb"] in ("la", "ra") for x in chosen) >= max_ground: continue
        g = raster(c["xy"], asp)
        if union is not None:
            if (g & union).sum() / max(1, g.sum()) > 0.30: continue
            union |= g
        else:
            union = g
        chosen.append(c)

    # roles: lead = wrist with the larger chosen score
    wsum = {l: sum(c["score"] for c in chosen if c["limb"] == l) for l in ("lw", "rw")}
    lead = max(wsum, key=wsum.get)
    for c in chosen:
        c["role"] = "lead" if c["limb"] == lead else ("second" if c["limb"] in ("lw", "rw") else "ground")
    sig = max(range(len(chosen)), key=lambda i: chosen[i]["score"] if chosen[i]["role"] != "ground" else -1)
    chosen_sorted = sorted(range(len(chosen)), key=lambda i: chosen[i]["i0"])
    phrases = []
    for i in chosen_sorted:
        c = chosen[i]
        phrases.append({"limb": c["limb"], "role": c["role"], "i0": int(c["i0"]),
                        "xy": np.asarray(c["xy"]).round(4).tolist(), "sig": i == sig})

    out = {k: C[k] for k in ("fps", "duration", "aspect", "torso", "t0", "t1")}
    out["lead"] = lead
    # full smoothed lead-wrist path (30 fps) for the hovering brush tip
    out["tip"] = [{"i0": s["i0"] // 2, "xy": s["xy"][::2]} for s in full[lead]]
    out["tipfps"] = fps / 2
    out["phrases"] = phrases
    # bounding box of everything she did (for framing) and of the composition
    allxy = np.concatenate([np.array(s["xy"]) for l in full for s in full[l]])
    lo, hi = np.percentile(allxy, 1, axis=0), np.percentile(allxy, 99, axis=0)
    out["bodybox"] = [round(float(lo[0]), 4), round(float(lo[1]), 4), round(float(hi[0]), 4), round(float(hi[1]), 4)]
    pxy = np.concatenate([np.asarray(p["xy"]) for p in phrases])
    out["compbox"] = [round(float(v), 4) for v in (*pxy.min(0), *pxy.max(0))]
    json.dump(out, open(a.out, "w"), separators=(",", ":"))
    if a.report:
        tot = sum(sum(len(s["xy"]) for s in C["tracks"][l]) for l in C["tracks"])
        kept = sum(len(p["xy"]) for p in phrases)
        print(json.dumps({"candidates": len(cands), "budget": budget, "chosen": len(phrases), "lead": lead,
                          "frames_kept_pct": round(100 * kept / max(1, tot), 1),
                          "phrases": [dict(limb=c["limb"], t=round(c["i0"] / fps, 2), **c["info"], score=round(c["score"], 2))
                                      for c in sorted(chosen, key=lambda c: c["i0"])]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
