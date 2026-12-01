import assert from "node:assert/strict";
import {test} from "node:test";
import {agentStart,agentTask,agentTool,agentIndexHandoff,agentFinish} from "./reference-agent.ts";
import {referenceStart} from "./reference-review.ts";
import {CONCERN_POLICY} from "./citation-concern.ts";
import {INDEX_SUBMISSION,recognizedCitationPairs} from "./reference-index-submission.ts";
import {CorrectableToolInput} from "./errors.ts";
const doc={sha256:"index-submission-control",segments:[
  {segment_id:"a",locator:"a",kind:"paragraph",text:"One statement [1]. Another use of [1]."},
  {segment_id:"b",locator:"b",kind:"paragraph",text:"Another statement [2]."},
  {segment_id:"h",locator:"h",kind:"heading",text:"References"},
  {segment_id:"r1",locator:"r1",kind:"paragraph",text:"[1] Smith J. Synthetic study. Journal. 2020;1:1."},
  {segment_id:"r2",locator:"r2",kind:"paragraph",text:"[2] Jones K. Synthetic report. Journal. 2021;2:2."}]};
const finish={summary:"Links described here are not actual submissions.",limits:"Not a semantic certificate."};
function fixture(d:any=doc,legacy=false){let state=agentStart(d,null,"j",referenceStart(d).entries,null,null,"",legacy?null:CONCERN_POLICY);
  let task=agentTask(d,state,"j","index","","en");
  const tool=(name:string,params:any)=>{const r:any=agentTool(d,state,task.artifact,name,structuredClone(params),"en");state=r.state;task={...task,artifact:r.artifact};return r;};
  return {tool,state:()=>state,task:()=>task};}
const link=(id:string,blockId:string,referenceId:string,quote:string)=>({id,claim:{blockId,quote},referenceIds:[referenceId],priority:"normal",reason:"Map the actual marked claim, without judging support."});

test("a real index finish cannot launder unsubmitted prose proposals or skip a recognized citation block",()=>{
  const f=fixture();assert.equal(f.state().jobs[0].indexSubmissionPolicy,INDEX_SUBMISSION);
  assert.equal(f.task().packet.indexSubmission.pendingCount,2);assert.equal(f.task().packet.indexSubmission.readCredit,false);
  assert.deepEqual(f.task().artifact.read,[]);
  assert.throws(()=>f.tool("propose_reference_link",link("l1","a","ref-0001","One statement")),/Read the actual/);
  f.tool("read_reference",{sourceId:"manuscript",ids:["a","b"]});const before=structuredClone(f.state());
  assert.throws(()=>f.tool("finish_reference_task",{...finish,summary:JSON.stringify(link("l1","a","ref-0001","One statement"))}),e=>e instanceof CorrectableToolInput
    &&e.details.pendingCount===2&&e.details.indexFinished===false&&e.details.noAutomaticSubmission===true&&e.details.freshRetryAllowed===false);
  assert.deepEqual(f.state(),before);assert.equal(f.state().jobs[0].links.length,0);assert.equal(f.task().artifact.done,false);
  f.tool("propose_reference_link",link("l1","a","ref-0001","One statement"));
  assert.throws(()=>f.tool("finish_reference_task",finish),e=>e instanceof CorrectableToolInput&&e.details.pendingCount===1);
  assert.equal(f.state().jobs[0].links.length,1);
  f.tool("propose_reference_link",link("l2","b","ref-0002","Another statement"));assert.equal(f.tool("finish_reference_task",finish).done,true);
  const coverage=f.state().jobs[0].indexSubmission;assert.equal(coverage.submittedPairs,2);assert.equal(coverage.pendingCount,0);assert.equal(coverage.semanticCoverageVerified,false);
});

test("native parser inventory excludes bibliography and ambiguous/provisional identities; repetition is not semantic claim completeness",()=>{
  const entries=referenceStart(doc).entries;assert.deepEqual(recognizedCitationPairs(doc,entries),[{blockId:"a",referenceId:"ref-0001"},{blockId:"b",referenceId:"ref-0002"}]);
  assert.deepEqual(recognizedCitationPairs(doc,[{...entries[0],boundaryUnverified:true},entries[1]]),[{blockId:"b",referenceId:"ref-0002"}]);
  assert.deepEqual(recognizedCitationPairs(doc,[...entries,{...entries[0],reference_id:"duplicate"}]),[{blockId:"b",referenceId:"ref-0002"}]);
  const d={segments:[{segment_id:"a",locator:"a",text:"Smith (2020) and Jones (2021)."},{segment_id:"h",locator:"h",text:"References"},{segment_id:"r",locator:"r",text:"Smith (2020). [1]"}]};
  assert.deepEqual(recognizedCitationPairs(d,[{reference_id:"s",key:"smith:2020"},{reference_id:"j",key:"jones:2021"}]),[{blockId:"a",referenceId:"s"},{blockId:"a",referenceId:"j"}]);
});

test("empty native inventories add no quota, legacy jobs are not upgraded, and changed markers fail closed",()=>{
  const old=fixture(doc,true);assert.equal(old.task().packet.indexSubmission,undefined);assert.equal(old.tool("finish_reference_task",finish).done,true);
  const d=structuredClone(doc);d.segments[0].text="Unmarked background.";d.segments[1].text="Unmarked background too.";
  const empty=fixture(d);assert.equal(empty.task().packet.indexSubmission.pendingCount,0);assert.equal(empty.tool("finish_reference_task",finish).done,true);
  const f=fixture(),state=f.state();state.jobs[0].indexSubmissionPolicy="unknown";assert.throws(()=>agentTask(doc,state,"j","index"),/Unknown reference index/);
  const g=fixture(),artifact=structuredClone(g.task().artifact);delete artifact.indexSubmissionPolicy;
  assert.throws(()=>agentTool(doc,g.state(),artifact,"finish_reference_task",finish),/policy changed/);
  const bypass=fixture().state();bypass.jobs[0].indexFinished=true;bypass.jobs[0].indexStop="model_finish";
  assert.throws(()=>agentFinish(doc,bypass,"j","complete"),/recognized citation blocks/i);
});

test("the existing twelve-link capacity still hands off a partial batch without demanding another model call",()=>{
  const d={...doc,sha256:"index-capacity-submission",segments:[...Array.from({length:14},(_,i)=>({segment_id:"p"+i,locator:"p"+i,kind:"paragraph",text:"Statement "+i+" [1]."})),...doc.segments.slice(2)]},f=fixture(d);
  for(let i=0;i<12;i++){f.tool("read_reference",{sourceId:"manuscript",ids:["p"+i]});f.tool("propose_reference_link",link("l"+i,"p"+i,"ref-0001","Statement "+i));}
  const h:any=agentIndexHandoff(d,f.state(),f.task().artifact,"en");assert.equal(h.closed,true);assert.equal(h.state.jobs[0].indexStop,"capacity");
  assert.equal(h.state.jobs[0].indexSubmission.pendingCount,2);assert.equal(h.state.jobs[0].indexSubmission.batchLimitReached,true);assert.equal(h.artifact.done,true);
});
