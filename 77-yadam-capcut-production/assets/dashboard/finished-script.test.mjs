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
 const intro='\uFEFF# 인트로\r\n“무슨 일이 있었을까요?” 🎙️\r\n\r\n';
 const body='# 본편\r\n'+'본문. '.repeat(2600)+'\r\n\r\n';
 const closing='# 마무리 내레이션\r\n오늘 이야기가 마음에 닿으셨기를 바랍니다.';
 const text=intro+body+closing;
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
 const manifest=read(verify);
 const parts=manifest.files.map(item=>fs.readFileSync(path.join(path.dirname(verify),item.file)));
 assert(Buffer.concat(parts).equals(Buffer.from(text)));
 assert(fs.readFileSync(path.join(p,manifest.combinedFile)).equals(Buffer.from(text)));
 assert.equal(fs.readFileSync(path.join(p,manifest.fullFile),'utf8'),body);
 assert.equal(parts[0].toString(),intro);
 assert.equal(parts.at(-1).toString(),closing);
 assert.deepEqual(manifest.sections.map(item=>item.id),['intro','body','closing']);
 assert(manifest.files.every((item,i)=>item.characters<=10000&&item.characters===Array.from(parts[i].toString()).length));
 assert.equal(manifest.characters,Array.from(text).length);
 assert(read(steps)[4].resultFiles.some(file=>file.label==='마무리 나레이션'));
});


async function waitForFlow(flow){
 for(let attempt=0;attempt<25&&flow.busy('test');attempt++)await new Promise(setImmediate);
 assert(!flow.busy('test'));
}

for(const mode of ['unlabelled','codex','manual'])test('supports '+mode+' section boundaries',async t=>{
 const base=fs.mkdtempSync(path.resolve('finished-script-test-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dir=path.join(base,'sessions','test');
 fs.mkdirSync(dir,{recursive:true});
 const state=path.join(dir,'current-work.json'),steps=path.join(dir,'steps.json');
 fs.writeFileSync(state,JSON.stringify({dashboardSession:'test'}));
 fs.writeFileSync(steps,'{}');
 const intro='“여러분, 이 사람은 왜 돌아왔을까요?”\r\n\r\n';
 const unlabelled=mode==='unlabelled';
 const body=(unlabelled?'아주 오랜 옛날, 충청도에 나무꾼이 살았습니다.':'솔고개에 아비와 딸이 살았습니다.')+'\n둘은 봄날 다시 만났습니다.\n\n';
 const closing=unlabelled?'저는 이 이야기를 마치고도 그 손을 기억합니다.':'가슴에 남는 한마디를 건네고 싶습니다.';
 const text=intro+body+closing;
 let attempts=0;
 const runner={isBusy:()=>false,snapshot:()=>({available:true}),ensureProjectIdle(){},
  async resolveDubbingStarts(){attempts++;return mode==='codex'?{body:'솔고개에',closing:'가슴에 남는'}:null;},
  async runFinishedScript(session,{step,expectedProjectPath:p}){
   const names=step===5?['image.png']:['plan.json','prompts.txt'];
   for(const name of names)fs.writeFileSync(path.join(p,name),'test');
   fs.writeFileSync(steps,JSON.stringify({...read(steps),[step]:{state:'completed',resultFiles:names.map(path=>({path}))}}));
   return {phase:'completed'};
  }};
 const flow=createFinishedScriptFlow({stateBase:base,allowedRoot:path.join(base,'projects'),runner});
 const {projectPath:p}=flow.start('test',{title:'구간 검증',file:Buffer.from(text).toString('base64'),expectedProjectPath:null,resetAt:null});
 await waitForFlow(flow);
 if(mode==='manual'){
  assert.equal(read(steps)[3].state,'completed');
  assert.equal(read(steps)[4].state,'awaiting_input');
  assert.equal(read(state).externalScript.step,4);
  assert.equal(read(steps)[5],undefined);
  const input={resume:true,expectedProjectPath:p,resetAt:read(state).resetAt};
  assert.throws(()=>flow.start('test',{...input,dubbingStarts:{body:'가슴에 남는',closing:'솔고개에'}}),/첫 문구/);
  flow.start('test',{...input,dubbingStarts:{body:'솔고개에',closing:'가슴에 남는'}});
  await waitForFlow(flow);
 }
 const manifestPath=path.join(p,read(state).dubbingVerificationPath);
 const manifest=read(manifestPath);
 const actual=manifest.files.map(item=>fs.readFileSync(path.join(path.dirname(manifestPath),item.file),'utf8'));
 assert.deepEqual(actual,[intro,body,closing]);
 assert.equal(attempts,unlabelled?0:1);
 assert.equal(read(state).step,7);
});
