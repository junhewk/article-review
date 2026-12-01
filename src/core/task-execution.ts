/** core/src/crp_core/task_execution.py: the declared model-task lifecycle the pi host enforces. */
export const POLICY = {
  version: "bounded-task-completion-3",
  requireSubmission: true,
  maxInputCorrections: 2,
  maxUnsubmittedTurns: 2,
  unsubmittedMessage:
    "Host execution feedback: no registered tool was called and nothing was submitted. "
    + "Text containing tool-call markup is ordinary text, not an executed tool. "
    + "Use the exact currently declared tool names through the tool-call channel. "
    + "Continue this same task within its remaining allowance; do not repeat the prose.",
};

export function executionPolicy(completionTools: string[], submissionTools?: string[] | null, initialTools?: string[] | null,
  finalSubmissionTools?: string[] | null) {
  return {
    ...POLICY,
    completionTools: [...completionTools],
    submissionTools: [...(submissionTools?.length ? submissionTools : completionTools)],
    initialTools: [...(initialTools ?? [])],
    reserveSubmissionRequests: 2,
    ...(finalSubmissionTools?.length ? { finalSubmissionTools: [...finalSubmissionTools],
      finalSubmissionInstruction: "This is the last funded response. Use separate registered submission tool calls in order, then finish_segment. "
        + "A reconstruction or candidate is not a field inside finish_segment. Batch validated submissions and finish in this response; no further request is funded. "
        + "An empty finish is valid when there is no concern; never invent one to meet a quota." } : {}),
  };
}
