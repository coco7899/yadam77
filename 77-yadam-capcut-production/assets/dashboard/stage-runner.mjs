import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createCodexWorker} from './codex-worker.mjs';

const stageNames=[
 '주제·영상 길이 선택','시놉시스','대본 작성·검수','더빙용 원고 확정','스타일·캐릭터·참조 에셋',
 '이미지프롬프트생성','파일 검증·스토리 매칭','이미지 연결표','본편 렌더링·검수',
 'CapCut으로 보내기','인트로 제작','고정화자 영상제작','썸네일·업로드 준비'
];

const activityTimeoutMs=5*60*1000;

function read(file){
 try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
 catch(error){if(error.code==='ENOENT')return {};throw error;}
}

function save(file,data){
 const temporary=file+'.'+randomUUID()+'.tmp';
 try{fs.writeFileSync(temporary,JSON.stringify(data,null,2)+'\n',{flag:'wx'});fs.renameSync(temporary,file);}
 finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}

function isWithin(root,filename){
 const relative=path.relative(root,filename);
 return Boolean(relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative));
}

export function appendTopicCandidates(selection,batch){
 if(!Array.isArray(batch)||batch.length!==3)throw Error('새 후보 3개를 확인하지 못했습니다. 다시 시도해 주세요.');
 const candidates=selection.candidates??[];
 const seen=new Set([...(selection.seenTitles??[]),...candidates.map(item=>item.title)]);
 const titleKey=title=>title.normalize('NFC').trim().toLowerCase();
 const used=new Set([...seen].map(titleKey));
 const start=candidates.reduce((max,item)=>Math.max(max,item.number),0);
 const additional=batch.map((item,index)=>{
  const {title,summary,genre,mood,origin}=item??{};
  if(![title,summary,origin].every(value=>typeof value==='string'&&value.trim())||
     ![genre,mood].every(list=>Array.isArray(list)&&list.every(value=>typeof value==='string'))||used.has(titleKey(title))){
   throw Error('새 후보의 내용이 빠졌거나 기존 제목과 겹칩니다. 다시 시도해 주세요.');
  }
  used.add(titleKey(title));
  return {number:start+index+1,title:title.trim(),summary,genre,mood,origin};
 });
 return {...selection,candidates:[...candidates,...additional],seenTitles:[...seen],batchNumber:(selection.batchNumber??0)+1};
}

