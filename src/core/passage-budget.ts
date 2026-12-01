/** New methodology jobs share their already-approved requests, never mint more funding. */
export const METHOD_UNIT_BUDGET = {
  version: "shared-method-unit-requests-1",
  nominalRequests: 8,
  perUnitCeiling: 12,
  reserveUntouchedRequests: 3,
} as const;
