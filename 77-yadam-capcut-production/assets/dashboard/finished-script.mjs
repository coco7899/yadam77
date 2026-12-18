import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

export const maxScriptBytes=1024*1024;
const sourcePath='더빙원고/본문종합/완성대본_원본.txt';
const fullPath='더빙원고/본문종합/본편_종합_더빙원고.txt';
const bodyPath='더빙원고/본문종합/본편_전용_더빙원고.txt';
const maxPartCharacters=10000;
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

function sectionOffsets(text,marks){
 if(!marks)return null;
 function uniqueStart(marker){
  if(typeof marker!=='string'||!marker.trim()||marker.length>1000||/[\r\n]/.test(marker))return -1;
  const wanted=marker.trim();
  const lineStarts=[...text.matchAll(/[^\r\n]+/g)].filter(line=>line[0].trimStart().startsWith(wanted));
  if(lineStarts.length===1)return lineStarts[0].index;
  const index=text.indexOf(wanted);
  return index>=0&&text.indexOf(wanted,index+1)===-1?index:-1;
 }
 const body=uniqueStart(marks.body),closing=uniqueStart(marks.closing);
 if(body<=0||closing<=body||![text.slice(0,body),text.slice(body,closing),text.slice(closing)].every(piece=>piece.trim()))return null;
 return [0,body,closing,text.length];
}

