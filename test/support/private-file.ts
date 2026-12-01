import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function assertPrivateFile(file: string): void {
  assert.ok(fs.statSync(file).isFile());
  if (process.platform === "win32") {
    // Match the core's Windows policy: profile storage, without claiming to audit its ACL.
    const relative = path.relative(process.env.USERPROFILE || os.homedir(), file);
    assert.ok(relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
  } else assert.equal(fs.statSync(file).mode & 0o777, 0o600);
}
