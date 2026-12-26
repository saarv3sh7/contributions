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
<title>Sign in to Contributions</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: light dark; --bg: #f4f4f6; --panel: #fff; --field: #fff; --line: #e1dfe5; --ink: #2c2c2e; --ink-2: #4a4a4e;
          --ink-3: #6b6b70; --accent: #dcf365; --accent-ink: #2c2c2e; --red: #c4271b; --focus: #2c2c2e; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1c1c1e; --panel: #2c2c2e; --field: #242426; --line: #3a3a3c; --ink: #fbfbfb;
          --ink-2: #cbcdd5; --ink-3: #a1a1a6; --red: #ff7b72; --focus: #dcf365; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
         gap: 1.5rem; padding: 2rem 1rem; background: var(--bg); color: var(--ink);
         font: 16px/1.5 Geist, system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
  .brand { display: flex; flex-direction: column; align-items: center; gap: .75rem; }
  .mark { width: 3.5rem; height: 3.5rem; border-radius: 1rem; background: var(--accent); color: var(--accent-ink);
          display: grid; place-items: center; font-weight: 600; font-size: 24px; letter-spacing: -0.02em; }
  .brand b { font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
  form { width: min(23rem, 100%); background: var(--panel); border: 1px solid var(--line); border-radius: .875rem;
         padding: 1.75rem 1.5rem 1.5rem; box-shadow: 0 1px 2px rgb(44 44 46 / 5%); }
  label { display: block; font-size: 13px; font-weight: 500; color: var(--ink-2); margin: 0 0 .375rem; }
  .field { position: relative; margin-bottom: 1rem; }
  input[type=text], input[type=password] { width: 100%; font: inherit; font-size: 16px; color: var(--ink); background: var(--field);
          border: 1px solid var(--line); border-radius: .5rem; padding: .625rem .75rem; min-height: 2.75rem; transition: border-color .15s; }
  input:hover { border-color: var(--ink-3); }
  .pw input { padding-right: 4.25rem; }
  .reveal { position: absolute; right: .25rem; bottom: .25rem; height: 2.25rem; padding: 0 .75rem; border: 0; border-radius: .375rem;
            background: none; color: var(--ink-3); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
  .reveal:hover { color: var(--ink); }
  :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  input:focus-visible { outline-offset: 0; border-color: transparent; }
  .submit { width: 100%; margin-top: .5rem; min-height: 2.75rem; border: 0; border-radius: .5rem; background: var(--accent);
            color: var(--accent-ink); font: inherit; font-weight: 600; cursor: pointer; transition: filter .15s, transform .1s ease-out; }
  .submit:hover { filter: brightness(.97); }
  .submit:active { transform: scale(.985); }
  .submit:disabled { opacity: .65; cursor: progress; }
  .remember { display: flex; align-items: center; gap: .5rem; margin-top: 1rem; font-size: 14px; color: var(--ink-2); cursor: pointer; }
  .remember input { width: 1.125rem; height: 1.125rem; margin: 0; accent-color: var(--ink); }
  .err { color: var(--red); font-size: 14px; margin: .875rem 0 0; min-height: 1.3em; }
  .note { font-size: 13px; color: var(--ink-3); margin: 0; text-align: center; }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style>
</head>
<body>
<div class="brand"><span class="mark" aria-hidden="true">C</span><b>Contributions</b></div>
<form id="f" novalidate>
  <div class="field"><label for="u">Username</label><input id="u" name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required></div>
  <div class="field pw"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
    <button class="reveal" id="r" type="button" aria-controls="p" aria-pressed="false">Show</button></div>
  <button class="submit" id="b" type="submit">Sign in</button>
  <label class="remember"><input id="m" type="checkbox"> Remember me on this device</label>
  <p class="err" id="e" role="alert" aria-live="assertive"></p>
</form>
<p class="note">Private page. Sign in to view.</p>
<script>
{
const S = "${b64(salt)}", I = "${b64(iv)}", D = "${b64(new Uint8Array(data))}", N = ${ITER}, K = "k:" + S;
const $ = id => document.getElementById(id);
const bin = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const loaded = new Promise(r => document.readyState === "complete" ? r() : addEventListener("load", r, { once: true }));
const show = async html => { await loaded; document.open(); document.write(html); document.close(); };
const open = async raw => {
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bin(I) }, key, bin(D)));
};
const get = st => { try { return st.getItem(K); } catch (e) { return null; } };
const saved = get(sessionStorage) || get(localStorage);
if (saved) { document.body.style.visibility = "hidden"; open(bin(saved)).then(show).catch(() => { document.body.style.visibility = ""; }); }
$("r").addEventListener("click", () => {
  const on = $("p").type === "password";
  $("p").type = on ? "text" : "password"; $("r").textContent = on ? "Hide" : "Show"; $("r").setAttribute("aria-pressed", on);
});
$("f").addEventListener("submit", async e => {
  e.preventDefault();
  const b = $("b"), err = $("e");
  if (!$("u").value || !$("p").value) { err.textContent = "Enter your username and password."; return; }
  b.disabled = true; b.textContent = "Signing in…"; err.textContent = "";
  try {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode($("u").value + ":" + $("p").value), "PBKDF2", false, ["deriveBits"]);
    const raw = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: bin(S), iterations: N, hash: "SHA-256" }, base, 256));
    const html = await open(raw);
    try { ($("m").checked ? localStorage : sessionStorage).setItem(K, btoa(String.fromCharCode(...raw))); } catch (x) {}
    await show(html);
  } catch (x) {
    err.textContent = "That username and password don't match. Try again.";
    b.disabled = false; b.textContent = "Sign in"; $("p").select();
  }
});
}
</script>
</body>
</html>
`);
console.log(`locked ${file}`);
