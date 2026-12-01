/** core/src/crp_core/reference_skill.py: the explicit packaged pi skill; never discovers workspace or user instructions. */
import { createHash } from "node:crypto";
import { resources } from "./assets.ts";

const RESERVED = new Set(["null", "~", "true", "false", "yes", "no", "on", "off", "y", "n"]);

/**
 * yaml.safe_load of a skill's front matter, for the form the packaged skills use: one plain
 * scalar string per key. Anything else (quoting, block scalars, nesting, values YAML would read
 * as a number, boolean or date) is refused rather than read differently from PyYAML.
 */
export function frontMatter(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r\n|\n|\r/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_-]*):[ \t]+(\S.*?)[ \t]*$/.exec(line);
    const value = m?.[2] ?? "";
    if (!m || /^[-?:,[\]{}#&*!|>'"%@`0-9+.]/.test(value) || / #|: |:$|\t/.test(value) || RESERVED.has(value.toLowerCase())) {
      throw new Error(`unsupported skill front matter: ${line}`);
    }
    if (Object.hasOwn(out, m[1])) throw new Error(`duplicate skill front matter key: ${m[1]}`);
    out[m[1]] = value;
  }
  return out;
}

export function referenceSkill(language: unknown = "ko") {
  // An English review uses the sibling SKILL.en.md under the same skill name.
  const relative = "skills/reference-review/" + (language === "en" ? "SKILL.en.md" : "SKILL.md");
  const content = resources().readBytes(relative);
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  const parts = text.split("---", 3);
  if (parts.length < 2) throw new Error("IndexError: list index out of range");
  const front = frontMatter(parts[1]);
  for (const k of ["name", "description"]) if (!Object.hasOwn(front, k)) throw new Error(`KeyError: '${k}'`);
  return {
    name: front.name,
    description: front.description,
    filePath: resources().location(relative),
    content: text,
    sha256: createHash("sha256").update(content).digest("hex"),
  };
}
