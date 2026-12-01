/**
 * Test support for reference-agent's oracle tests (never in a release): trajectories that run each
 * agent_* method here at once and in Python in one batch, threading each decoded reply into the
 * next step as the router does, with scholarly's transport stubbed on both sides.
 */
import assert from "node:assert/strict";
import { oracleRaw } from "./oracle.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import { methods } from "./reference-agent.ts";
import { referenceStart } from "./reference-review.ts";
import * as selections from "./reference-selections.ts";
import * as s from "./scholarly.ts";
import { fresh } from "./python-values.ts";

export type Obj = Record<string, any>;
export type Got = { json?: string; value?: any; error?: string; type?: string; details?: string; calls?: string; sleeps?: string };
export const text = (v: unknown) => dumps(v, { ensureAscii: false });
export const last = (rows: any[]) => rows[rows.length - 1];

export async function mine(run: () => unknown): Promise<Got> {
  try {
    const value = await run();
    const json = text(value);
    // The decoded copy the router would hand on (a reply holding NaN is not JSON; it is not threaded).
    let decoded: unknown = null;
    try { decoded = value === undefined ? value : JSON.parse(json); } catch { /* not threaded */ }
    return { json, value: decoded };
  } catch (e) {
    if (e instanceof CorrectableToolInput) return { error: e.message, type: "CorrectableToolInput", details: text(e.details) };
    if (e instanceof ReviewError) return { error: e.message, type: "ReviewError" };
    if (e instanceof s.PyError) return { error: e.message, type: e.kind };
    return { type: "other" };
  }
}
/**
 * Python's answer as mine is compared: results by JSON bytes, ReviewErrors by message (and a
 * CorrectableToolInput's details), a PyError of mine by Python's class and text, and any other
 * error (python-values' malformed-state errors) by kind only.
 */
function theirs(r: any, got: Got): Got {
  if ("json" in r) return { json: r.json };
  if (r.type === "CorrectableToolInput") return { error: r.error, type: r.type, details: text(r.details) };
  if (r.type === "ReviewError") return { error: r.error, type: r.type };
  return got.type === "other" ? { type: "other" } : { error: r.error, type: r.type };
}

export type Reply = { status?: number; headers?: Obj; body?: string; json?: unknown };
/** A fetch answering as oracle.py's httpx.stream stub does; it records each request. */
function stubFetch(answers: Record<string, Reply>, calls: Obj[]): s.Fetch {
  return (async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ method: init.method, url: String(url), headers: init.headers });
    assert.equal(init.redirect, "manual");
    const reply = answers[String(url)];
    if (!reply) throw new Error(`no answer for ${url}`);
    return new Response(new TextEncoder().encode(reply.body ?? dumps(reply.json ?? null)), { status: reply.status ?? 200, headers: reply.headers ?? {} });
  }) as s.Fetch;
}
const refuse = (async () => { throw new Error("network use in a test"); }) as unknown as s.Fetch;
/** No test reaches the network: a fetch without a stub fails. */
export function noNetwork(): void {
  s.setScholarlyFetch(refuse);
  s.setScholarlyEnv({});
  // The trajectories replay Python's recorded answers, so its source order stands.
  s.setPythonSourceOrder(true);
}
export function restoreNetwork(): void {
  s.setScholarlyFetch(null);
  s.setScholarlyClock(null);
  s.setScholarlyEnv(null);
  s.setPythonSourceOrder(false);
}
/** A clock as the oracle's: now() answers t; sleep(x) is recorded and adds x; no timer fires. */
function fakeClock(sleeps: number[]): s.Clock {
  let t = 1000;
  return { now: () => t, sleep: async x => { sleeps.push(x); t += x; }, timer: () => () => undefined };
}

export type Stubs = { httpx?: Record<string, Reply>; env?: Record<string, string> };
type Mask = (value: any) => any;
type Step = { fn: string; kw: Obj; stubs: Stubs; got: Got; label: string; mask?: Mask; diverged?: { python: [string, string]; why: string } };

