/**
 * The core's private JSON files (io.atomic_write_json): a 0700 folder, a temporary file beside the
 * target, fsync, 0600, then an atomic rename, so a reader sees the old file or the new one and never
 * a part. Node and Bun both provide these calls.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { dumps } from "./json.ts";

export function ensurePrivateDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}

/** json.dump(value, ensure_ascii=False, indent=2) and a newline, written atomically and privately. */
export function writePrivateJson(file: string, value: unknown): void {
  ensurePrivateDir(path.dirname(file));
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString("hex")}`);
  try {
    const fd = fs.openSync(temporary, "wx", 0o600);
    try {
      fs.writeSync(fd, dumps(value, { ensureAscii: false, indent: 2 }) + "\n");
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, file);
    fs.chmodSync(file, 0o600);
  } finally { fs.rmSync(temporary, { force: true }); }
}
