"""Clean raw MediaPipe landmarks into smooth wrist/ankle trajectories.

Steps (per dance, within the trimmed time window):
  1. Left/right swap repair: MediaPipe occasionally swaps the left and right
     limb for a frame or two. Each frame we keep or swap the pair, whichever
     continues the previous frame better (only when clearly better).
  2. Rejection: points with low visibility, points outside the frame, and
     points far from a short running median (spikes) are dropped.
  3. Gap filling: gaps up to MAX_GAP seconds are filled with monotone cubic
     (PCHIP) interpolation; longer gaps break the stroke.
  4. Smoothing: a speed-adaptive One Euro filter run forward and backward and
     averaged (zero phase lag), so slow passages are steady and fast flicks
     keep their shape.

Usage: python clean_tracks.py RAW.npz OUT.json --t0 0.8 --t1 14.85 [--report]
Output coordinates are normalised to the cropped video frame (0..1).
"""
import argparse, json, math
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import median_filter

JOINTS = {"lw": 15, "rw": 16, "la": 27, "ra": 28}
PAIRS = [("lw", "rw"), ("la", "ra")]
VIS_MIN = {"lw": 0.35, "rw": 0.35, "la": 0.25, "ra": 0.25}
MAX_GAP = 0.30          # seconds
SPIKE_TORSO = 0.35      # deviation from running median, in torso lengths


def one_euro(x, fps, min_cutoff, beta, d_cutoff=1.0):
    def alpha(cut):
        tau = 1.0 / (2 * math.pi * cut); te = 1.0 / fps
        return 1.0 / (1.0 + tau / te)
    out = np.empty_like(x); out[0] = x[0]; dx_prev = np.zeros(x.shape[1])
    for i in range(1, len(x)):
        dx = (x[i] - out[i - 1]) * fps
        a_d = alpha(d_cutoff); dx_hat = a_d * dx + (1 - a_d) * dx_prev
        cut = min_cutoff + beta * np.linalg.norm(dx_hat)
        a = alpha(cut); out[i] = a * x[i] + (1 - a) * out[i - 1]; dx_prev = dx_hat
    return out


def zero_phase_euro(seg, fps, min_cutoff, beta):
    f = one_euro(seg, fps, min_cutoff, beta)
    b = one_euro(seg[::-1], fps, min_cutoff, beta)[::-1]
    return (f + b) / 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("raw"); ap.add_argument("out")
    ap.add_argument("--t0", type=float, required=True); ap.add_argument("--t1", type=float, required=True)
    ap.add_argument("--report", action="store_true")
    a = ap.parse_args()

    d = np.load(a.raw); t = d["t"]; L = d["lm"].copy(); W, H = d["size"]
    fps = round(1 / np.median(np.diff(t)))
    m = (t >= a.t0) & (t <= a.t1); t = t[m] - a.t0; L = L[m]; n = len(t)
    px = np.array([W, H], float)

    sh = (L[:, 11, :2] + L[:, 12, :2]) / 2; hp = (L[:, 23, :2] + L[:, 24, :2]) / 2
    torso = float(np.nanmedian(np.linalg.norm((sh - hp) * px, axis=1)))

    P = {k: L[:, j, :2].astype(float) * px for k, j in JOINTS.items()}
    V = {k: L[:, j, 3].astype(float) for k, j in JOINTS.items()}
    report = {"frames": n, "fps": fps, "torso_px": round(torso, 1), "swaps": {}, "rejected": {}, "filled": {}, "breaks": {}}

    # 1. swap repair: 2-state Viterbi (labels as given / swapped) minimising the
    #    total frame-to-frame travel of both joints, with a small prior towards
    #    MediaPipe's own labels. Global, so one bad frame cannot cascade.
    for a_, b_ in PAIRS:
        A, B = P[a_].copy(), P[b_].copy()
        for arr in (A, B):
            bad = np.isnan(arr).any(1)
            if bad.all(): continue
            for c in range(2):
                arr[bad, c] = np.interp(np.where(bad)[0], np.where(~bad)[0], arr[~bad, c])
        st = [np.stack([A, B], 1), np.stack([B, A], 1)]  # state -> (n,2,2)
        prior = np.array([0.0, 0.03 * torso])
        cost = prior.copy(); back = np.zeros((n, 2), int)
        for i in range(1, n):
            new = np.empty(2)
            for s in range(2):
                c = [cost[r] + np.linalg.norm(st[s][i] - st[r][i - 1], axis=1).sum() for r in range(2)]
                back[i, s] = int(np.argmin(c)); new[s] = min(c) + prior[s]
            cost = new
        s = int(np.argmin(cost)); path = np.zeros(n, int)
        for i in range(n - 1, -1, -1):
            path[i] = s; s = back[i, s]
        sw = path == 1
        P[a_][sw], P[b_][sw] = P[b_][sw].copy(), P[a_][sw].copy()
        va, vb = V[a_].copy(), V[b_].copy(); V[a_][sw], V[b_][sw] = vb[sw], va[sw]
        report["swaps"][a_ + "/" + b_] = int(sw.sum())

    out = {}
    for k in JOINTS:
        p = P[k].copy(); v = V[k]
        bad = np.isnan(p).any(1) | (v < VIS_MIN[k])
        bad |= (p[:, 0] < -0.03 * W) | (p[:, 0] > 1.03 * W) | (p[:, 1] < -0.03 * H) | (p[:, 1] > 1.03 * H)
        # 2. spike rejection against running median (computed on provisionally good points)
        q = p.copy(); q[bad] = np.nan
        idx = np.arange(n); good = ~bad
        if good.sum() > 4:
            for c in range(2):
                q[bad, c] = np.interp(idx[bad], idx[good], q[good, c])
            med = median_filter(q, size=(9, 1), mode="nearest")
            dev = np.linalg.norm(q - med, axis=1)
            spikes = (dev > SPIKE_TORSO * torso) & good
            bad |= spikes
        report["rejected"][k] = int(bad.sum())
        # 3. gap filling / stroke breaking
        good = ~bad; segs = []; filled = 0; breaks = 0
        gi = np.where(good)[0]
        if len(gi) < 4:
            out[k] = []; continue
        start = gi[0]
        for i0, i1 in zip(gi[:-1], gi[1:]):
            if (i1 - i0) / fps > MAX_GAP:
                segs.append((start, i0)); start = i1; breaks += 1
            elif i1 - i0 > 1:
                filled += i1 - i0 - 1
        segs.append((start, gi[-1]))
        strokes = []
        for s0, s1 in segs:
            if s1 - s0 < 6: continue
            ii = np.arange(s0, s1 + 1); g = good[ii]
            f = PchipInterpolator(ii[g], p[ii[g]], axis=0)
            seg = f(ii)
            # 4. zero-phase speed-adaptive smoothing (units: torso lengths)
            seg = zero_phase_euro(seg / torso, fps, min_cutoff=2.2, beta=0.25) * torso
            strokes.append({"i0": int(s0), "xy": (seg / px).round(4).tolist()})
        report["filled"][k] = int(filled); report["breaks"][k] = breaks
        out[k] = strokes

    res = {"fps": fps, "duration": round(float(t[-1]), 3), "t0": a.t0, "t1": a.t1,
           "aspect": round(float(W) / float(H), 5), "torso": round(torso / H, 4), "tracks": out,
           "quality": {k: round(1 - report["rejected"].get(k, n) / n, 3) for k in JOINTS}}
    json.dump(res, open(a.out, "w"), separators=(",", ":"))
    if a.report:
        print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