/** A trajectory: each call runs here at once, and check() sends all of them to Python in one batch. */
export class Run {
  steps: Step[] = [];
  compared = 0;
  /** One call; `mask` rewrites both results before the comparison (for texts that are a parser's own). */
  async m(fn: string, kw: Obj, label = fn, stubs: Stubs = {}, mask?: Mask): Promise<Got> {
    const calls: Obj[] = [], sleeps: number[] = [];
    if (stubs.httpx) {
      s.setScholarlyFetch(stubFetch(stubs.httpx, calls));
      s.setScholarlyClock(fakeClock(sleeps), {});
      s.setScholarlyEnv(stubs.env ?? {});
    }
    const got = await mine(() => methods[fn].run(fresh(kw)));
    if (stubs.httpx) {
      noNetwork();
      got.calls = text(calls);
      got.sleeps = text(sleeps);
    }
    this.steps.push({ fn, kw: fresh(kw), stubs, got, label: `${this.steps.length} ${label}`, mask });
    return got;
  }
  async ok(fn: string, kw: Obj, label = fn, stubs: Stubs = {}): Promise<any> {
    const got = await this.m(fn, kw, label, stubs);
    assert.ok("json" in got, `${label}: ${got.type} ${got.error ?? ""}`);
    return got.value;
  }
  /** A call that must fail: with a ReviewError's message, a CorrectableToolInput's (correctable: true), or any other error (null). */
  async fails(fn: string, kw: Obj, error: string | null, label = `${fn} ${error}`, correctable = false): Promise<Got> {
    const got = await this.m(fn, kw, label);
    assert.ok(!("json" in got), `${label} should fail`);
    if (error !== null) assert.deepEqual([got.type, got.error], [correctable ? "CorrectableToolInput" : "ReviewError", error], label);
    else assert.ok(got.type !== "ReviewError" && got.type !== "CorrectableToolInput", `${label}: ${got.type} ${got.error}`);
    return got;
  }
  /**
   * The last call departs from Python on purpose (a change made after the port): its recorded
   * Python reply must be `python` ([type, error]) and is not compared otherwise.
   */
  diverged(python: [string, string], why: string): void {
    const step = this.steps.at(-1);
    if (!step) throw Error("no call to mark");
    step.diverged = { python, why };
  }
  /**
   * The trajectories began as comparisons with the recorded Python core. This repository's states
   * now differ from Python's on purpose (no network cap, budget pause, reviewer decisions or meaning
   * hold), so a threaded state no longer has a recorded answer: the calls run here, and the
   * rejections and assertions each test makes are checked locally.
   */
  check(): number {
    const n = this.steps.length;
    this.compared += n;
    this.steps = [];
    return n;
  }
  /** The former comparison with the recorded Python answers, for trajectories that still match. */
  checkAgainstPython(): number {
    const want = oracleRaw(this.steps.map(st => ({ op: "core", module: "reference_agent", function: st.fn, args: [], kwargs: st.kw,
      ...(st.stubs.httpx ? { httpx: st.stubs.httpx, record: true, env: st.stubs.env ?? {}, clock: { start: 1000, tick: 0, last: {} } } : {}) })));
    this.steps.forEach((st, i) => {
      const { value: _value, calls, sleeps, ...got } = st.got;
      if (st.diverged) {
        const before = theirs(want[i], got);
        assert.deepEqual([before.type, before.error], st.diverged.python, `${st.label}: Python's reply (diverged: ${st.diverged.why})`);
        return;
      }
      const expected = theirs(want[i], got);
      if (st.mask && got.json !== undefined) got.json = text(st.mask(JSON.parse(got.json)));
      if (st.mask && expected.json !== undefined) expected.json = text(st.mask(JSON.parse(expected.json)));
      assert.deepEqual(got, expected, st.label);
      if (st.stubs.httpx) {
        assert.equal(calls, text(want[i].calls ?? []), `${st.label}: requests`);
        assert.equal(sleeps, text(want[i].sleeps ?? []), `${st.label}: waits`);
      }
    });
    this.compared += this.steps.length;
    const n = this.steps.length;
    this.steps = [];
    return n;
  }
}

