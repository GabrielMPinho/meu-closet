// Password gate (Vercel Routing Middleware). Runs on the server before any file is served.
// The password lives only in the Vercel env var APP_PASSWORD. If it is missing, the site stays locked.
import { next } from '@vercel/functions';

const COOKIE = 'closet_auth';
const MAX_AGE = 60 * 60 * 24 * 400; // 400 days (browser maximum)
const PUBLIC = new Set(['/manifest.webmanifest', '/favicon.ico']);

export const config = {
  matcher: '/:path*',
};

async function tokenFor(password) {
  const data = new TextEncoder().encode('meu-closet:v1:' + password);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return '';
}

const SECURITY_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

function page({ error = '', configured = true } = {}) {
  const body = configured
    ? `<form method="post" action="/__login">
        <label for="p">Senha</label>
        <input id="p" name="password" type="password" autocomplete="current-password" autofocus required>
        ${error ? `<p class="err" role="alert">${error}</p>` : ''}
        <button type="submit">Entrar</button>
      </form>`
    : `<p class="err">App bloqueado. Falta configurar a senha (APP_PASSWORD) na Vercel.</p>`;
  return `<!DOCTYPE html>
<html lang="pt-BR"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f6f3ee">
<meta name="robots" content="noindex, nofollow">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Closet">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<title>Meu Closet</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#f6f3ee;color:#24211e;
    font:17px/1.4 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif}
  main{width:100%;max-width:340px}
  h1{font:600 30px/1.1 "New York",Georgia,serif;margin:0 0 6px}
  .sub{color:#6b655e;margin:0 0 28px}
  form{display:grid;gap:12px}
  label{font-size:14px;color:#6b655e}
  input{width:100%;height:50px;padding:0 14px;border:1px solid #d9d2c8;border-radius:12px;background:#fff;font-size:17px;color:inherit}
  input:focus{outline:2px solid #9c4f2e;outline-offset:1px}
  button{height:50px;border:0;border-radius:12px;background:#24211e;color:#fff;font-size:17px;font-weight:600}
  .err{color:#a3321c;margin:0;font-size:15px}
</style>
</head><body><main>
<h1>Meu Closet</h1>
<p class="sub">App particular. Digite a senha para entrar.</p>
${body}
</main></body></html>`;
}

export default async function middleware(request) {
  const url = new URL(request.url);
  if (PUBLIC.has(url.pathname) || url.pathname.startsWith('/icons/')) return next();

  const password = process.env.APP_PASSWORD || '';
  if (!password) return new Response(page({ configured: false }), { status: 503, headers: SECURITY_HEADERS });

  const expected = await tokenFor(password);

  if (url.pathname === '/__login') {
    if (request.method !== 'POST') return Response.redirect(new URL('/', url), 303);
    let typed = '';
    try {
      typed = String((await request.formData()).get('password') || '');
    } catch {}
    if (typed && same(await tokenFor(typed), expected)) {
      return new Response(null, {
        status: 303,
        headers: {
          Location: '/',
          'Cache-Control': 'no-store',
          'Set-Cookie': `${COOKIE}=${expected}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
        },
      });
    }
    await new Promise((r) => setTimeout(r, 1500)); // slows down guessing
    return new Response(page({ error: 'Senha incorreta.' }), { status: 401, headers: SECURITY_HEADERS });
  }

  if (same(readCookie(request, COOKIE), expected)) return next();

  return new Response(page(), { status: 401, headers: SECURITY_HEADERS });
}
