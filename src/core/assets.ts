/**
 * core/src/crp_core/assets.py: the core's packaged texts (review skills). A checkout reads them from
 * `resources/`; a packaged build ships `resources.sealed`, AES-256-GCM under the build's key, which
 * the app now hands to the core in-process. A changed file fails authentication. This makes editing
 * the texts need the key; it does not keep them secret (every prompt reaches the model server).
 */
import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { embedded } from "../embedded.ts";
import { ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import { cpCompare } from "./compat/text.ts";

const MAGIC = Buffer.from("RTR1"), AAD = Buffer.from("reviewtab resources v1");

/** Encrypt the texts for a packaged build: MAGIC, a 12-byte nonce, then ciphertext and tag (a test fixes the nonce). */
export function seal(files: Record<string, string>, key: Buffer, nonce: Buffer = randomBytes(12)): Buffer {
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(AAD);
  const body = Buffer.from(dumps({ files }, { ensureAscii: false, sortKeys: true }), "utf8");
  return Buffer.concat([MAGIC, nonce, cipher.update(body), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(blob: Buffer, key: Buffer): Record<string, string> {
  if (!blob.subarray(0, 4).equals(MAGIC)) throw new ReviewError("This build's review texts are damaged; install ReviewTab again.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(4, 16));
    decipher.setAAD(AAD); decipher.setAuthTag(blob.subarray(blob.length - 16));
    const body = Buffer.concat([decipher.update(blob.subarray(16, blob.length - 16)), decipher.final()]);
    return JSON.parse(body.toString("utf8")).files;
  } catch {
    throw new ReviewError("This build's review texts were changed or belong to another build; install ReviewTab again.");
  }
}

/** Every text under `root` by its relative POSIX path, in Python's sorted(rglob) order. */
export function tree(root: string): Record<string, string> {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "__pycache__") walk(full); } else if (entry.isFile()) files.push(full);
    }
  };
  walk(root);
  files.sort(cpCompare);
  return Object.fromEntries(files.map(f => [path.relative(root, f).split(path.sep).join("/"), fs.readFileSync(f, "utf8")]));
}

export class Resources {
  private sealed?: Record<string, string> | null;
  /** root: the plain texts' folder; sealedFile: a packaged build's file, read with key (hex). */
  constructor(private readonly root: string, private readonly sealedFile?: string, private readonly key?: string) {}
  private open(): Record<string, string> | null {
    if (this.sealed !== undefined) return this.sealed;
    if (!this.sealedFile || !fs.existsSync(this.sealedFile)) return (this.sealed = null);
    const key = /^[0-9a-fA-F]{64}$/.test(this.key ?? "") ? Buffer.from(this.key!, "hex") : null;
    if (!key) throw new ReviewError("This build's review texts open only inside ReviewTab; start it with its start file.");
    return (this.sealed = unseal(fs.readFileSync(this.sealedFile), key));
  }
  readText(relative: string): string {
    const sealed = this.open();
    if (sealed === null) return fs.readFileSync(path.join(this.root, relative), "utf8");
    if (!(relative in sealed)) throw new Error(`packaged text ${relative}`);
    return sealed[relative];
  }
  readBytes(relative: string): Buffer {
    return this.open() === null ? fs.readFileSync(path.join(this.root, relative)) : Buffer.from(this.readText(relative), "utf8");
  }
  /** The fixed virtual path a skill's text goes by in the model's prompt; no local path leaves. */
  location(relative: string): string { return "/reviewtab/" + relative; }
}

const CHECKOUT = path.resolve(import.meta.dirname, "resources");
let current = new Resources(CHECKOUT);

/** The texts the ported modules read: a checkout's plain files unless Core configured a build's. */
export const resources = () => current;

/** A packaged build (CRP_INSTALL_ROOT) reads app/resources.sealed with the build's key. */
export function configureResources(env: Record<string, string | undefined>, key?: string): void {
  // A single-executable build carries the sealed file inside itself (src/embedded.ts).
  const sealed = embedded("app/resources.sealed") ?? (env.CRP_INSTALL_ROOT ? path.join(env.CRP_INSTALL_ROOT, "app", "resources.sealed") : undefined);
  current = sealed ? new Resources(CHECKOUT, sealed, key) : new Resources(CHECKOUT);
}
