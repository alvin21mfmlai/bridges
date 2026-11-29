// Password gate for the whole prototype (Vercel Routing Middleware, works on the Hobby plan).
//
// Vercel runs this before every request: the page, the scripts and every data file. A visitor who
// isn't signed in gets a small page asking for the team password (no username). The right password
// sets a signed cookie, and that browser stays signed in for DAYS days. Visiting /logout signs it out.
//
// The password is NOT in this repo. It lives in the Vercel project's environment variable
// SITE_PASSWORD (Settings > Environment Variables). Changing it signs everyone out. If SITE_PASSWORD
// is missing, the site stays locked for everyone (it never opens up).

const DAYS = 7; // how long a browser stays signed in
const COOKIE = "bdm_access";
const OPEN = new Set(["/assets/BentleySystemsBlackLogo.png"]); // the logo on the sign-in page
const enc = new TextEncoder();

// compares two strings in constant time, so the password can't be guessed from response times
function same(a, b) {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}

// the cookie holds its expiry time and a signature made with the password, so it can't be forged
// and stops working when the password changes
async function token(pw, exp) {
  const key = await crypto.subtle.importKey("raw", enc.encode(`bdm-gate|${pw}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`v1|${exp}`)));
  return `${exp}.${Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
async function signedIn(request, pw) {
  const m = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  const t = m ? m[1] : "", exp = t.split(".")[0];
  if (!/^\d{9,11}$/.test(exp) || +exp < Date.now() / 1000) return false;
  return same(t, await token(pw, exp));
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const noStore = { "cache-control": "no-store" };

function page(status, error = "", next = "/") {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sign in | Bridge Deterioration Modeling | Bentley Systems</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;600;700&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;background:#eef0f1;color:#242424;font:14px/1.5 "Noto Sans","Open Sans",system-ui,"Segoe UI",sans-serif}
.card{width:100%;max-width:380px;background:#fff;border-radius:8px;box-shadow:0 1px 10px rgba(0,0,0,.18);padding:28px 28px 24px;border-top:4px solid #0071b8}
.logo{height:26px;display:block;margin-bottom:18px}
h1{font-size:20px;font-weight:700;margin:0 0 6px}
p{margin:0 0 18px;color:#595959}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;font:inherit;padding:9px 11px;border:1px solid #b3bcc1;border-radius:4px}
input:focus{outline:2px solid #008ae0;outline-offset:1px;border-color:#0071b8}
button{margin-top:14px;width:100%;font:inherit;font-weight:600;color:#fff;background:#0071b8;border:0;border-radius:4px;padding:10px 12px;cursor:pointer}
button:hover{background:#00568f}
.err{margin:12px 0 0;color:#c52b26;font-weight:600}
footer{color:#595959;font-size:12.5px;text-align:center}
</style>
</head>
<body>
<main class="card">
<img class="logo" src="/assets/BentleySystemsBlackLogo.png" alt="Bentley Systems">
<h1>Bridge Deterioration Modeling</h1>
<p>This prototype is private. Enter the team password to continue.</p>
<form method="post" action="/__login">
<label for="pw">Password</label>
<input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
<input id="next" name="next" type="hidden" value="${esc(next)}">
<button type="submit">Open prototype</button>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ""}
</form>
</main>
<footer>Bridge Deterioration Modeling Prototype. Bentley Systems.</footer>
<script>
// come back to the same view (including the part after #) once signed in
if (location.pathname !== "/__login") document.getElementById("next").value = location.pathname + location.search + location.hash;
</script>
</body>
</html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", ...noStore } });
}

export default async function middleware(request) {
  const pw = (process.env.SITE_PASSWORD || "").trim();
  if (!pw) return new Response("This prototype is private and its password isn't set up yet.", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", ...noStore } });

  const url = new URL(request.url);
  if (OPEN.has(url.pathname)) return;

  if (url.pathname === "/logout") {
    return new Response(null, { status: 303, headers: { location: new URL("/", url).href, "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, ...noStore } });
  }

  if (url.pathname === "/__login" && request.method === "POST") {
    const form = new URLSearchParams(await request.text());
    let dest;
    try { dest = new URL(form.get("next") || "/", url); } catch { dest = new URL("/", url); }
    if (dest.origin !== url.origin || dest.pathname === "/__login" || dest.pathname === "/logout") dest = new URL("/", url);
    if (same((form.get("password") || "").trim(), pw)) {
      const exp = Math.floor(Date.now() / 1000) + DAYS * 86400;
      return new Response(null, { status: 303, headers: { location: dest.href, "set-cookie": `${COOKIE}=${await token(pw, exp)}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`, ...noStore } });
    }
    await new Promise((r) => setTimeout(r, 600)); // slows down guessing
    return page(401, "That password isn't right. Please try again.", dest.pathname + dest.search + dest.hash);
  }

  // signed in: returning nothing lets the request carry on to the page or file
  if (await signedIn(request, pw)) return;
  return page(401);
}
