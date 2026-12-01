/** A readable export of the submitted reconstruction, without semantic rewriting or scoring. */
export function backboneText(result: Record<string, any>, language: "ko" | "en" = "ko"): string {
  const ko = language === "ko";
  if (result.status !== "complete") return `${ko ? "재구성 미완료" : "Reconstruction incomplete"}\n\n${result.scope}\n${result.limits}\n`;
  const types: Record<string, string> = ko ? { evaluative: "가치 평가", normative: "규범적 주장", factual: "사실 주장",
    comparative: "비교", conceptual: "개념적 주장", other: "기타" } : {};
  const roles: Record<string, string> = ko ? { premise: "전제", intermediate_conclusion: "소결", main_conclusion: "주 결론" } : {};
  const materialTypes: Record<string, string> = ko ? { example: "예시", analogy: "비유", thought_experiment: "사고 실험",
    definition: "정의", objection: "반론", reply: "응답", qualification: "한정", context: "맥락" } : {};
  const numbers = new Map(result.steps.map((step: any, index: number) => [step.id, index + 1]));
  const lines = [ko ? "논증 재구성 초안" : "Argument reconstruction draft",
    ko ? "모델이 제안한 읽기입니다. 누락과 오류가 있을 수 있으며, 연구자가 원문과 함께 판단하고 수정합니다."
      : "A model-proposed reading. Omissions and errors can remain; the researcher judges and edits it alongside the source.", "",
    `${ko ? "해결하려는 문제" : "Problem addressed"}: ${result.problem.statement}`, ""];
  for (const [index, step] of result.steps.entries()) {
    lines.push(`${index + 1}. ${step.statement} [${roles[step.role] ?? step.role} · ${types[step.claimType] ?? step.claimType}]`);
    if (step.attribution === "model_inferred") lines.push(`   ${ko ? "재구성에서 보충한 주장" : "Added in reconstruction"}`);
    for (const condition of step.conditions) lines.push(`   ${ko ? "조건" : "Condition"}: ${condition}`);
    for (const qualification of step.qualifications) lines.push(`   ${ko ? "한정" : "Qualification"}: ${qualification}`);
  }
  lines.push("", ko ? "논증 연결" : "Reasoning connections");
  for (const connection of result.connections) {
    lines.push(`${connection.from.map((id: string) => numbers.get(id)).join(" + ")} → ${numbers.get(connection.to)}: ${connection.explanation}`);
    if (connection.inference?.kind === "rule_application") {
      const rule = result.steps.find((step: any) => step.id === connection.inference.ruleId);
      for (const binding of connection.inference.bindings) lines.push(`   ${ko ? "적용 조건" : "Applied condition"}: ${rule.conditions[binding.conditionIndex]} ← ${binding.groundIds.map((id: string) => numbers.get(id)).join(" + ")}`);
    }
  }
  lines.push("", ko ? "관련 예시·논의" : "Attached examples and discussion");
  for (const material of result.supportingMaterial) lines.push(`[${material.targetStepIds.map((id: string) => numbers.get(id)).join(", ")}] ${materialTypes[material.kind] ?? material.kind}: ${material.summary}`);
  lines.push("", `${ko ? "범위" : "Scope"}: ${result.scope}`, `${ko ? "한계" : "Limits"}: ${result.limits}`);
  return lines.join("\n") + "\n";
}
