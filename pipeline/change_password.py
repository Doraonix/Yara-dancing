"""Change the access password without rebuilding.

  python change_password.py dist/site            (hosted folder: rewrites data/vault.json)
  python change_password.py dist/舞迹.html        (single file: rewrites its vault block)

Asks for the current and the new password. Only the wrapped key changes; the
encrypted films and data stay as they are.
"""
import base64, getpass, json, os, re, secrets, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from cryptography.exceptions import InvalidTag

def kek(pw, salt, it):
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=it).derive(pw.encode("utf-8"))

def rewrap(v, old, new):
    K = AESGCM(kek(old, base64.b64decode(v["salt"]), v["iter"])).decrypt(base64.b64decode(v["iv"]), base64.b64decode(v["wrapped"]), None)
    salt, iv = secrets.token_bytes(16), secrets.token_bytes(12)
    return dict(v, salt=base64.b64encode(salt).decode(), iv=base64.b64encode(iv).decode(),
                wrapped=base64.b64encode(AESGCM(kek(new, salt, v["iter"])).encrypt(iv, K, None)).decode())

target = sys.argv[1]
old = os.environ.get("WUJI_OLD") or getpass.getpass("现在的口令: ")
new = os.environ.get("WUJI_NEW") or getpass.getpass("新口令: ")
if not os.environ.get("WUJI_NEW") and getpass.getpass("再输入一次新口令: ") != new: sys.exit("两次输入不一致")
if len(new) < 6: sys.exit("口令太短：至少 6 位")
try:
    if os.path.isdir(target):
        p = os.path.join(target, "data", "vault.json")
        json.dump(rewrap(json.load(open(p)), old, new), open(p, "w"))
    else:
        html = open(target, encoding="utf-8").read()
        m = re.search(r'(<script type="application/octet-stream" data-f="vault.json">)(.*?)(</script>)', html, re.S)
        html = html[:m.start(2)] + json.dumps(rewrap(json.loads(m.group(2)), old, new)) + html[m.end(2):]
        open(target, "w", encoding="utf-8").write(html)
except InvalidTag:
    sys.exit("现在的口令不对，什么都没有改")
print("口令已更换")
