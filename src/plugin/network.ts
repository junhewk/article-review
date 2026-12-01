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

/** Wrap globalThis.fetch so only the fixed scholarly hosts are reachable. */
export function restrictNetwork(): void {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (!allowedUrl(url)) throw new Error("Network access outside the fixed scholarly APIs is refused");
    return inner(url, init);
  }) as typeof fetch;
}