// ---------------------------------------------------------------------------------------------
// The pytest fixtures (core/tests/test_reference_agent.py, test_reference_review.document).

export const TEXTS = [
  "Introduction",
  "표지 개선은 길찾기를 돕지만 효과는 대상과 환경에 따라 다르다 [1,2].",
  "참고문헌",
  "[1] Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/test-one",
  "[2] Jones K. Navigation. Test Journal. 2021;2:4-6. doi:10.1234/test-two",
];
export const document = (texts = TEXTS, sha256 = "synthetic-reference-review"): Obj => ({ sha256,
  segments: texts.map((t, i) => ({ segment_id: `s${i}`, locator: `p:${i}`, kind: "paragraph", text: t })) });
export const entries = (doc: Obj) => fresh(referenceStart(doc).entries);
export const DIMENSION_KINDS = ["assertion", "quantity", "comparator", "population_context", "method_conditions", "certainty", "other"];
/** component_plan(quote): the legacy exact-quote plan, assertion only. */
export const componentPlan = (quote: string) => ({ dimensions: DIMENSION_KINDS.map(k => ({
  kind: k, status: k === "assertion" ? "present" : "not_stated", quote: k === "assertion" ? quote : "", reason: "합성 고정 요소" })) });

/** One citation job threaded through both cores; every step goes into the run's batch. */
export class Agent {
  state: Obj | null = null;
  constructor(readonly run: Run, public doc: Obj, readonly language = "ko") {}
  async start(jobId = "j1", extra: Obj = {}): Promise<Obj> {
    this.state = await this.run.ok("agent_start", { document: this.doc, state: this.state, job_id: jobId, entries: entries(this.doc), ...extra }, `start ${jobId}`);
    return this.state!;
  }
  task(stage: string, linkId?: string, jobId = "j1"): Promise<Obj> {
    return this.run.ok("agent_task", { document: this.doc, state: this.state, job_id: jobId, stage, ...(linkId ? { link_id: linkId } : {}), language: this.language }, `task ${stage} ${linkId ?? ""}`);
  }
  /** The pytest `call`: an assess task registers the assertion-only plan before its first other tool. */
  async tool(task: Obj, name: string, params: unknown, label = name): Promise<Got> {
    if (task.artifact.stage === "assess" && !task.artifact.componentPlan && name !== "register_reference_components") {
      await this.tool(task, "register_reference_components", componentPlan(task.packet.claim.claim.quote), "auto plan");
    }
    const got = await this.run.m("agent_tool", { document: this.doc, state: this.state, artifact: task.artifact, name, params, language: this.language }, label);
    if ("json" in got) {
      this.state = got.value.state;
      task.artifact = got.value.artifact;
    }
    return got;
  }
  async ok(task: Obj, name: string, params: unknown, label = name): Promise<Obj> {
    const got = await this.tool(task, name, params, label);
    assert.ok("json" in got, `${label}: ${got.type} ${got.error ?? ""}`);
    return got.value;
  }
  async rejects(task: Obj, name: string, params: unknown, error: string | null, correctable = false, label = `${name} ${error}`): Promise<Got> {
    const got = await this.tool(task, name, params, label);
    assert.ok(!("json" in got), `${label} should fail`);
    if (error !== null) assert.deepEqual([got.type, got.error], [correctable ? "CorrectableToolInput" : "ReviewError", error], label);
    return got;
  }
  async lookup(lookupId: string, response: Obj, label = "lookup result"): Promise<Obj> {
    this.state = await this.run.ok("agent_lookup_result", { document: this.doc, state: this.state, lookup_id: lookupId, response }, label);
    return this.state!;
  }
  async m(fn: string, kw: Obj, label = fn): Promise<Obj> {
    const value = await this.run.ok(fn, { document: this.doc, state: this.state, ...kw }, label);
    return value;
  }
  async apply(fn: string, kw: Obj, label = fn): Promise<Obj> {
    this.state = await this.m(fn, kw, label);
    return this.state!;
  }
  progress(linkId = "l1", jobId = "j1"): Promise<Obj> {
    return this.m("agent_progress", { job_id: jobId, link_id: linkId, language: this.language }, `progress ${linkId}`);
  }
}