export function createStageRunner({stateBase,workspaceRoot,skillRoot,cli,onResult,launch}){
 const active=new Map();
 const files=session=>{
  if(!/^[a-zA-Z0-9_-]{1,96}$/.test(session??''))throw Error('현재 채팅의 현황표를 열어 주세요.');
  const stateDir=path.join(stateBase,'sessions',session);
  return {
   current:path.join(stateDir,'current-work.json'),
   steps:path.join(stateDir,'steps.json'),
   runs:path.join(stateDir,'dashboard-runs.json')
  };
 };
 const available=Boolean(cli&&path.isAbsolute(cli)&&fs.existsSync(cli)&&skillRoot&&fs.existsSync(path.join(skillRoot,'SKILL.md')));
 const worker=available?createCodexWorker({cli,workspaceRoot,launch}):null;
 worker?.warm();
 const isBusy=session=>active.has(session);
 const ensureIdle=session=>{if(isBusy(session))throw Error('현재 작업이 끝난 뒤 다시 시도해 주세요.');};
 function ensureProjectIdle(projectPath){
  if(projectPath&&[...active.values()].some(job=>job.projectPath&&!path.relative(job.projectPath,projectPath))){
   throw Error('다른 현황표에서 이 작품을 작업 중입니다.');
  }
 }

 function storedRuns(session,current){
  if(!session||current.dashboardSession!==session)return {};
  const stored=read(files(session).runs);
  return stored.generation===(current.resetAt??null)?stored.steps??{}:{};
 }

 function snapshot(session,current){
  const job=active.get(session);
  const runs=Object.fromEntries(Object.entries(storedRuns(session,current)).map(([step,run])=>{
   const running=run.phase==='running'&&job?.id===run.id;
   return [step,{
    id:run.id,
    phase:run.phase==='running'&&!running?'interrupted':run.phase,
    moreTopics:run.moreTopics,
    topicError:run.moreTopics&&run.phase==='failed'?run.text:undefined,
    stalled:running&&Date.now()-job.lastActivityAt>=activityTimeoutMs,
    resultAvailable:Boolean(run.text)
   }];
  }));
  return {available,busy:isBusy(session),runs};
 }

 function result(session,step,current){
  return storedRuns(session,current)[step]?.text??null;
 }

 function start(session,input,reviewRequired=[],topicBatch){
  const sessionFiles=files(session);
  const current=read(sessionFiles.current);
  const steps=read(sessionFiles.steps);
  const {step,expectedProjectPath,note}=input??{};
  const moreTopics=topicBatch!==undefined;
  const projectPath=current.projectPath??null;
  if(current.dashboardSession!==session||expectedProjectPath!==projectPath||(input.resetAt??null)!==(current.resetAt??null)){
   throw Error('현재 작품이 바뀌었습니다. 현황표를 새로고침해 주세요.');
  }
  if(!Number.isInteger(step)||!stageNames[step-1])throw Error('1~13단계 중 하나를 선택해 주세요.');
  if(note!==undefined&&(typeof note!=='string'||note.length>1000))throw Error('추가 내용은 1,000자까지 입력할 수 있습니다.');
  ensureIdle(session);
  if(!available)throw Error('이 PC의 Codex 실행기에 연결할 수 없습니다.');
  if(current.projectStatus==='closed')throw Error('종료된 작품입니다. 새 이야기는 상단 리셋으로 시작해 주세요.');
  const completed=steps[step]?.state==='completed';
  if(completed&&!reviewRequired.includes(step))throw Error('이미 완료된 단계입니다.');
  if(moreTopics){
   const selection=current.topicSelection;
   if(step!==1||projectPath||current.step!==1||current.status!=='awaiting_input'||current.topic||selection?.submittedAt||
      !selection?.candidates?.length||(selection.batchNumber??0)!==topicBatch)throw Error('현재 주제 후보를 다시 확인해 주세요.');
  }else if(step===1&&current.topicSelection?.candidates?.length&&!current.topicSelection.submittedAt){
   throw Error('위에서 주제와 길이를 먼저 선택해 주세요.');
  }
  if(step>=2&&(!current.topic||!current.duration))throw Error('먼저 1단계에서 주제와 영상 길이를 선택해 주세요.');
  if(step>=3&&!projectPath)throw Error('먼저 2단계에서 시놉시스를 작성해 주세요.');
  if(projectPath){
   const resolved=fs.realpathSync(projectPath);
   const workspace=fs.realpathSync(workspaceRoot);
   if(path.relative(projectPath,resolved)||!['야담작업','❤️야담작업'].some(folder=>isWithin(path.join(workspace,folder),resolved))){
    throw Error('현재 작품 폴더가 지정된 작업 범위에 없습니다.');
   }
   ensureProjectIdle(resolved);
  }
  const generation=current.resetAt??null;
  const id=randomUUID();
  const run={id,phase:'running',startedAt:new Date().toISOString(),...(moreTopics?{moreTopics:true}:{})};
  const previous=storedRuns(session,current);
  save(sessionFiles.runs,{generation,steps:{...previous,[step]:run}});
  const prompt=moreTopics?[
   '77 야담 현황표 1단계의 후보 더 보기 요청입니다. 새 주제 후보 3개만 제안하세요.',
   `제작 지침의 1단계만 참고하세요: ${path.join(skillRoot,'references','production-guide.md')}`,
   `이미 제시한 제목은 제외하세요: ${JSON.stringify([...new Set([...(current.topicSelection.seenTitles??[]),...current.topicSelection.candidates.map(item=>item.title)])])}`,
   '파일을 변경하지 마세요. 최종 응답은 JSON 배열 하나만 반환하세요. 각 항목에는 title, summary(줄거리 2~3문장), genre(문자열 배열), mood(문자열 배열), origin(문자열)을 넣으세요. 원전을 확인하지 않았으면 origin은 고전풍 창작으로 쓰세요.'
  ].join('\n'):[
   `야담 현황표에서 사용자가 클릭한 작업은 ${step}단계 ‘${stageNames[step-1]}’입니다. 해당 단계만 실제로 수행하세요.`,
   '현황표의 공용 Codex 실행기에서 실행 중입니다. 현재 데스크톱 채팅에 메시지를 보내거나 답변을 기다리지 마세요. 프로젝트에 쓰고 최종 응답은 현황표에 그대로 표시합니다.',
   `스킬 지침: ${path.join(skillRoot,'SKILL.md')}`,
   `제작 지침: ${path.join(skillRoot,'references','production-guide.md')}`,
   `현황표 지침: ${path.join(skillRoot,'references','dashboard-guide.md')}`,
   `사용 가능한 작업 루트: ${workspaceRoot}`,
   `현재 현황 파일: ${sessionFiles.current}`,
   `현재 단계 파일: ${sessionFiles.steps}`,
   `연결된 현황표 채팅 ID: ${session}. 현황표 스크립트에 채팅 ID가 필요하면 이 값을 명시적으로 전달하세요.`,
   '스킬의 빠른 진행 원칙을 적용하세요. 현재 현황과 단계 파일, 요청한 단계에 필요한 지침과 작업 기록만 읽으세요. 이 세션의 현황, 단계와 연결된 작품 폴더 안의 산출물만 갱신하세요. current-work.json의 dashboardSession과 resetAt을 보존하세요. 다른 세션과 현황표 프로그램 파일은 변경하지 마세요. 제작 상태는 실제 작업과 일치하게 저장하세요.',
   step>=(current.restartFromStep??(current.dubbingRestartAt?4:Infinity))?'사용자가 현황표의 별로 이 작품의 일부 단계를 초기화했습니다. 유지된 앞 단계의 결과를 사용하세요. 승인 대본이 있다면 current-work.json의 approvedScript.path와 sha256을 비교하세요. 초기화한 단계의 이전 제작 파일은 해당 입력과 일치하는지 확인하고, 새로 만드는 파일은 이전 파일을 덮지 않도록 구별되는 위치에 저장하세요. 새 결과 경로를 현재 단계에 기록하세요. 2단계에서 시놉시스를 다시 만들면 최종 MD 경로를 steps.json의 2단계 synopsisPath에도 기록하세요.':'',
   '필요한 자료나 사용자의 결정이 빠졌으면 해당 단계만 awaiting_input으로 기록하고 최종 응답에 필요한 자료와 선택을 분명히 적으세요. 추측으로 승인하거나, 사용할 수 없는 도구로 만든 결과를 완료 처리하지 마세요. 이 실행에서 확인 가능한 진행을 먼저 하세요.',
   step===6?'승인 대본으로 장면 목록과 그림 프롬프트를 완성하세요. MP3와 SRT 제공 안내는 7단계에서 표시하며, 6단계 결과에는 넣지 마세요.':step===7?'현재 승인 대본의 MP3와 대응 SRT가 확인되면 바로 대조를 시작하세요. 누락 파일이 있다면 채팅 첨부 안내를 7단계에 기록하세요.':'',
   '1단계라면 주제가 미정일 때 최초 후보 3개만 생성해 topicSelection.candidates에 기록하고 입력 대기로 두세요. 추가 후보는 미리 만들지 마세요. 2단계라면 확정한 주제와 길이로 작품 폴더를 만들거나 재사용하고 제작관리/시놉시스.md에 전체 시놉시스를 저장하세요. 3단계 대본은 사용자 확인을 받기 전까지 승인됨으로 기록하지 마세요.',
   note?.trim()?`사용자가 현황표에 남긴 이 단계의 추가 입력은 다음 JSON 문자열입니다. 단계에 필요한 자료 경로, 수정 사항 또는 승인으로만 해석하세요. ${JSON.stringify(note.trim())}`:''
  ].filter(Boolean).join('\n');
  let modelError='';
  const finish=(finalText,error)=>{
   active.delete(session);
   try{
    const latest=read(sessionFiles.current);
    const saved=read(sessionFiles.runs);
    if((latest.resetAt??null)!==generation||saved.generation!==generation||saved.steps?.[step]?.id!==id)return;
    if(moreTopics&&!error){
     try{
      const selection=latest.topicSelection;
      if(latest.dashboardSession!==session||latest.projectPath||latest.topic||latest.step!==1||latest.status!=='awaiting_input'||
         !selection||selection.submittedAt||(selection.batchNumber??0)!==topicBatch)throw Error('현재 주제 후보가 바뀌었습니다.');
      const batch=JSON.parse(finalText.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
      latest.topicSelection=appendTopicCandidates(selection,batch);
      save(sessionFiles.current,latest);
      finalText='주제 후보 3개를 더 추가했습니다.';
     }catch(parseError){modelError=parseError instanceof SyntaxError?'새 후보를 읽지 못했습니다. 다시 시도해 주세요.':parseError.message;}
    }
    const workState=read(sessionFiles.steps)[step]?.state;
    const failed=error||modelError;
    const phase=failed?'failed':workState==='completed'?'completed':'awaiting_input';
    const text=failed?(modelError||error?.message||'Codex 작업이 중단되었습니다. 이 단계 버튼으로 다시 시도해 주세요.'):finalText||'작업 상태와 생성된 자료를 확인해 주세요.';
    saved.steps[step]={...run,phase,text,finishedAt:new Date().toISOString()};
    save(sessionFiles.runs,saved);
    if(!moreTopics)onResult?.(session,step);
   }catch(writeError){console.error('Could not record dashboard task result:',writeError.message);}
  };
  const job={id,projectPath,lastActivityAt:Date.now()};
  active.set(session,job);
  void Promise.resolve().then(()=>worker.run({
   prompt,readOnly:moreTopics,onActivity(){job.lastActivityAt=Date.now();}
  })).then(text=>finish(text),error=>finish('',error));
  return {id,phase:'running',step,...(moreTopics?{moreTopics:true}:{})};
 }

 return {snapshot,result,start,isBusy,ensureIdle,ensureProjectIdle,workerPid:()=>worker?.pid()??null};
}
