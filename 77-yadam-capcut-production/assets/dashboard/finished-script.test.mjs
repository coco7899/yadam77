import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createFinishedScriptFlow} from './finished-script.mjs';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
for(const pause of [false,true])test(pause?'resume from 5 without repeating 3 or 4':'00 skips topic and synopsis, verifies the entire script and chains 5 and 6',async t=>{
 const base=fs.mkdtempSync(path.resolve('finished-script-test-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dir=path.join(base,'sessions','test');
 fs.mkdirSync(dir,{recursive:true});
 const state=path.join(dir,'current-work.json'),steps=path.join(dir,'steps.json');
 fs.writeFileSync(state,JSON.stringify({dashboardSession:'test'}));fs.writeFileSync(steps,'{}');
 const text='인트로\r\n'+'본문. '.repeat(2600)+'\n작가의 한마디';
 const calls=[];
 const runner={isBusy:()=>false,snapshot:()=>({available:true}),ensureProjectIdle(){},
 async runFinishedScript(session,{step,expectedProjectPath:p}){
  calls.push(step);
  if(pause&&calls.length===1)return {phase:'failed',text:'중단'};
  const files=step===5?['image.png']:['plan.json','script.txt'];
  for(const f of files)fs.writeFileSync(path.join(p,f),'test');
  fs.writeFileSync(steps,JSON.stringify({...read(steps),[step]:{state:'completed',resultFiles:files.map(path=>({path}))}}));
  return {phase:'completed'};
 }};
 const flow=createFinishedScriptFlow({stateBase:base,allowedRoot:path.join(base,'projects'),runner});
 const {projectPath:p}=flow.start('test',{title:'검증',text,expectedProjectPath:null,resetAt:null});
 const finish=async()=>{for(let i=0;i<20&&flow.busy('test');i++)await new Promise(setImmediate);assert(!flow.busy('test'))};
 await finish();
 if(pause){
  assert.equal(read(state).externalScript.phase,'paused');
  flow.start('test',{resume:true,expectedProjectPath:p,resetAt:read(state).resetAt});await finish();
 }
 assert.deepEqual(calls,pause?[5,5,6]:[5,6]);
 assert.deepEqual(Object.values(read(steps)).map(x=>x.state),['skipped','skipped','completed','completed','completed','completed','awaiting_input']);
 const w=read(state);
 assert.equal(w.step,7);assert.equal(w.externalScript.renderScope,'intro_body_author_closing');
 assert(!fs.existsSync(path.join(p,'제작관리/시놉시스.md')));
 const verify=path.join(p,w.dubbingVerificationPath);
 assert.equal(read(verify).files.map(x=>fs.readFileSync(path.join(path.dirname(verify),x.file),'utf8')).join(''),text);
});