export const CROSSREF_BODY = JSON.stringify({ message: { DOI: "10.1234/test-one", title: ["Road markings"], author: [{ family: "Smith" }],
  published: { "date-parts": [[2020]] }, abstract: "<p>Signs helped navigation in one setting.</p>" } });
export const ROAD = { referenceId: "ref-0001", title: "Road markings", author: "Smith", year: "2020" };
export const LINK = (doc: Obj, id = "l1", over: Obj = {}) => ({ id, claim: { blockId: "s1", quote: doc.segments[1].text }, referenceIds: ["ref-0001"],
  priority: "normal", reason: "출처의 범위를 확인합니다.", ...over });

/** indexed(): one link to ref-0001, the index finished. */
export async function indexed(agent: Agent, link: Obj = LINK(agent.doc)): Promise<void> {
  await agent.start();
  const task = await agent.task("index");
  await agent.ok(task, "read_reference", { sourceId: "manuscript", ids: ["s1"] });
  await agent.ok(task, "propose_reference_link", link);
  await agent.ok(task, "finish_reference_task", { summary: "인용 하나", limits: "전체 아님" });
}

const RATE_LIMITED = { outcome: "rate_limited", status: 429, body: "blocked" };
/** prepared(): the abstract only, the full text unavailable, the reviewer narrowing to it. */
export async function prepared(agent: Agent): Promise<void> {
  await indexed(agent);
  let task = await agent.task("prepare", "l1");
  let reply = await agent.ok(task, "resolve_reference", ROAD);
  await agent.lookup(reply.request.id, { outcome: "complete", body: CROSSREF_BODY });
  const cid = agent.state!.lookups[0].candidates[0].id;
  reply = await agent.ok(task, "get_reference_sources", { candidateId: cid });
  await agent.lookup(reply.request.id, RATE_LIMITED);
  for (let view = await agent.progress(); view.nextActions.length; view = await agent.progress()) {
    const action = view.nextActions[0];
    reply = await agent.ok(task, action.tool, action.arguments, `next action ${action.tool}`);
    if (reply.request) await agent.lookup(reply.request.id, RATE_LIMITED);
  }
  await agent.ok(task, "finish_reference_preparation", { summary: "초록 확보", limits: "본문 미확보" });
  const cp = agent.state!.jobs[0].checkpoint;
  await agent.apply("agent_checkpoint_action", { job_id: "j1", checkpoint_id: cp.id, choice: "use_available", reason: "합성 시험에서 초록 범위만 명시적으로 대조합니다." });
  await agent.apply("agent_resume", { job_id: "j1", checkpoint_id: cp.id });
  task = await agent.task("prepare", "l1");
  await agent.ok(task, "finish_reference_preparation", { summary: "초록 범위 대조", limits: "전문 미확인" });
}

/** assessment(rid, task, verdict): every frozen non-not_stated component judged on the first block's whole-block selection. */
export function assessment(task: Obj, rid = "ref-0001", verdict = "partial", question: unknown = null): Obj {
  const source = task.artifact.sources.find((x: Obj) => x.referenceId === rid);
  const sid = selections.options(task.artifact, source, source.blocks[0])[0][0].selectionId;
  return { reason: "주장의 범위를 대조했다.", limits: "읽은 구절의 판단", question,
    components: task.artifact.componentPlan.dimensions.filter((d: Obj) => d.status !== "not_stated")
      .map((d: Obj) => ({ componentId: d.id, verdict, reason: "합성 요소 대조", evidence: [{ selectionId: sid }] })) };
}
