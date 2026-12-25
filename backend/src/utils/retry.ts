/**
 * Errors raised before a connection existed. The request was never sent, so
 * repeating it cannot trigger a rollback or an alert twice. Timeouts are left
 * out on purpose: the other side may already have acted on the request.
 */
const NOT_SENT = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'EDNS']);

const DELAYS_MS = [2000, 5000, 10000];

function wasNotSent(err: any): boolean {
  // The Slack client wraps the network error in `original`
  return [err?.code, err?.cause?.code, err?.original?.code].some((code) => NOT_SENT.has(code));
}

/** Run a network call, trying again after short connection failures. */
export async function withRetry<T>(call: () => Promise<T>, delays = DELAYS_MS): Promise<T> {
  for (const delay of delays) {
    try {
      return await call();
    } catch (err) {
      if (!wasNotSent(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return call();
}
