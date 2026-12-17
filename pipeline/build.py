"""Build the encrypted site.

  python build.py wuji.json WORKDIR OUTDIR [--fonts FONTDIR] [--iter 600000]

Asks for the password (twice) unless WUJI_PASSWORD is set in the environment.
The password is never written to disk.

Produces
  OUTDIR/site/        folder for private hosting (index.html, data/…)
  OUTDIR/舞迹.html     the same thing as one self-contained offline file

What is encrypted (AES-256-GCM, one random content key):
  data/m.bin          titles, dates, captions, line data
  data/v/<random>.bin each film
The content key is stored only wrapped with a key derived from the password
(PBKDF2-SHA-256) in data/vault.json. Nothing readable about her is in the clear.
"""
import argparse, base64, getpass, hashlib, json, os, re, secrets, shutil, subprocess, sys

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "..", "web")
JS_FILES = ("tex.js", "ink.js", "styles.js", "vault.js", "app.js")
b64 = lambda b: base64.b64encode(b).decode()


def kek_from(password, salt, iters):
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iters).derive(password.encode("utf-8"))


def seal(key, data):
    iv = secrets.token_bytes(12)
    return iv + AESGCM(key).encrypt(iv, data, None)


def encode_video(src, out, crop, t0, t1):
    x0, y0, x1, y1 = crop
    w, h = x1 - x0, y1 - y0
    W = min(720, w) // 2 * 2
    vf = f"crop={w}:{h}:{x0}:{y0},scale={W}:-2:flags=lanczos,fps=30"
    cmd = ["ffmpeg", "-v", "error", "-y", "-ss", f"{t0:.3f}", "-i", src, "-t", f"{t1 - t0:.3f}", "-vf", vf,
           "-c:v", "libx264", "-preset", "slow", "-crf", "22", "-profile:v", "high", "-level", "4.0",
           "-pix_fmt", "yuv420p", "-g", "60", "-c:a", "aac", "-b:a", "128k", "-ac", "2",
           "-movflags", "+faststart", "-map_metadata", "-1", out]
    subprocess.run(cmd, check=True)


