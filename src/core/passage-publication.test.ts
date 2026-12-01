import assert from "node:assert/strict";
import {test} from "node:test";
import {LEGACY_METHOD_PUBLICATION, METHOD_PUBLICATION, methodPublication, rangeCovered} from "./passage-publication.ts";
const q = (blockId: string, start = 0, end = 100) => ({blockId, start, end});
const c = (id: string, target = q("a"), evidence = [q("a"), q("b")]) => ({id, kind: "inconsistency", target, evidence});
test("source range unions ignore handles/order but not a missing character, different block or genuinely new grounds", () => {
  assert.equal(rangeCovered(q("a"), [q("a", 50), q("a", 0, 50)]), true);
  assert.equal(rangeCovered(q("a"), [q("a", 51), q("a", 0, 50)]), false);
  assert.equal(rangeCovered(q("a"), [q("b")]), false);
  assert.deepEqual(methodPublication(c("P2", q("b"), [q("b"), q("a", 0, 50), q("a", 50)]), [c("P1")], [], []).possibleDuplicateOf, ["P1"]);
  assert.deepEqual(methodPublication(c("P2", q("c")), [c("P1")], [], []).holds, []);
  assert.deepEqual(methodPublication(c("P2", q("b"), [q("a"), q("b"), q("c")]), [c("P1")], [], []).holds, []);
});

test("counterevidence cannot become fresh grounds by moving into a target or support role", () => {
  const previous = {...c("P1"), counterEvidence: [q("c", 0, 50), q("c", 50)]};
  const repeated = c("P2", q("c"), [q("a"), q("c")]);
  const result = methodPublication(repeated, [previous], [], []);
  assert.equal(result.policy, METHOD_PUBLICATION);
  assert.deepEqual(result.holds, ["previous_source_grounds"]);
  assert.deepEqual(result.possibleDuplicateOf, ["P1"]);
  assert.equal(result.semanticEquivalenceVerified, false);
  const legacy = methodPublication(repeated, [previous], [], [], LEGACY_METHOD_PUBLICATION);
  assert.equal(legacy.policy, LEGACY_METHOD_PUBLICATION);
  assert.deepEqual(legacy.holds, []);
  assert.throws(() => methodPublication(repeated, [previous], [], [], "invented"), /Unknown/);
});

test("genuinely new counterevidence and uncovered source ranges are not swallowed by recurrence", () => {
  const prior = {...c("P1"), counterEvidence: [q("c", 0, 99)]};
  assert.deepEqual(methodPublication(c("P2", q("c")), [prior], [], []).holds, []);
  assert.deepEqual(methodPublication({...c("P2"), counterEvidence: [q("d")]}, [c("P1")], [], []).holds, []);
  const allRoles = {...prior, counterEvidence: [q("c")]};
  assert.deepEqual(methodPublication({...c("P2"), counterEvidence: [q("c")]}, [allRoles], [], []).possibleDuplicateOf, ["P1"]);
  // Missing fields on historical records remain safe; no source roles are inferred.
  assert.deepEqual(methodPublication(c("P2", q("c")), [c("P1")], [], []).holds, []);
});
