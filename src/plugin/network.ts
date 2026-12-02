/**
 * The server's only network use: the reference checks' fixed scholarly APIs. Their URLs are built
 * by the kernels from the saved bibliography or a bound identifier; this guard additionally refuses
 * any other host, so a URL a model or a source chose is never fetched.
 */
export const SCHOLARLY_HOSTS = [
  "api.crossref.org", "api.openalex.org", "api.datacite.org", "api.unpaywall.org",
  "eutils.ncbi.nlm.nih.gov", "www.ebi.ac.uk", "export.arxiv.org", "api.biorxiv.org",
] as const;

export function allowedUrl(url: string | URL | Request): boolean {
  try {
    const parsed = new URL(typeof url === "string" || url instanceof URL ? url : url.url);
    return parsed.protocol === "https:" && (SCHOLARLY_HOSTS as readonly string[]).includes(parsed.hostname);
  } catch { return false; }
}

const hostOf = (url: string | URL | Request) => new URL(typeof url === "string" || url instanceof URL ? url : url.url).hostname;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Polite requests: one at a time per host (Crossref's public pool allows one concurrent request,
 * and agents often send lookups in parallel), and one retry after a 429, waiting as Retry-After
 * asks (at most ten seconds, two when it does not say).
 */
export function politeFetch(inner: typeof fetch, wait: (ms: number) => Promise<unknown> = sleep): typeof fetch {
  const queues = new Map<string, Promise<unknown>>();
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const host = hostOf(url), prior = queues.get(host) ?? Promise.resolve();
    const run = prior.catch(() => undefined).then(async () => {
      const response = await inner(url, init);
      if (response.status !== 429) return response;
      const after = Number(response.headers.get("retry-after"));
      await wait(Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 2000, 10000));
      return inner(url, init);
    });
    queues.set(host, run);
    try { return await run; } finally { if (queues.get(host) === run) queues.delete(host); }
  }) as typeof fetch;
}

/** Wrap globalThis.fetch so only the fixed scholarly hosts are reachable, politely. */
export function restrictNetwork(): void {
  const inner = politeFetch(globalThis.fetch);
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!allowedUrl(url)) throw new Error("Network access outside the fixed scholarly APIs is refused");
    return inner(url, init);
  }) as typeof fetch;
}
