import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export const workflowVersion=4;

export function migrateWorkflow(current,steps,runs) {
 const version=Number(current.workflowOrderVersion)||1;
 if(version>=workflowVersion)return null;
 const toCurrent=step=>{
  const old=version===1?({10:11,11:13,12:10}[step]??step):version===2&&step===12?13:step;
  return old>=10&&old<=13?old+1:old;
 };
 const map=records=>Object.fromEntries(Object.entries(records??{}).map(([n,value])=>[toCurrent(Number(n)),value]));
 const nextSteps=map(steps);
 const next={...current,workflowOrderVersion:workflowVersion,step:toCurrent(current.step??0)};
 if(Number.isInteger(next.restartFromStep))next.restartFromStep=toCurrent(next.restartFromStep);
 if(typeof next.nextInput==='string')next.nextInput=next.nextInput.replace(/(1[0-3])단계/g,(_,n)=>toCurrent(Number(n))+'단계');
 if(next.folderCleanup?.at){
  nextSteps[10]={state:'completed',completionSource:'legacy_cleanup',completedAt:next.folderCleanup.at,
                 resultText:'이전 폴더 정리 완료 기록을 이어받았습니다.'};
  if(Array.isArray(next.folderCleanup.pending))next.folderCleanup={...next.folderCleanup,pending:next.folderCleanup.pending.map(toCurrent)};
 }else if([nextSteps[11],nextSteps[12],nextSteps[13],nextSteps[14]].some(s=>s?.state==='completed')){
  nextSteps[10]={state:'awaiting_input',resultText:'이전 워크플로에서 제작한 작품입니다. 기존 편집을 유지하며 필요할 때 폴더 정리를 확인하세요.'};
 }
 if(next.projectPath&&steps[9]?.state==='completed'&&!nextSteps[10]&&next.step===11&&nextSteps[11]?.state!=='completed'&&!['closed','finished'].includes(next.projectStatus)){
  next.step=10;
  next.status='awaiting_input';
  next.nextInput='10단계 폴더 정리 버튼을 눌러 주세요.';
 }
 return {current:next,steps:nextSteps,runs:runs?{...runs,steps:map(runs.steps)}:null};
}

export function migrateSession(stateDir,session) {
 const currentFile=path.join(stateDir,'current-work.json'),stepsFile=path.join(stateDir,'steps.json');
 if(!fs.existsSync(currentFile)||!fs.existsSync(stepsFile))return;
 const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 const current=read(currentFile);
 if(current.dashboardSession!==session||Number(current.workflowOrderVersion)>=workflowVersion)return;
 const runsFile=path.join(stateDir,'dashboard-runs.json');
 const migrated=migrateWorkflow(current,read(stepsFile),fs.existsSync(runsFile)?read(runsFile):null);
 const files=[[stepsFile,migrated.steps],[currentFile,migrated.current]];
 if(migrated.runs)files.unshift([runsFile,migrated.runs]);
 const originals=files.map(([file])=>fs.readFileSync(file));
 const write=(file,value)=>{
  const temp=file+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(temp,value,{flag:'wx'});fs.renameSync(temp,file);}
  finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
 };
 let written=0;
 try{for(const [file,value] of files){write(file,JSON.stringify(value,null,2)+'\n');written++;}}
 catch(error){while(written>0){written--;write(files[written][0],originals[written]);}throw error;}
}
