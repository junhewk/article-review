/** core/src/crp_core/errors.py. A ReviewError reaches the reviewer as its message. */
export class ReviewError extends Error {
  constructor(message: string) { super(message); this.name = "ReviewError"; }
}

/** Rejected input the current model task may correct without restarting or accepting it. */
export class CorrectableToolInput extends ReviewError {
  readonly details: Record<string, unknown>;
  constructor(message: string, details?: Record<string, unknown> | null) {
    super(message); this.name = "CorrectableToolInput"; this.details = details || {};
  }
}
