export function parseApiBody<T>(params: {
  text: string;
  status: number;
  ok: boolean;
  contentType?: string | null;
}): T {
  const { text, status, ok, contentType } = params;
  const trimmed = text.trim();
  const looksLikeHtml =
    (contentType && contentType.toLowerCase().includes('text/html')) ||
    /^<(?:!doctype|html)\b/i.test(trimmed);

  let parsed: unknown = null;
  if (trimmed && !looksLikeHtml) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as { error?: unknown };
    if (!ok) {
      const msg =
        typeof obj.error === 'string' && obj.error.trim()
          ? obj.error.trim()
          : `Request failed (HTTP ${status}).`;
      throw new Error(msg);
    }
    return parsed as T;
  }

  if (looksLikeHtml) {
    if (status === 403) {
      throw new Error(
        'Request rejected by server or gateway (HTTP 403). Please verify your sign-in session or API configuration.'
      );
    }
    if (status === 502 || status === 503 || status === 504) {
      throw new Error(
        `Backend service temporarily unavailable (HTTP ${status}). Please wait a moment and try again.`
      );
    }
    throw new Error(`Server returned an HTML error page instead of JSON (HTTP ${status}).`);
  }

  if (!ok) {
    throw new Error(trimmed || `Request failed (HTTP ${status}).`);
  }

  throw new Error(`Server returned a non-JSON response (HTTP ${status}).`);
}

export async function readApiJson<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  return parseApiBody<T>({
    text,
    status: resp.status,
    ok: resp.ok,
    contentType: resp.headers.get('content-type'),
  });
}
