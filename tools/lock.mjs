// Encrypts site/index.html into a login page: AES-256-GCM, key = PBKDF2-SHA256(user:password).
// Needs PAGE_USER and PAGE_PASSWORD; refuses to run without them so nothing ships unlocked.
import { readFileSync, writeFileSync } from "node:fs";
import { webcrypto as wc } from "node:crypto";

const file = process.argv[2] || "site/index.html";
const user = process.env.PAGE_USER, pass = process.env.PAGE_PASSWORD;
if (!user || !pass) { console.error("PAGE_USER and PAGE_PASSWORD secrets are required"); process.exit(1); }

const ITER = 600000, enc = new TextEncoder(), b64 = b => Buffer.from(b).toString("base64");
const salt = wc.getRandomValues(new Uint8Array(16)), iv = wc.getRandomValues(new Uint8Array(12));
const base = await wc.subtle.importKey("raw", enc.encode(`${user}:${pass}`), "PBKDF2", false, ["deriveKey"]);
const key = await wc.subtle.deriveKey({ name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" }, base,
  { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
const data = await wc.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(readFileSync(file, "utf8")));

writeFileSync(file, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Sign in</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: light dark; --bg: #fbfbfb; --panel: #fff; --line: #eae8ec; --ink: #2c2c2e; --ink-3: #6b6b70; --accent: #dcf365; --red: #c4271b; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1c1c1e; --panel: #2c2c2e; --line: #3a3a3c; --ink: #fbfbfb; --ink-3: #a1a1a6; --red: #ff7b72; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--ink);
         font: 16px/1.5 Geist, system-ui, -apple-system, "Segoe UI", sans-serif; padding: 1rem; }
  form { width: min(22rem, 100%); background: var(--panel); border: 1px solid var(--line); border-radius: 1rem; padding: 1.75rem; }
  .mark { width: 2rem; height: 2rem; border-radius: .5rem; background: var(--accent); color: #2c2c2e; display: grid; place-items: center; font-weight: 600; font-size: 14px; }
  h1 { font-size: 20px; letter-spacing: -0.02em; margin: 1rem 0 1.25rem; }
  label { display: block; font-size: 13px; color: var(--ink-3); margin: .875rem 0 .375rem; }
  input { width: 100%; font: inherit; font-size: 16px; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: .625rem; padding: .625rem .75rem; min-height: 2.75rem; }
  input:focus-visible, button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
  button { width: 100%; margin-top: 1.25rem; min-height: 2.75rem; border: 0; border-radius: .625rem; background: var(--accent); color: #2c2c2e; font: inherit; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: .6; cursor: progress; }
  .err { color: var(--red); font-size: 14px; min-height: 1.5em; margin: .75rem 0 0; }
</style>
</head>
<body>
<form id="f">
  <div class="mark" aria-hidden="true">C</div>
  <h1>Sign in</h1>
  <label for="u">Username</label><input id="u" name="username" autocomplete="username" required>
  <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
  <button id="b" type="submit">Sign in</button>
  <p class="err" id="e" role="alert"></p>
</form>
<script>
{
const S = "${b64(salt)}", I = "${b64(iv)}", D = "${b64(new Uint8Array(data))}", N = ${ITER};
const bin = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const show = html => { document.open(); document.write(html); document.close(); };
const open = async raw => {
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bin(I) }, key, bin(D)));
};
const saved = (() => { try { return sessionStorage.getItem("k:" + S); } catch (e) { return null; } })();
if (saved) open(bin(saved)).then(show).catch(() => {});
document.getElementById("f").addEventListener("submit", async e => {
  e.preventDefault();
  const b = document.getElementById("b"), err = document.getElementById("e");
  b.disabled = true; b.textContent = "Checking…"; err.textContent = "";
  try {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(document.getElementById("u").value + ":" + document.getElementById("p").value), "PBKDF2", false, ["deriveBits"]);
    const raw = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: bin(S), iterations: N, hash: "SHA-256" }, base, 256));
    const html = await open(raw);
    try { sessionStorage.setItem("k:" + S, btoa(String.fromCharCode(...raw))); } catch (e) {}
    show(html);
  } catch (x) {
    err.textContent = "Wrong username or password.";
    b.disabled = false; b.textContent = "Sign in"; document.getElementById("p").select();
  }
});
}
</script>
</body>
</html>
`);
console.log(`locked ${file}`);
