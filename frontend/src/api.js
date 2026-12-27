// Dev/default: local FastAPI. Production build with no VITE_API_URL: same origin
// (FastAPI serves the built UI). Set VITE_API_URL to point at a separate API host.
const API_URL =
  import.meta.env.VITE_API_URL ?? (import.meta.env.PROD ? '' : 'http://localhost:8000');

const TOKEN_KEY = 'twiggy_token';

export { API_URL };

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // localStorage can be blocked (private mode); ignore.
  }
}

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function readDetail(data, status) {
  if (data && typeof data === 'object') {
    let detail = data.detail ?? data.error ?? data.message;
    if (Array.isArray(detail)) {
      detail = detail
        .map((d) => (typeof d === 'string' ? d : d?.msg || JSON.stringify(d)))
        .join(', ');
    }
    if (typeof detail === 'string' && detail.trim()) return detail;
  }
  if (typeof data === 'string' && data.trim() && data.length < 300) return data;
  return `Request failed (${status})`;
}

/**
 * Small fetch wrapper: adds JSON headers, Bearer token, and turns
 * FastAPI error payloads ({ detail: "..." }) into readable ApiError messages.
 */
export async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(
      'Cannot reach the server. Check that the backend is running and VITE_API_URL is correct.',
      0
    );
  }

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && auth && token) {
      window.dispatchEvent(new Event('twiggy:unauthorized'));
    }
    throw new ApiError(readDetail(data, res.status), res.status);
  }

  return data;
}

/**
 * POST that reads a Server-Sent Events (text/event-stream) response.
 * Calls onEvent for every parsed JSON `data:` line and resolves with the last one.
 */
export async function apiStream(path, { body, onEvent, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(
      'Cannot reach the server. Check that the backend is running and VITE_API_URL is correct.',
      0
    );
  }

  if (!res.ok) {
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (res.status === 401 && token) {
      window.dispatchEvent(new Event('twiggy:unauthorized'));
    }
    throw new ApiError(readDetail(data, res.status), res.status);
  }
  if (!res.body) throw new ApiError('Streaming is not supported by this browser.', 0);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let last = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of raw.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const ev = JSON.parse(payload);
          last = ev;
          if (onEvent) onEvent(ev);
        } catch {
          // Ignore malformed keep-alive lines.
        }
      }
    }
  }
  return last;
}
