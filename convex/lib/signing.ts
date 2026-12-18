/**
 * HMAC-SHA256 signatures for the link with n8n.
 *
 * Each direction has its own secret, so a leaked key can't be used both ways.
 * The timestamp is part of the signed text, so an old request can't be replayed
 * with a new time.
 */
export const TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
export const SIGNATURE_HEADER = "X-LendLoop-Signature";
export const MAX_AGE_SECONDS = 5 * 60;

const encoder = new TextEncoder();

async function importKey(secret: string, usage: "sign" | "verify") {
  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

export async function sign(secret: string, text: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await importKey(secret, "sign"), encoder.encode(text));
  return Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** crypto.subtle.verify compares in constant time. */
async function matches(secret: string, text: string, signature: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  const bytes = new Uint8Array(signature.match(/../g)!.map((pair) => parseInt(pair, 16)));
  return await crypto.subtle.verify(
    "HMAC",
    await importKey(secret, "verify"),
    bytes,
    encoder.encode(text),
  );
}

/** Text signed for calls from Convex to the n8n webhook. */
export function webhookText(timestamp: string, body: string) {
  return `${timestamp}.${body}`;
}

/** Text signed for calls from n8n to Convex. Method and path stop reuse on another endpoint. */
export function requestText(timestamp: string, method: string, path: string, body: string) {
  return `${timestamp}.${method}.${path}.${body}`;
}

export async function verifyRequest(
  secret: string,
  request: { method: string; path: string; body: string; headers: Headers },
  nowMs = Date.now(),
): Promise<boolean> {
  const timestamp = request.headers.get(TIMESTAMP_HEADER) ?? "";
  const signature = request.headers.get(SIGNATURE_HEADER) ?? "";
  if (!/^\d{10}$/.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;
  const text = requestText(timestamp, request.method, request.path, request.body);
  return await matches(secret, text, signature);
}
