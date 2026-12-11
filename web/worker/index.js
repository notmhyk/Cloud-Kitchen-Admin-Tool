/**
 * CloudKitchen Admin Tool — Cloudflare Worker (Free Tier + Workers Static Assets)
 *
 * Endpoints:
 *   GET  /api/auth/status  — Check session authentication & password configuration
 *   POST /api/auth/login   — Verify password against env.APP_PASSWORD and issue signed HttpOnly cookie
 *   POST /api/auth/logout  — Clear session cookie
 *   GET  /api/mapping      — (Auth required) Serve private env.MAPPING_CSV or fallback sample mapping CSV
 *   POST /api/fetch-image  — (Auth required) CORS-free server-side image fetcher for Add New Menu & Image Downloader
 */

const COOKIE_NAME = 'ck_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const encoder = new TextEncoder();

function base64UrlEncode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return new Uint8Array(digest);
}

async function getSigningKey(env) {
  const secretMaterial = env.SESSION_SECRET || `ck-admin-session-v1:${env.APP_PASSWORD || ''}`;
  const rawKey = await sha256(secretMaterial);
  return crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function createSessionToken(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = JSON.stringify({ sub: 'admin', exp });
  const payloadB64 = base64UrlEncode(encoder.encode(payload));
  const key = await getSigningKey(env);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64)));
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

async function verifySessionToken(token, env) {
  if (!token || !env.APP_PASSWORD) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  try {
    const key = await getSigningKey(env);
    const expectedSig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64)));
    const actualSig = base64UrlDecode(sigB64);
    if (!timingSafeEqualBytes(expectedSig, actualSig)) return false;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
    if (!payload || typeof payload.exp !== 'number') return false;
    return payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return part.slice(idx + 1).trim();
  }
  return null;
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function isBlockedHost(hostname) {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '[::1]' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  // Block private IPv4 ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const isSecure = url.protocol === 'https:';

    if (pathname === '/api/auth/status' && request.method === 'GET') {
      const configured = Boolean(env.APP_PASSWORD && String(env.APP_PASSWORD).length > 0);
      const token = getCookie(request, COOKIE_NAME);
      const authenticated = configured ? await verifySessionToken(token, env) : false;
      return jsonResponse({ authenticated, configured });
    }

    if (pathname === '/api/auth/login' && request.method === 'POST') {
      if (!env.APP_PASSWORD) {
        return jsonResponse(
          { error: 'APP_PASSWORD is not configured on the server.' },
          503
        );
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid request body.' }, 400);
      }
      const entered = typeof body?.password === 'string' ? body.password : '';
      const [enteredHash, expectedHash] = await Promise.all([
        sha256(entered),
        sha256(String(env.APP_PASSWORD)),
      ]);
      if (!timingSafeEqualBytes(enteredHash, expectedHash)) {
        return jsonResponse({ error: 'Incorrect password. Please try again.' }, 401);
      }
      const token = await createSessionToken(env);
      const secureFlag = isSecure ? '; Secure' : '';
      return jsonResponse(
        { authenticated: true },
        200,
        {
          'Set-Cookie': `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secureFlag}`,
        }
      );
    }

    if (pathname === '/api/auth/logout' && request.method === 'POST') {
      const secureFlag = isSecure ? '; Secure' : '';
      return jsonResponse(
        { authenticated: false },
        200,
        {
          'Set-Cookie': `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
        }
      );
    }

    // All remaining /api/* endpoints require valid session
    if (pathname.startsWith('/api/')) {
      const token = getCookie(request, COOKIE_NAME);
      const authenticated = await verifySessionToken(token, env);
      if (!authenticated) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }

      if (pathname === '/api/mapping' && request.method === 'GET') {
        if (env.MAPPING_KV) {
          const kvCsv = await env.MAPPING_KV.get('mapping_csv');
          if (kvCsv && kvCsv.trim().length > 0) {
            return new Response(kvCsv, {
              status: 200,
              headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Mapping-Source': 'private',
              },
            });
          }
        }
        if (env.MAPPING_CSV && String(env.MAPPING_CSV).trim().length > 0) {
          return new Response(String(env.MAPPING_CSV), {
            status: 200,
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Mapping-Source': 'private',
            },
          });
        }
        const sampleReq = new Request(new URL('/mapping/mapping%20proj.sample.csv', url.origin));
        const sampleRes = await env.ASSETS.fetch(sampleReq);
        if (sampleRes.ok) {
          const csvText = await sampleRes.text();
          return new Response(csvText, {
            status: 200,
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Mapping-Source': 'sample',
            },
          });
        }
        return jsonResponse({ error: 'Mapping file not found.' }, 404);
      }

      if (pathname === '/api/fetch-image' && request.method === 'POST') {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: 'Invalid request body.' }, 400);
        }
        const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
        let target;
        try {
          target = new URL(rawUrl);
        } catch {
          return jsonResponse({ error: 'Invalid URL.' }, 400);
        }
        if (target.protocol !== 'http:' && target.protocol !== 'https:') {
          return jsonResponse({ error: 'Only HTTP/HTTPS URLs are supported.' }, 400);
        }
        if (isBlockedHost(target.hostname)) {
          return jsonResponse({ error: 'Blocked host.' }, 403);
        }

        try {
          const upstream = await fetch(target.toString(), {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            },
            redirect: 'follow',
            signal: AbortSignal.timeout(25000),
          });
          if (!upstream.ok) {
            return jsonResponse(
              { error: `Upstream returned HTTP ${upstream.status}` },
              502
            );
          }
          const contentType = upstream.headers.get('Content-Type') || 'application/octet-stream';
          const bytes = await upstream.arrayBuffer();
          return new Response(bytes, {
            status: 200,
            headers: {
              'Content-Type': contentType,
              'Cache-Control': 'no-store',
            },
          });
        } catch (err) {
          return jsonResponse(
            { error: `Failed to fetch image: ${err instanceof Error ? err.message : String(err)}` },
            502
          );
        }
      }

      return jsonResponse({ error: 'Not found' }, 404);
    }

    // Serve static assets from Workers Static Assets binding
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        return assetRes;
      }
      // SPA fallback for client routes
      return env.ASSETS.fetch(new Request(new URL('/index.html', url.origin), request));
    }

    return new Response('Not Found', { status: 404 });
  },
};
