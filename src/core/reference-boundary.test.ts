import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {partitionSegments} from "./references.ts";
import {referenceStart} from "./reference-review.ts";
import {parseDocument} from "./parsers.ts";
import {citationChecks} from "./citation-checks.ts";

test("standalone bibliography headings outrank prose mentions without truncating body citations",()=>{
  for(const title of ["References","Bibliography:","7. Literature cited","참고 문헌 :"]){
    const segments=[
      {locator:"p1",text:"Our bibliography is discussed below; see [1] and [2].",kind:"paragraph"},
      {locator:"p2",text:"References to service roles are descriptions, not independent studies.",kind:"paragraph"},
      {locator:"h",text:title,kind:"heading"},
      {locator:"r1",text:"[1] First source. doi:10.1234/one",kind:"paragraph"},
      {locator:"r2",text:"[2] Second source. doi:10.1234/two",kind:"paragraph"},
    ];
    const [body,refs,warnings]=partitionSegments(segments);
    assert.deepEqual(body.map(b=>b.locator),["p1","p2"]);assert.deepEqual(refs.map(b=>b.locator),["r1","r2"]);assert.deepEqual(warnings,[]);
    const state=referenceStart({sha256:"synthetic-boundary",segments});assert.equal(state.entries.length,2);assert.ok(state.entries.every((e:any)=>!e.boundaryUnverified));assert.deepEqual(state.issues,[]);
  }
});

test("note text cannot become a standalone bibliography boundary; coalesced legacy entries remain readable",()=>{
  const segments=[{locator:"p1",kind:"paragraph",text:"A prior claim [1]."},{locator:"footnote:1",kind:"footnote",text:"References"},
    {locator:"p2",kind:"paragraph",text:"Literature cited: [1] First source. doi:10.1234/one"}];
  const [body,refs]=partitionSegments(segments);assert.ok(body.some(b=>b.locator==="footnote:1"));assert.match(refs[0].text,/First source/);
});

test("retained scoping fixtures yield exactly two real bibliography entries instead of manuscript paragraphs",async()=>{
  for(const id of ["a","b"]){
    const file=path.resolve(`test/fixtures/release-scoping-${id}/paper.md`);assert.ok(fs.existsSync(file));
    const parsed=await parseDocument(file),document={sha256:"synthetic-"+id,segments:parsed.segments},state=referenceStart(document),report=citationChecks(document,state);
    assert.equal(state.entries.length,2);assert.equal(state.parseConfidence,"high");assert.deepEqual(state.issues,[]);
    assert.deepEqual(state.entries.map((e:any)=>e.dois),[["10.1136/bmj.n71"],["10.1186/2046-4053-4-1"]]);
    assert.ok(state.entries.every((e:any)=>!e.boundaryUnverified));assert.equal(report.mechanical.referenceCount,2);assert.equal(report.mechanical.modelCalls,0);assert.equal(report.mechanical.networkRequests,0);
    assert.ok(report.basic.entries.every((e:any)=>e.status==="not_checked"));assert.deepEqual(state.lookups,[]);
  }
});
