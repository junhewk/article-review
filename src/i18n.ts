/**
 * The language of the request being handled, for messages a person reads in the interface.
 * The browser sends it as X-Locale; deep code reads it here without threading a parameter.
 * What the model reads or writes follows the workspace's language instead (state.language).
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type Locale = "ko" | "en";
const store = new AsyncLocalStorage<Locale>();

export function parseLocale(value: unknown): Locale | undefined {
  return value === "ko" || value === "en" ? value : undefined;
}

export function withLocale<T>(locale: Locale | undefined, fn: () => T): T {
  return store.run(locale ?? "en", fn);
}

/** English outside a request (startup, background runs); Korean only when a request asks for it. */
export function requestLocale(): Locale {
  return store.getStore() ?? "en";
}

/** Server-side text in both languages; English must provide every Korean entry with the same shape. */
export function messages<K extends Record<string, unknown>>(ko: K, en: { [P in keyof K]: K[P] }): () => K {
  return () => (requestLocale() === "en" ? (en as K) : ko);
}
