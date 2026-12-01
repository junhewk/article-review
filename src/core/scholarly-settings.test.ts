/**
 * The reviewer's Unpaywall contact email (scholarly-settings.ts): saved under the data home,
 * replaced by UNPAYWALL_EMAIL when the environment sets it, and sent only by Unpaywall lookups of
 * the app's core. Added after the port; there is no Python reply to compare.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { scholarlyPath, scholarlySettings, setScholarlySettings } from "./scholarly-settings.ts";
import * as s from "./scholarly.ts";
import { assertPrivateFile } from "../../test/support/private-file.ts";

const homes: string[] = [];
const home = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), "scholarly-settings-")); homes.push(h); return { CREVIEW_HOME: h }; };
after(() => {
  for (const h of homes) fs.rmSync(h, { recursive: true, force: true });
  s.setScholarlyFetch(null); s.setScholarlyClock(null); s.setScholarlyEnv(null);
});

test("the email is saved, replaced and removed; anything but one address is refused", () => {
  const env = home();
  assert.deepEqual(scholarlySettings(env), { unpaywallEmail: null, fromEnvironment: false });
  assert.deepEqual(setScholarlySettings(env, " reviewer@example.org "), { unpaywallEmail: "reviewer@example.org", fromEnvironment: false });
  assertPrivateFile(scholarlyPath(env));
  for (const bad of ["reviewer", "a@b", "a b@example.org", "a@example.org, b@example.org", "x".repeat(250) + "@a.org"]) {
    assert.throws(() => setScholarlySettings(env, bad), /one email address/, bad);
  }
  assert.throws(() => setScholarlySettings(env, 5), /must be text/);
  assert.equal(scholarlySettings(env).unpaywallEmail, "reviewer@example.org", "a refused address changes nothing");
  setScholarlySettings(env, "");
  assert.deepEqual(JSON.parse(fs.readFileSync(scholarlyPath(env), "utf8")), {});
  assert.equal(scholarlySettings(env).unpaywallEmail, null);
});

test("UNPAYWALL_EMAIL in the environment stands and cannot be changed from the app", () => {
  const env = { ...home(), UNPAYWALL_EMAIL: "fixed@example.org" };
  assert.deepEqual(scholarlySettings(env), { unpaywallEmail: "fixed@example.org", fromEnvironment: true });
  assert.throws(() => setScholarlySettings(env, "other@example.org"), /set by UNPAYWALL_EMAIL/);
});

test("the app's lookups send the saved email to Unpaywall only; a bare env never reads it", async () => {
  const env = home();
  setScholarlySettings(env, "reviewer@example.org");
  const urls: string[] = [];
  s.setScholarlyFetch((async (url: string) => { urls.push(url); return new Response("{}", { status: 200 }); }) as unknown as s.Fetch);
  s.setScholarlyClock({ now: () => 0, sleep: async () => undefined, timer: () => () => undefined });
  const unpaywall = { provider: "unpaywall", url: "https://api.unpaywall.org/v2/10.1%2Fx" };
  s.setScholarlyEnv(env, true);
  assert.equal((await s.execute(unpaywall)).outcome, "complete");
  await s.execute({ provider: "crossref", url: "https://api.crossref.org/works/10.1%2Fx" });
  assert.deepEqual(urls, ["https://api.unpaywall.org/v2/10.1%2Fx?email=reviewer%40example.org", "https://api.crossref.org/works/10.1%2Fx"]);
  s.setScholarlyEnv(env);
  assert.equal((await s.execute(unpaywall)).outcome, "configuration_required", "tests and the oracle replay pass a bare env");
});