def subset_fonts(fontdir, outdir, text):
    os.makedirs(outdir, exist_ok=True)
    py = sys.executable
    chars = "".join(sorted(set(text + "0123456789No.·，。、：；！？“”‘’（）《》—…　 ")))
    jobs = [("NotoSerifSC[wght].ttf", "wuji-sc.woff2", chars),
            ("CormorantGaramond[wght].ttf", "wuji-latin.woff2", None),
            ("CormorantGaramond-Italic[wght].ttf", "wuji-latin-italic.woff2", None)]
    for src, dst, ch in jobs:
        p = os.path.join(fontdir, src)
        if not os.path.exists(p):
            p = os.path.join(fontdir, src.replace("[", "%5B").replace("]", "%5D"))
        args = [py, "-m", "fontTools.subset", p, f"--output-file={os.path.join(outdir, dst)}", "--flavor=woff2",
                "--layout-features=kern,liga,onum,lnum,pnum,tnum,palt,vert,vrt2", "--no-hinting", "--desubroutinize"]
        args.append(f"--text={ch}" if ch else "--unicodes=U+0020-007E,U+00A0-00FF,U+2018-201F,U+2013-2014,U+2026,U+2032-2033")
        subprocess.run(args, check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("config"); ap.add_argument("work"); ap.add_argument("out")
    ap.add_argument("--fonts", default=None); ap.add_argument("--iter", type=int, default=600000)
    ap.add_argument("--open", action="store_true", help="no password: the page opens straight onto the wall")
    a = ap.parse_args()
    cfg = json.load(open(a.config)); base = os.path.dirname(os.path.abspath(a.config))
    fontdir = a.fonts or os.path.join(a.work, "fonts")

    pw = "-" * 6 if a.open else os.environ.get("WUJI_PASSWORD")
    if not pw:
        pw = getpass.getpass("设置访问口令: "); pw2 = getpass.getpass("再输入一次: ")
        if pw != pw2: sys.exit("两次输入不一致")
    if len(pw) < 6: sys.exit("口令太短：至少 6 位，建议 10 位以上、不容易被猜到")

    site = os.path.join(a.out, "site")
    if os.path.exists(site): shutil.rmtree(site)
    os.makedirs(os.path.join(site, "data", "v"))
    vdir = os.path.join(a.work, "video"); os.makedirs(vdir, exist_ok=True)

    K = AESGCM.generate_key(bit_length=256)
    dances, files = [], {}
    for d in cfg["dances"]:
        comp = json.load(open(os.path.join(a.work, "tracks", d["id"] + ".comp.json")))
        tag = hashlib.sha1(json.dumps([d["src"], d["crop"], d["t0"], d["t1"]]).encode()).hexdigest()[:8]
        mp4 = os.path.join(vdir, f"{d['id']}-{tag}.mp4")
        if not os.path.exists(mp4):
            print("encode", d["id"]); encode_video(os.path.join(base, d["src"]), mp4, d["crop"], d["t0"], d["t1"])
        au = mp4[:-4] + ".audio.json"
        if not os.path.exists(au):
            subprocess.run([sys.executable, os.path.join(HERE, "audio_features.py"), mp4, au], check=True)
        name = "v/" + secrets.token_hex(8) + ".bin"
        blob = seal(K, open(mp4, "rb").read())
        open(os.path.join(site, "data", name), "wb").write(blob); files[name] = blob
        entry = {k: comp[k] for k in ("fps", "duration", "aspect", "phrases", "tip", "tipfps", "lead", "bodybox", "compbox")}
        entry.update(style=d.get("style", "sumi"), name=d.get("name", ""),
                     date=d.get("date", ""), line=d.get("line", ""), video=name,
                     au=json.load(open(au)))
        # stable id for "seen" memory across rebuilds, without exposing file names
        entry["id"] = hashlib.sha256(("wuji" + d["id"]).encode()).hexdigest()[:10]
        dances.append(entry)
        print(f"  {d['id']}: {os.path.getsize(mp4) / 1e6:.1f} MB, {len(comp['phrases'])} phrases")

    manifest = json.dumps({"title": cfg.get("title", "舞迹"), "dances": dances}, ensure_ascii=False, separators=(",", ":")).encode()
    files["m.bin"] = seal(K, manifest)
    open(os.path.join(site, "data", "m.bin"), "wb").write(files["m.bin"])
    salt = secrets.token_bytes(16); iv = secrets.token_bytes(12)
    vault = {"v": 1, "kdf": "PBKDF2-SHA256", "iter": a.iter, "salt": b64(salt), "iv": b64(iv),
             "wrapped": b64(AESGCM(kek_from(pw, salt, a.iter)).encrypt(iv, K, None))}
    if a.open:  # no password: the content key is stored as is
        vault = {"v": 1, "open": b64(K)}
    json.dump(vault, open(os.path.join(site, "data", "vault.json"), "w"))
    del pw, K

    # page code
    for sub in ("css", "js"):
        shutil.copytree(os.path.join(WEB, sub), os.path.join(site, sub))
    shutil.copy(os.path.join(WEB, "index.html"), site)
    build_id = hashlib.sha1(b"".join(files[k] for k in sorted(files))[:1 << 20] + manifest[:64]).hexdigest()[:10]
    sw = open(os.path.join(WEB, "sw.js")).read().replace("__BUILD__", build_id)
    missing = [f for f in JS_FILES if f'"js/{f}"' not in sw]
    if missing: sys.exit(f"sw.js offline list is missing: {', '.join(missing)}")
    open(os.path.join(site, "sw.js"), "w").write(sw)
    open(os.path.join(site, "robots.txt"), "w").write("User-agent: *\nDisallow: /\n")
    shutil.copy(os.path.join(WEB, "tools", "change-password.html"), os.path.join(a.out, "改口令.html"))
    text = open(os.path.join(WEB, "index.html"), encoding="utf-8").read()
    text += "".join(open(os.path.join(WEB, "js", f), encoding="utf-8").read() for f in JS_FILES)
    text += "".join(d.get("date", "") + d.get("line", "") + d.get("name", "") for d in cfg["dances"]) + cfg.get("title", "")
    subset_fonts(fontdir, os.path.join(site, "fonts"), re.sub(r"[\x00-\x7f]", "", text))

    # single offline file
    html = open(os.path.join(site, "index.html"), encoding="utf-8").read()
    css = open(os.path.join(site, "css", "style.css"), encoding="utf-8").read()
    for f in ("wuji-sc", "wuji-latin", "wuji-latin-italic"):
        data = b64(open(os.path.join(site, "fonts", f + ".woff2"), "rb").read())
        css = css.replace(f"url(../fonts/{f}.woff2)", f"url(data:font/woff2;base64,{data})")
    html = html.replace('<link rel="stylesheet" href="css/style.css">', "<style>\n" + css + "\n</style>")
    html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="wuji-inline" content="1">')
    for js in (f[:-3] for f in JS_FILES):
        code = open(os.path.join(site, "js", js + ".js"), encoding="utf-8").read().replace("</script", "<\\/script")
        html = html.replace(f'<script src="js/{js}.js"></script>', "<script>\n" + code + "\n</script>")
    blocks = [f'<script type="application/octet-stream" data-f="vault.json">{json.dumps(vault)}</script>']
    blocks += [f'<script type="application/octet-stream" data-f="{k}">{b64(v)}</script>' for k, v in files.items()]
    html = html.replace("</body>", "\n".join(blocks) + "\n</body>")
    single = os.path.join(a.out, cfg.get("title", "舞迹") + ".html")
    open(single, "w", encoding="utf-8").write(html)
    size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(site) for f in fs)
    print(f"site: {site} ({size / 1e6:.1f} MB)\nsingle file: {single} ({os.path.getsize(single) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
