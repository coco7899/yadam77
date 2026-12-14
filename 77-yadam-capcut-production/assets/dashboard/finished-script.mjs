import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

export const maxScriptBytes=1024*1024;
const sourcePath='더빙원고/본문종합/완성대본_원본.txt';
const fullPath='더빙원고/본문종합/본편_종합_더빙원고.txt';
const partDir='더빙원고/분할더빙원고';
const verificationPath=partDir+'/분할검증.json';
const renderScope='intro_body_author_closing';
const stages=['','주제 선택','시놉시스','대본 확정','더빙용 원고 확정','스타일·캐릭터·참조 에셋','이미지프롬프트생성'];
const digest=raw=>createHash('sha256').update(raw).digest('hex');
const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const now=()=>new Date().toISOString();
const json=(name)=>JSON.parse(fs.readFileSync(name,'utf8').replace(/^\uFEFF/,''));
const document=(label,path)=>({label,path});

function put(file,raw){
 const temp=file+'.'+randomUUID()+'.tmp';
 fs.mkdirSync(path.dirname(file),{recursive:true});
 try{fs.writeFileSync(temp,raw,{flag:'wx'});fs.renameSync(temp,file);}
 finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}

function save(file,value){
 put(file,JSON.stringify(value,null,2)+'\n');
}

function updateBoth(currentFile,current,stepsFile,steps){
 const previous=fs.readFileSync(stepsFile);
 save(stepsFile,steps);
 try{save(currentFile,current);}
 catch(error){put(stepsFile,previous);throw error;}
}

function readSource(project,sha256){
 const file=path.join(project,sourcePath);
 const raw=fs.readFileSync(file);
 if(digest(raw)!==sha256)throw Error('보관한 완성 대본의 내용이 바뀌었습니다. 원본을 확인해 주세요.');
 return raw;
}