function recognizeStarts(text){
 const lines=[...text.matchAll(/[^\r\n]+/g)].filter(line=>line[0].trim());
 const asHeading=line=>line.trim().replace(/^#{1,6}\s*/,'').replaceAll('**','')
  .replace(/^[\[【]\s*|\s*[\]】]$/g,'').trim();
 const bodyHeading=/^(?:(?:본편|본문)(?:\s*[:：].*)?|제?\s*1\s*장(?:\s|[.·:：]|$).*)$/i;
 const closingHeading=/^(?:작가의\s*한마디|마무리(?:\s*[나내]레이션)?|에필로그|아웃트로)(?:\s*[:：].*)?$/i;
 const bodyOpening=/^(?:아주\s+오랜\s+옛날|아득한\s+옛날|오래전\s+옛날|때는\s+조선)/;
 const closingOpening=/^(?:(?:저는\s+)?이\s+이야기를\s+마치(?:고도|며)|(?:오늘\s+)?이야기를\s+마치고\s+나니|오늘\s+이야기를\s+마치며)/;
 const bodyLines=lines.slice(1);
 const closingLines=lines.slice(1,-1);
 const body=bodyLines.find(line=>bodyHeading.test(asHeading(line[0])))??
  bodyLines.find(line=>line.index<text.length/3&&bodyOpening.test(line[0].trimStart()));
 const closing=closingLines.find(line=>closingHeading.test(asHeading(line[0])))??
  lines.find(line=>line.index>text.length/2&&closingOpening.test(line[0].trimStart()));
 return body&&closing?{body:body[0].trim(),closing:closing[0].trim()}:null;
}

function writeDubbing(project,raw,text,offsets){
 const filenames=['인트로','본편','마무리나레이션'];
 const names=['인트로','본편','마무리 나레이션'];
 const keys=['intro','body','closing'];
 const files=[],buffers=[],sections=[];
 let sourceStart=0;
 for(let index=0;index<keys.length;index++){
  const chars=Array.from(text.slice(offsets[index],offsets[index+1]));
  const section={id:keys[index],title:names[index],start:sourceStart,end:sourceStart+chars.length,characters:chars.length,files:[]};
  for(let start=0;start<chars.length;){
   const cap=Math.min(chars.length,start+maxPartCharacters);
   let end=cap;
   if(cap<chars.length){
    for(let i=cap-1;i>=start+maxPartCharacters/2;i--){
     if(chars[i]==='\n'||/[.!?。！？]/.test(chars[i])){end=i+1;break;}
    }
    if(chars[end-1]==='\r'&&chars[end]==='\n')end--;
   }
   const continuation=index===1||chars.length>maxPartCharacters?'_'+(section.files.length+1)+'부':'';
   const file=String(files.length+1).padStart(2,'0')+'_'+filenames[index]+continuation+'.txt';
   const title=section.title+continuation.replace('_',' ');
   files.push({file,title,sectionId:section.id,characters:end-start,start:sourceStart+start,end:sourceStart+end});
   buffers.push(Buffer.from(chars.slice(start,end).join(''),'utf8'));
   section.files.push(file);
   start=end;
  }
  sections.push(section);
  sourceStart=section.end;
 }
 const body=Buffer.from(text.slice(offsets[1],offsets[2]),'utf8');
 if(!Buffer.concat(buffers).equals(raw)||!Buffer.concat(buffers.filter((_,i)=>files[i].sectionId==='body')).equals(body))
  throw Error('분할한 원고가 원본과 일치하지 않습니다.');
 put(path.join(project,fullPath),raw);
 put(path.join(project,bodyPath),body);
 put(path.join(project,partDir,'00_발화기준원문.txt'),raw);
 files.forEach((item,index)=>put(path.join(project,partDir,item.file),buffers[index]));
 save(path.join(project,verificationPath),{source:sourcePath,fullFile:bodyPath,combinedFile:fullPath,sha256:digest(raw),
  renderScope,characters:sourceStart,join:'',sections,files});
 const summary=sections.map(item=>item.title+' '+item.characters.toLocaleString('ko-KR')+'자').join(' · ');
 return {summary,resultFiles:[document('본문 전체 TXT',bodyPath),...files.map(item=>document(item.title,partDir+'/'+item.file)),
  document('전체합본 더빙 TXT',fullPath),document('분할 검증',verificationPath)]};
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
      const text=utf8.decode(raw);
      let offsets=sectionOffsets(text,identity.dubbingStarts??recognizeStarts(text));
      if(!offsets&&!identity.dubbingStarts){
       try{
        const suggested=await runner.resolveDubbingStarts(session,{projectPath:project,sourcePath});
        if(digest(readSource(project,identity.sha256))!==identity.sha256)throw Error('승인 원문이 변경되었습니다.');
        offsets=sectionOffsets(text,suggested);
       }catch{ /* 문구가 불분명하거나 자동 확인을 사용할 수 없으면 입력 대기로 둔다. */ }
      }
      if(!offsets)throw Error('구간 경계를 확인해 주세요. 00완성대본입력의 구간 지정에 본편·마무리 첫 문구를 입력하고 이어가기를 누르세요.');
      const latest=json(currentFile);
      if(latest.resetAt!==initial.resetAt||latest.projectPath!==project)throw Error('현재 작품이 변경되었습니다.');
      const {summary,resultFiles}=writeDubbing(project,readSource(project,identity.sha256),text,offsets);
      steps[4]=finishEntry('구간별 더빙 TXT를 저장하고 전체 원문과 일치하는지 확인했습니다. '+summary,resultFiles,{dubbingVerification:verificationPath});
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
  const dubbingStarts=input.dubbingStarts;
  if(input.resume===true){
   if(!current.externalScript||current.externalScript.phase==='completed')throw Error('이어서 실행할 완성 대본이 없습니다.');
   runner.ensureProjectIdle(current.projectPath);
   const raw=readSource(current.projectPath,current.externalScript.sha256);
   if(dubbingStarts!==undefined){
    if(current.externalScript.step!==4||!sectionOffsets(utf8.decode(raw),dubbingStarts))
     throw Error('본편과 마무리의 첫 문구를 원문에서 차례대로 복사해 주세요. 각 문구는 한 곳에만 나와야 합니다.');
    current.externalScript={...current.externalScript,dubbingStarts};
   }
   queue(session,currentFile,stepsFile,current);
   return {projectPath:current.projectPath};
  }
  const {title,raw,text}=intake(input);
  if(dubbingStarts!==undefined&&!sectionOffsets(text,dubbingStarts))
   throw Error('본편과 마무리의 첫 문구를 원문에서 차례대로 복사해 주세요. 각 문구는 한 곳에만 나와야 합니다.');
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
   externalScript:{sourcePath,sha256,renderScope,phase:'running',step:3,message:'완성 대본을 저장했습니다.',...(dubbingStarts?{dubbingStarts}:{})}
  };
  updateBoth(currentFile,next,stepsFile,{1:{state:'skipped'},2:{state:'skipped'}});
  queue(session,currentFile,stepsFile,next);
  return {projectPath:project};
 }
 return {start,busy};
}
