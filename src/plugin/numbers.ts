/**
 * The numbers check on a work folder (core/numbers.ts): numbers_check scans the source and
 * recomputes what it finds; numbers_calculate records one check the agent asks for, on values it
 * gives as printed in named blocks. numbers/state.json keeps both; report.md is rewritten after
 * every call. No model is called and nothing leaves the machine.
 */
import fs from "node:fs";
import path from "node:path";
import { CALCULATIONS, NUMBERS_VERSION, calculate, scanNumbers } from "../core/numbers.ts";
import { report, summary } from "./numbers-summary.ts";
import { SHOW, type Language } from "./present.ts";
import { DIR, LANGUAGE, ToolError, message, readJson, schemaProblem, writeJson, writePrivate, type Module, type Obj, type Tool } from "./common.ts";
import type { Workspace } from "./workspace.ts";
import { withStructure } from "./structure-summary.ts";

const WORK = DIR("The work_dir returned by open_source.");
const VALUE = { type: "string", minLength: 1, maxLength: 40, description: "A number exactly as printed in the named blocks." };

export class NumbersModule implements Module {
  constructor(private readonly workspace: Workspace) {}

  tools(): Tool[] {
    return [{
      name: "numbers_check",
      description: "Recompute the statistics the source prints in recognisable forms: p values from test statistics (t, F, χ², r, z), "
        + "percentages from counts, and ratio estimates (OR, RR, HR) against their confidence intervals. Returns a summary of what "
        + "disagreed, to show the user, and writes numbers/report.md with every check. Calling it again rescans and keeps requested calculations.",
      inputSchema: { type: "object", additionalProperties: false, required: ["work_dir"], properties: { work_dir: WORK, language: LANGUAGE } },
    }, {
      name: "numbers_calculate",
      description: "Check numbers the scan cannot pair, such as a mean and its n in a table. Give the kind, each value exactly as "
        + "printed, and the blocks (seg-…) where they are printed; the server confirms every value appears there and computes. "
        + "grim: mean, n (items for a multi-item scale); grimmer: mean, sd, n; percent: count, total, percent; sum: parts, total; "
        + "test_p: test (t, F, chi2, r, z), statistic, df, p, comparison; ratio_ci: estimate, lower, upper, and optionally p and comparison; "
        + "two_by_two: events1, total1, events2, total2 and at least one printed estimate (odds ratio), statistic (χ²) or p, optionally "
        + "lower, upper and comparison; power_two_proportions: percent1, percent2, n (per group), power, alpha as printed.",
      inputSchema: { type: "object", additionalProperties: false, required: ["work_dir", "kind", "values", "blocks"], properties: {
        work_dir: WORK,
        kind: { type: "string", enum: [...CALCULATIONS] },
        values: { type: "object", additionalProperties: false, properties: {
          mean: VALUE, sd: VALUE, n: VALUE, count: VALUE, total: VALUE, percent: VALUE, statistic: VALUE, p: VALUE,
          estimate: VALUE, lower: VALUE, upper: VALUE, events1: VALUE, total1: VALUE, events2: VALUE, total2: VALUE,
          percent1: VALUE, percent2: VALUE, power: VALUE, alpha: VALUE,
          parts: { type: "array", minItems: 2, maxItems: 50, items: VALUE },
          df: { type: "array", minItems: 1, maxItems: 2, items: VALUE },
          test: { type: "string", enum: ["t", "F", "chi2", "r", "z"] },
          comparison: { type: "string", enum: ["=", "<", ">"], description: "How p is printed: p = .03, p < .05, p > .05 (default =)." },
        } },
        blocks: { type: "array", minItems: 1, maxItems: 10, items: { type: "string", minLength: 1, maxLength: 40 }, description: "The block IDs where the values are printed." },
        items: { type: "integer", minimum: 1, maximum: 1000, description: "grim: the number of items a scale score sums (default 1)." },
        label: { type: "string", minLength: 1, maxLength: 120, description: "Where the values come from, such as \"Table 2, control group\"." },
        language: LANGUAGE,
      } },
    }];
  }

  key(args: Obj) { return typeof args?.work_dir === "string" ? this.workspace.resolve(args.work_dir) + "#numbers" : null; }

  async call(name: string, args: Obj): Promise<Obj> {
    const tool = this.tools().find(t => t.name === name);
    if (!tool) throw new ToolError(`Unknown tool ${name}`);
    const problem = schemaProblem(args ?? {}, tool.inputSchema);
    if (problem) throw new ToolError(problem);
    const { dir: workDir, document, source } = await this.workspace.load(args.work_dir);
    const dir = path.join(workDir, "numbers"), file = path.join(dir, "state.json"), reportPath = path.join(dir, "report.md");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const previous: Obj | null = fs.existsSync(file) ? readJson(file) : null;
    const kept = previous?.version === NUMBERS_VERSION && previous.sourceSha256 === document.sha256 ? previous : null;
    const language: Language = args.language ?? kept?.language ?? "en";
    const state: Obj = { version: NUMBERS_VERSION, sourceSha256: document.sha256, language,
      scan: name === "numbers_check" || !kept ? scanNumbers(document) : kept.scan, calculations: kept?.calculations ?? [] };
    let calculation: Obj | null = null;
    if (name === "numbers_calculate") {
      try { calculation = calculate(document, args, `C${state.calculations.length + 1}`); }
      catch (error) { throw new ToolError(message(error)); }
      state.calculations.push(calculation);
    }
    writeJson(file, state);
    writePrivate(reportPath, report(state, language, source.name));
    return { ...(calculation ? { calculation } : {}), checked: state.scan.findings.length + state.calculations.length,
      summary: withStructure(summary(state, language, reportPath), document, language), show: SHOW, report: reportPath };
  }
}
