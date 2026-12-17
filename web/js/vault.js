/* 舞迹 · vault
 * Everything personal (line data, captions, videos) is stored encrypted with
 * AES-256-GCM under one random content key. That key is itself stored only
 * wrapped (encrypted) with a key derived from the password by PBKDF2-SHA-256.
 * The password is never stored anywhere; decryption happens in the browser.
 *
 * Two ways to get the encrypted bytes:
 *   - hosted folder: fetch("data/<name>")
 *   - single offline file: <script type="application/octet-stream" data-f="<name>"> blocks (base64)
 */
(function () {
  "use strict";
  const enc = new TextEncoder();

  function b64(s) {
    const bin = atob(s), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  const domReady = new Promise((r) => document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", r) : r());
  function inlineBlock(name) {
    return document.querySelector(`script[type="application/octet-stream"][data-f="${name}"]`);
  }
  const isInline = () => !!document.querySelector('meta[name="wuji-inline"]');

  async function bytes(name) {
    if (isInline()) {
      await domReady;
      const el = inlineBlock(name);
      if (!el) throw new Error("missing " + name);
      return b64(el.textContent.trim());
    }
    const r = await fetch("data/" + name, { cache: "force-cache" });
    if (!r.ok) throw new Error("http " + r.status);
    return new Uint8Array(await r.arrayBuffer());
  }

  async function vaultInfo() {
    if (isInline()) {
      await domReady;
      return JSON.parse(inlineBlock("vault.json").textContent);
    }
    const r = await fetch("data/vault.json", { cache: "no-cache" });
    if (!r.ok) throw new Error("http " + r.status);
    return r.json();
  }

  /** Returns the content key, or null if the password is wrong. */
  async function unlock(password) {
    const v = await vaultInfo();
    const base = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    const kek = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: b64(v.salt), iterations: v.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    let raw;
    try { raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(v.iv) }, kek, b64(v.wrapped)); }
    catch (e) { return null; }
    return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  }

  /** For a build made without a password: the content key, else null. */
  async function openKey() {
    const v = await vaultInfo();
    return v.open ? crypto.subtle.importKey("raw", b64(v.open), "AES-GCM", false, ["decrypt"]) : null;
  }

  /** Decrypt a stored file: 12-byte IV followed by ciphertext+tag. */
  async function open(key, name) {
    const b = await bytes(name);
    return crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12) }, key, b.subarray(12));
  }

  window.Vault = { unlock, open, openKey };
})();