function intake(input){
 const title=typeof input.title==='string'?input.title.normalize('NFC').trim():'';
 if(!title||title.length>90||/[<>:"/\\|?*\x00-\x1f]/.test(title)||/\.$/.test(title)||/^\d{2,} /.test(title)||
    ['공통','공통작업','야담발매곡','큰복야담'].includes(title))throw Error('작품 제목을 한 줄로 입력해 주세요.');
 let raw;
 if(typeof input.file==='string'){
  if(!/^[A-Za-z0-9+/]*={0,2}$/.test(input.file))throw Error('TXT 파일을 읽지 못했습니다.');
  raw=Buffer.from(input.file,'base64');
 }else if(typeof input.text==='string'){
  raw=Buffer.from(input.text,'utf8');
  if(raw.toString('utf8')!==input.text)throw Error('대본에 저장할 수 없는 문자가 있습니다.');
 }
 if(!raw?.length||raw.length>maxScriptBytes)throw Error('1MB 이하의 완성 대본을 입력해 주세요.');
 let text;
 try{text=utf8.decode(raw);}
 catch{throw Error('TXT 파일을 UTF-8로 저장해 다시 넣어 주세요.');}
 if(!text.trim()||text.includes('\0'))throw Error('읽을 수 있는 대본 본문을 입력해 주세요.');
 return {title,raw,text};
}

function chooseProject(allowedRoot,title){
 fs.mkdirSync(allowedRoot,{recursive:true});
 const root=fs.realpathSync(allowedRoot);
 if(path.relative(allowedRoot,root))throw Error('작품 저장 폴더의 실제 경로를 확인해 주세요.');
 const folders=fs.readdirSync(root,{withFileTypes:true});
 if(folders.some(entry=>entry.name.replace(/^\d{2,} /,'').normalize('NFC').toLowerCase()===title.toLowerCase()))
  throw Error('이 제목의 작품 폴더가 이미 있습니다. 기존 작업은 그대로 유지하고 있으니 다른 제목을 입력해 주세요.');
 const last=Math.max(0,...folders.flatMap(entry=>entry.isDirectory()&&/^\d{2,} /.test(entry.name)?[Number(entry.name.split(' ')[0])]:[]));
 const project=path.join(root,String(last+1).padStart(2,'0')+' '+title);
 fs.mkdirSync(project);
 return project;
}

function writeDubbing(project,raw){
 const chars=Array.from(utf8.decode(raw));
 const files=[],buffers=[];
 for(let start=0;start<chars.length;){
  const cap=Math.min(chars.length,start+10000);
  let end=cap;
  if(cap<chars.length){
   for(let i=cap-1;i>=start+5000;i--){
    if(chars[i]==='\n'||/[.!?。！？]/.test(chars[i])){end=i+1;break;}
   }
   if(chars[end-1]==='\r'&&chars[end]==='\n')end--;
  }
  const file=String(files.length+1).padStart(2,'0')+'_본편더빙원고.txt';
  const content=Buffer.from(chars.slice(start,end).join(''),'utf8');
  files.push({file,section:'전체합본',characters:end-start,start,end});
  buffers.push(content);
  start=end;
 }
 if(!Buffer.concat(buffers).equals(raw))throw Error('분할한 원고가 원본과 일치하지 않습니다.');
 put(path.join(project,fullPath),raw);
 put(path.join(project,partDir,'00_발화기준원문.txt'),raw);
 files.forEach((item,index)=>put(path.join(project,partDir,item.file),buffers[index]));
 save(path.join(project,verificationPath),{source:sourcePath,fullFile:fullPath,sha256:digest(raw),characters:chars.length,join:'',files});
 return [document('전체합본 더빙 TXT',fullPath),...files.map((item,index)=>document('더빙 원고 '+(index+1),partDir+'/'+item.file)),document('분할 검증',verificationPath)];
}

function finishEntry(text,resultFiles,extra={}){
 const at=now();
 return {...extra,state:'completed',completionSource:'finished_script',completedAt:at,updatedAt:at,resultText:text,resultFiles};
}

function usableFile(project,file){
 if(typeof file!=='string')return false;
 try{
  const resolved=fs.realpathSync(path.resolve(project,file));
  const relative=path.relative(project,resolved);
  return relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&fs.statSync(resolved).isFile()&&fs.statSync(resolved).size>0;
 }catch{return false;}
}

export function createFinishedScriptFlow({stateBase,allowedRoot,runner}){
 const jobs=new Map();
 const busy=session=>jobs.has(session);
 function files(session){
  if(typeof session!=='string'||!/^[a-zA-Z0-9_-]{1,96}$/.test(session))throw Error('현재 채팅의 현황표를 열어 주세요.');
  const dir=path.join(stateBase,'sessions',session);
  return [path.join(dir,'current-work.json'),path.join(dir,'steps.json')];
 }
 function queue(session,currentFile,stepsFile,initial){
  const project=initial.projectPath,identity=initial.externalScript;
  const token={project};
  jobs.set(session,token);
  const status=(current,steps,step,phase,message)=>{
   const at=now();
   const next={...current,step,status:phase==='running'?'running':'awaiting_input',nextInput:message,updatedAt:at,
    approvedScriptPath:sourcePath,approvedScript:{path:sourcePath,sha256:identity.sha256},
    externalScript:{...identity,renderScope,phase,step,message,updatedAt:at}};
   updateBoth(currentFile,next,stepsFile,steps);
   if(phase!=='running')save(path.join(project,'현황표상태.json'),{steps,current:next,currentWork:next,chatId:session});
   return next;
  };
  void (async()=>{
   let step=3;
   try{
    for(step=3;step<=6;step++){
     let current=json(currentFile),steps=json(stepsFile);
     if(current.resetAt!==initial.resetAt||current.projectPath!==project)throw Error('현재 작품이 변경되었습니다.');
     const raw=readSource(project,identity.sha256);
     for(const n of [1,2])if(steps[n]?.state!=='completed')steps[n]={state:'skipped'};
     if(steps[step]?.state==='completed')continue;
     const message=step+'단계 '+stages[step]+' 진행 중';
     steps[step]={...steps[step],state:'running',updatedAt:now()};
     current=status(current,steps,step,'running',message);
     if(step===3){
      steps[3]=finishEntry('받은 완성 대본을 원문 그대로 확정했습니다.',[document('승인 대본',sourcePath)],{approvedScript:sourcePath});
      save(stepsFile,steps);
     }else if(step===4){
      steps[4]=finishEntry('원문과 일치하는 더빙 전체 TXT와 분할본을 준비했습니다.',writeDubbing(project,raw),{dubbingVerification:verificationPath});
      current.dubbingScriptPath=fullPath;
      current.dubbingVerificationPath=verificationPath;
      updateBoth(currentFile,current,stepsFile,steps);
     }else{
      const result=await runner.runFinishedScript(session,{
       step,expectedProjectPath:project,resetAt:initial.resetAt,sourcePath,sha256:identity.sha256
      });
      readSource(project,identity.sha256);
      current=json(currentFile);
      steps=json(stepsFile);
      if(result?.phase==='failed')throw Error(result.text);
      const entry=steps[step];
      const outputs=entry?.resultFiles??[];
      const artifacts=outputs.map(item=>item?.path??item?.file).filter(file=>usableFile(project,file));
      const verified=step===5?artifacts.some(file=>/\.(png|jpe?g|webp)$/i.test(file)):
        step===6?artifacts.some(file=>file.endsWith('.json'))&&artifacts.some(file=>/\.(txt|md)$/i.test(file)):false;
      if(entry?.state!=='completed'||!verified)
        throw Error(entry?.state==='completed'?step+'단계의 필수 결과 파일을 확인하지 못했습니다.':result?.text||step+'단계 결과를 확인해 주세요.');
     }
    }
    const nextInput='3~6단계 완료 · 인트로부터 작가의 한마디까지 포함한 전체 MP3와 SRT 또는 구간별 자료를 준비해 주세요.';
    const ready=json(stepsFile);
    if(!ready[7])ready[7]={state:'awaiting_input',nextInput,updatedAt:now()};
    status(json(currentFile),ready,7,'completed',nextInput);
   }catch(error){
    const current=json(currentFile),steps=json(stepsFile);
    if(current.resetAt!==initial.resetAt||current.projectPath!==project)return;
    const message=String(error.message??error).slice(0,500);
    steps[step]={...steps[step],state:'awaiting_input',updatedAt:now(),resultText:message};
    status(current,steps,step,'paused',step+'단계 · '+message);
   }finally{
    if(jobs.get(session)===token)jobs.delete(session);
   }
  })().catch(error=>console.error('Finished script workflow:',error.message));
 }

 function start(session,input){
  const [currentFile,stepsFile]=files(session);
  const current=json(currentFile);
  if(current.dashboardSession!==session||(current.projectPath??null)!==input.expectedProjectPath||(current.resetAt??null)!==input.resetAt)
   throw Error('현재 작품이 바뀌었습니다. 현황표를 새로고침해 주세요.');
  if(busy(session)||runner.isBusy(session))throw Error('진행 중인 작업이 끝난 뒤 실행해 주세요.');
  if(!runner.snapshot(session,current).available)throw Error('이 PC의 Codex 실행기에 연결할 수 없습니다.');
  if(input.resume===true){
   if(!current.externalScript||current.externalScript.phase==='completed')throw Error('이어서 실행할 완성 대본이 없습니다.');
   runner.ensureProjectIdle(current.projectPath);
   readSource(current.projectPath,current.externalScript.sha256);
   queue(session,currentFile,stepsFile,current);
   return {projectPath:current.projectPath};
  }
  const {title,raw,text}=intake(input);
  if(current.projectPath)runner.ensureProjectIdle(current.projectPath);
  const project=chooseProject(allowedRoot,title);
  const at=now(),sha256=digest(raw);
  put(path.join(project,sourcePath),raw);
  if(current.projectPath){
   save(path.join(current.projectPath,'현황표상태.json'),{steps:json(stepsFile),currentWork:current,chatId:session});
  }
  const next={
   skill:'77-yadam-capcut-production',workflowOrderVersion:4,dashboardSession:session,projectPath:project,topic:title,
   step:3,duration:'약 '+Math.max(1,Math.round(Array.from(text).length/300))+'분',status:'running',projectStatus:'in_progress',
   nextInput:'3단계 원문 확정 진행 중',resetAt:at,updatedAt:at,
   approvedScriptPath:sourcePath,approvedScript:{path:sourcePath,sha256},
   externalScript:{sourcePath,sha256,renderScope,phase:'running',step:3,message:'완성 대본을 저장했습니다.'}
  };
  updateBoth(currentFile,next,stepsFile,{1:{state:'skipped'},2:{state:'skipped'}});
  queue(session,currentFile,stepsFile,next);
  return {projectPath:project};
 }
 return {start,busy};
}
