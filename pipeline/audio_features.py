"""Musical timing for one encoded film, used to make the pages move with the music.

  python audio_features.py film.mp4 out.json

The film is already trimmed, so its time 0 is the drawing's time 0.
Output (seconds):
  onsets  [[t, strength 0..1], ...]   percussive attacks
  beats   [t, ...]                    beat grid
  stops   [[t0, t1], ...]             near-silent breaks (≥ 0.06 s, 14 dB under the median)
  bass    [0..100, ...] at 30 Hz      low-frequency energy envelope
  tempo   bpm
Runs locally (ffmpeg + librosa); nothing leaves the machine.
"""
import json, subprocess, sys, tempfile, os
import numpy as np
import librosa


def analyse(mp4):
    with tempfile.TemporaryDirectory() as td:
        wav = os.path.join(td, "a.wav")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", mp4, "-ac", "1", "-ar", "22050", wav], check=True)
        y, sr = librosa.load(wav, sr=22050)
    hop = 512
    env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    fr = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=hop, backtrack=False)
    peak = np.percentile(env, 99) or 1.0
    onsets = [[round(float(librosa.frames_to_time(f, sr=sr, hop_length=hop)), 3), round(float(min(1, env[f] / peak)), 3)] for f in fr]
    tempo, bf = librosa.beat.beat_track(onset_envelope=env, sr=sr, hop_length=hop)
    beats = [round(float(t), 3) for t in librosa.frames_to_time(bf, sr=sr, hop_length=hop)]
    # stops: frames far below the typical loudness
    rms = librosa.feature.rms(y=y, hop_length=hop)[0]
    db = 20 * np.log10(rms + 1e-7)
    quiet = db < np.median(db) - 14
    stops, i, ft = [], 0, hop / sr
    while i < len(quiet):
        if quiet[i]:
            j = i
            while j < len(quiet) and quiet[j]: j += 1
            if (j - i) * ft >= 0.06: stops.append([round(i * ft, 3), round(j * ft, 3)])
            i = j
        else: i += 1
    # bass envelope at 30 Hz
    S = np.abs(librosa.stft(y, n_fft=2048, hop_length=hop))
    f = librosa.fft_frequencies(sr=sr, n_fft=2048)
    lo = np.sqrt((S[f < 150] ** 2).sum(0))
    lo = lo / (np.percentile(lo, 98) or 1)
    tt = np.arange(len(lo)) * ft
    grid = np.arange(0, len(y) / sr, 1 / 30)
    bass = np.clip(np.interp(grid, tt, lo), 0, 1)
    return {"onsets": onsets, "beats": beats, "stops": stops,
            "bass": [int(round(v * 100)) for v in bass], "tempo": round(float(np.atleast_1d(tempo)[0]), 1)}


if __name__ == "__main__":
    out = analyse(sys.argv[1])
    json.dump(out, open(sys.argv[2], "w"), separators=(",", ":"))
    print(f"tempo {out['tempo']}, {len(out['onsets'])} onsets, {len(out['stops'])} stops")
