/**
 * core/src/crp_core/language.py: the review's language. Korean is the original and the default;
 * English prompts are derived from the Korean-review prompts by replacements that must all match.
 */
import { ReviewError } from "./errors.ts";

export const LANGUAGES = ["ko", "en"] as const;
export type Language = (typeof LANGUAGES)[number];
export const QUOTE_ORIGINAL =
  "Copy quotations into quote fields exactly, in the source's original language; never translate "
  + "a quotation. Write labels, titles, explanations and every other field in English, restating "
  + "the source's claims in English even when the manuscript is in another language.\n";

export { pyRepr } from "./compat/repr.ts";
import { pyRepr } from "./compat/repr.ts";

export function check(language: string): Language {
  if (!(LANGUAGES as readonly string[]).includes(language)) throw new ReviewError(`unsupported review language ${pyRepr(language)}`);
  return language as Language;
}

/** The English-review variant of a prompt; every [Korean-review, English] phrase must match. */
export function english(text: string, ...pairs: [string, string][]): string {
  for (const [old, replacement] of pairs) {
    if (!text.includes(old)) throw new Error(`English prompt anchor not found: ${pyRepr(old)}`);
    text = text.split(old).join(replacement);
  }
  return text;
}

export const pick = <T>(language: string, ko: T, en: T): T => check(language) === "en" ? en : ko;

/** English needs about twice the characters Korean does for the same content. */
export const room = (limit: number, language: string) => check(language) === "en" ? limit * 2 : limit;

/** A tool schema whose text fields (maxLength 100 or more) have room for English. */
export function roomy<T>(schema: T, language: string): T {
  if (check(language) === "ko") return schema;
  const copy = structuredClone(schema);
  const widen = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(widen);
    else if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      if (o.type === "string" && typeof o.maxLength === "number" && o.maxLength >= 100) o.maxLength = room(o.maxLength, language);
      Object.values(o).forEach(widen);
    }
  };
  widen(copy);
  return copy;
}

/** A contract for a review in `language`; the Korean contract is returned unchanged. */
export function contractIn<C extends { system: string }>(language: string, contract: C, ...pairs: [string, string][]): C {
  if (check(language) === "ko") return contract;
  return { ...contract, system: english(contract.system, ...pairs) + QUOTE_ORIGINAL };
}
