/** core/src/crp_core/io.py: the core's private data store. Every path comes from the env given. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { ReviewError } from "./errors.ts";
import { writePrivateJson } from "./compat/files.ts";

export type Env = Record<string, string | undefined>;

const expanduser = (p: string, env: Env) => p === "~" || p.startsWith("~/") ? path.join(env.HOME || os.homedir(), p.slice(1)) : p;

export function dataHome(env: Env): string {
  const override = env.CREVIEW_HOME;
  if (override) {
    const root = expanduser(override, env);
    if (!path.isAbsolute(root)) throw new ReviewError("CREVIEW_HOME must be an absolute path");
    return root;
  }
  const xdg = env.XDG_DATA_HOME;
  const root = xdg ? expanduser(xdg, env) : path.join(env.HOME || os.homedir(), ".local", "share");
  return path.join(root, "closed-review-pi", "core");
}

export function ensurePrivateDir(dir: string): string {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  } catch (e) {
    throw new ReviewError(`cannot secure directory ${dir}: ${(e as Error).message}`);
  }
  return dir;
}

/**
 * Why `p` may be readable by other users, or null when it is private. Windows does not use the
 * permission bits, so there the path must sit inside the user's profile folder.
 */
export function permissionProblem(p: string, env: Env, platform = process.platform): string | null {
  if (platform === "win32") {
    const home = fs.realpathSync(env.USERPROFILE || os.homedir());
    const resolved = fs.realpathSync(p), relative = path.relative(home, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative))
      return `${p} is outside your Windows user profile (${home}); creview can confirm a private store only inside it`;
    return null;
  }
  const mode = fs.statSync(p).mode & 0o777;
  return mode & 0o077 ? `${p} permissions are not private: 0o${mode.toString(8)}` : null;
}

export function assertPrivateStore(env: Env): string[] {
  const root = dataHome(env);
  const problem = fs.existsSync(root) ? permissionProblem(root, env) : null;
  return problem ? [`data store is not private: ${problem}`] : [];
}

export function atomicWriteJson(file: string, value: unknown): void {
  ensurePrivateDir(path.dirname(file));
  writePrivateJson(file, value);
}

export function readJson(file: string): unknown {
  let text: string;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new ReviewError(`file not found: ${file}`);
    throw new ReviewError(`cannot read JSON ${file}: ${(e as Error).message}`);
  }
  try { return JSON.parse(text); } catch (e) { throw new ReviewError(`cannot read JSON ${file}: ${(e as Error).message}`); }
}

export function sha256File(file: string): string {
  const digest = createHash("sha256"), fd = fs.openSync(file, "r"), block = Buffer.alloc(1024 * 1024);
  try {
    for (let n; (n = fs.readSync(fd, block, 0, block.length, null)) > 0;) digest.update(block.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return digest.digest("hex");
}
