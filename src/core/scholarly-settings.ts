/**
 * The scholarly lookups' own settings (docs/scholarly-agent.md): the contact email Unpaywall
 * requires on every request. The reviewer sets it in the app; UNPAYWALL_EMAIL in the environment,
 * when set, takes its place and the app shows it as fixed. The email goes only to api.unpaywall.org,
 * as the `email` parameter of each DOI lookup; lookup records keep the URL without it.
 */
import fs from "node:fs";
import path from "node:path";
import { ReviewError } from "./errors.ts";
import { atomicWriteJson, dataHome, readJson, type Env } from "./io.ts";

export const SCHOLARLY_FILE = "scholarly.json";
export const scholarlyPath = (env: Env) => path.join(dataHome(env), SCHOLARLY_FILE);

/** One address, no spaces or separators, as Unpaywall's `email` parameter takes it. */
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]+$/;

function stored(env: Env): Record<string, unknown> {
  const p = scholarlyPath(env);
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return {};
  const value = readJson(p);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReviewError(`scholarly settings must be a JSON object: ${p}`);
  return value as Record<string, unknown>;
}

export type ScholarlySettings = { unpaywallEmail: string | null; fromEnvironment: boolean };

export function scholarlySettings(env: Env): ScholarlySettings {
  const fixed = env.UNPAYWALL_EMAIL?.trim();
  if (fixed) return { unpaywallEmail: fixed, fromEnvironment: true };
  const saved = stored(env).unpaywallEmail;
  return { unpaywallEmail: typeof saved === "string" && EMAIL.test(saved) ? saved : null, fromEnvironment: false };
}

/** The address Unpaywall lookups send, or null when none is set. */
export const unpaywallEmail = (env: Env): string | null => scholarlySettings(env).unpaywallEmail;

/** Saves the reviewer's address; an empty one removes it. Refused while the environment fixes it. */
export function setScholarlySettings(env: Env, email: unknown): ScholarlySettings {
  if (typeof email !== "string") throw new ReviewError("The Unpaywall contact email must be text");
  if (env.UNPAYWALL_EMAIL?.trim()) throw new ReviewError("The Unpaywall contact email is set by UNPAYWALL_EMAIL in this app's environment");
  const value = email.trim();
  if (value && (value.length > 254 || !EMAIL.test(value))) throw new ReviewError("Enter one email address for Unpaywall");
  const { unpaywallEmail: _old, ...rest } = stored(env);
  atomicWriteJson(scholarlyPath(env), value ? { ...rest, unpaywallEmail: value } : rest);
  return scholarlySettings(env);
}
