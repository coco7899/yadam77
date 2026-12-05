import {destination,requiredFolders,directoryMoves} from './project-layout.mjs';
import {collectSources,pathKey,sameFile,unusedFolder} from './cleanup-sources.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';

const protectedNames = new Set(['.git','.codex','.agents','.aws','node_modules']);
const textTypes = new Set(['.md','.json','.txt','.csv']);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const slash = value => value.replaceAll('\\','/');
const fail = message => { throw new Error(message); };
const within = (base,file) => {const rel=path.relative(base,file);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
const atomic = (file,content) => {
  const temp=file+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
  try {fs.writeFileSync(temp,content,{flag:'wx'});fs.renameSync(temp,file);}
  finally {if(fs.existsSync(temp))fs.unlinkSync(temp);}
};

function inventory(root) {
  const files=[];
  function walk(dir) {
    for(const item of fs.readdirSync(dir,{withFileTypes:true})) {
      if(protectedNames.has(item.name.toLowerCase()))continue;
      const file=path.join(dir,item.name), stat=fs.lstatSync(file);
      if(stat.isSymbolicLink())fail('연결 폴더 또는 링크가 있습니다. 해당 경로를 확인한 후 정리해 주세요.');
      if(stat.isDirectory())walk(file);
      else if(stat.isFile())files.push({file,relative:slash(path.relative(root,file)),size:stat.size,mtime:stat.mtimeMs,ino:stat.ino});
    }
  }
  walk(root);return files.sort((a,b)=>a.relative.localeCompare(b.relative));
}

function rewrite(text,oldFile,newFile,root,moves) {
  const rootForms=[root,slash(root),root.replaceAll('\\','\\\\')];
  const absoluteMoves=moves.flatMap(move=>{
    const old=move.external?move.from:path.join(root,move.from),next=path.join(root,move.to);
    return [[old,next],[slash(old),slash(next)],[old.replaceAll('\\','\\\\'),next.replaceAll('\\','\\\\')]].map(([a,b])=>({a,b,directory:move.directory}));
  });
  const relativeMoves=new Map(moves.filter(move=>!move.external).map(move=>[move.from,move]));
  const replaceAbsolute=value=>{
    for(const {a,b,directory} of absoluteMoves){
      value=value.replaceAll(a,(match,offset,whole)=>{
        const suffix=whole.slice(offset+a.length);
        return directory&&/^[\/\\]/.test(suffix)?b:/^[\/\\\p{L}\p{N}_-]/u.test(suffix)||/^\.[\p{L}\p{N}_]/u.test(suffix)?match:b;
      });
    }
    return value;
  };
  const mapped=file=>{const m=moves.find(m=>path.join(root,m.from)===file||m.directory&&file.startsWith(path.join(root,m.from)+path.sep));return m?path.join(root,m.to)+file.slice(path.join(root,m.from).length):file;};
  function reference(value) {
    if(!value||/^[a-z]+:\/\//i.test(value)||value.startsWith('#'))return replaceAbsolute(value);
    const parts=value.match(/^([^#]*)(#.*)?$/),target=parts[1],anchor=parts[2]||'';
    if(path.isAbsolute(target))return replaceAbsolute(value);
    const normalized=target.replace(/[\\/]/g,path.sep);
    // Data paths are project-relative; Markdown links are relative to their document.
    const candidate=path.resolve(path.dirname(oldFile),normalized);
    if(within(root,candidate)&&fs.existsSync(candidate))return slash(path.relative(path.dirname(newFile),mapped(candidate)))+anchor;
    const projectCandidate=path.resolve(root,normalized);
    const move=moves.find(m=>path.join(root,m.from)===projectCandidate);
    return move?move.to+anchor:replaceAbsolute(value);
  }
  if(path.extname(oldFile).toLowerCase()==='.json') {
    const visit=(value,key='')=>{
      if(typeof value==='string') {
        if(/^(file_?name|original_?(file_?)?name|title|label)$/i.test(key))return value;
        if(path.isAbsolute(value)||rootForms.some(form=>value.includes(form)))return replaceAbsolute(value);
        return relativeMoves.get(slash(value).replace(/^\.\//,''))?.to??value;
      }
      if(Array.isArray(value))return value.map(item=>visit(item,key));
      if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,visit(v,k)]));
      return value;
    };
    const original=JSON.parse(text.replace(/^\uFEFF/,'')), next=visit(original);
    return JSON.stringify(original)===JSON.stringify(next)?text:JSON.stringify(next,null,2)+'\n';
  }
  // Resolve Markdown links before replacing paths, including links to unmoved assets
  // in a moved document. Plain code paths remain relative to the project root.
  const links=[];
  text=text.replace(/(!?\[[^\]\n]*\]\()(<[^>\n]+>|[^)\n]+)(\))/g,(all,start,target,end)=>{
    const angle=target.startsWith('<');const value=angle?target.slice(1,-1):target;
    links.push(start+(angle?'<':'')+reference(value)+(angle?'>':'')+end);
    return '\u0000'+(links.length-1)+'\u0000';
  });
  text=replaceAbsolute(text);
  for(const move of relativeMoves.values()) {
    text=text.replaceAll(move.from,(match,offset,whole)=>{
      const before=whole[offset-1]||'',suffix=whole.slice(offset+match.length);
      if(/[\/\\\p{L}\p{N}_-]/u.test(before)||/^[\/\\\p{L}\p{N}_-]/u.test(suffix)||/^\.[\p{L}\p{N}_]/u.test(suffix))return match;
      return move.to;
    });
  }
  return text.replace(/\u0000(\d+)\u0000/g,(_,index)=>links[Number(index)]);
}

export function recycleWindows(files) {
  if(!files.length)return Promise.resolve();
  if(process.platform!=='win32')return Promise.reject(new Error('휴지통 기능은 Windows에서만 실행할 수 있습니다.'));
  return new Promise((resolve,reject)=>{
    const script="$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Console]::InputEncoding=[Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Add-Type -AssemblyName Microsoft.VisualBasic; $items=([Console]::In.ReadToEnd() | ConvertFrom-Json); foreach($item in $items){[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile([string]$item,[Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,[Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin,[Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException)}";
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,stdio:['pipe','ignore','pipe']});
    let error='';child.stderr.on('data',d=>{error+=d});child.on('error',reject);
    child.on('close',code=>code===0?resolve():reject(new Error('휴지통 이동 실패: '+error.slice(-1200))));
    child.stdin.end(JSON.stringify(files));
  });
}

export function createCleanup({stateBase,allowedRoot='D:\\1CODEX\\야담작업',workspaceRoot=path.dirname(allowedRoot),sourceLocations,reviewImages=()=>({})}) {
  const plans=new Map(),locks=new Set();
  function sessionFiles(session) {
    if(!/^[a-zA-Z0-9_-]{1,96}$/.test(session||''))fail('현재 채팅이 확인되지 않습니다. 77로 현황표를 다시 열어 주세요.');
    const stateDir=path.join(stateBase,'sessions',session);
    return {stateDir,currentFile:path.join(stateDir,'current-work.json'),stepsFile:path.join(stateDir,'steps.json')};
  }
  function projectRoot(projectPath) {
    const requested=path.resolve(projectPath),base=fs.realpathSync(allowedRoot),root=fs.realpathSync(requested);
    if(!within(base,root)||requested.toLowerCase()!==root.toLowerCase()||!fs.statSync(root).isDirectory())fail('작품 폴더 경로를 확인해 주세요.');
    return root;
  }
  async function context(session,checkImages=true) {
    const {stateDir,currentFile,stepsFile}=sessionFiles(session);
    const current=json(currentFile), steps=json(stepsFile);
    if(!current.projectPath)fail('현재 채팅에서 작품을 먼저 선택해 주세요.');
    const root=projectRoot(current.projectPath);
    const imageReview=checkImages?await reviewImages(stateDir,current,steps):{};
    if(checkImages&&(JSON.stringify(json(currentFile))!==JSON.stringify(current)||JSON.stringify(json(stepsFile))!==JSON.stringify(steps))){
      fail('제작 상태가 바뀌었습니다. 잠시 후 다시 확인해 주세요.');
    }
    const files=inventory(root);
    const stamp=hash(JSON.stringify({files:files.map(f=>[f.relative,f.size,f.mtime,f.ino]),current:fs.readFileSync(currentFile,'utf8'),steps:fs.readFileSync(stepsFile,'utf8'),imageReview}));
    return {session,stateDir,currentFile,stepsFile,current,steps,root,files,stamp,imageReview};
  }
  function build(ctx,mode) {
    const {root,files}=ctx,moves=[],copies=[],preserved=[];
    const texts=files.filter(f=>textTypes.has(path.extname(f.file).toLowerCase())).map(f=>({...f,text:fs.readFileSync(f.file,'utf8')}));
    const sources=collectSources({root,files,topic:ctx.current.topic,records:[ctx.current,ctx.steps],workspace:workspaceRoot,locations:sourceLocations,moveOwned:mode==='precapcut',protectDrafts:mode!=='legacy'});
    const occupied=new Map(files.map(file=>[pathKey(file.file),file]));
    const externalStamp=sources.imports.map(f=>[f.file,f.to,f.copy,f.size,f.mtime,f.ino]);
    const stamp=hash(JSON.stringify([ctx.stamp,externalStamp,[...sources.pinned].sort()]));
    function reserve(f,requested,kind){
      let to=requested;
      const parts=path.parse(to);
      for(let i=2;;i++){
        const key=pathKey(path.join(root,to)),earlier=occupied.get(key);
        if(!earlier&&!fs.existsSync(path.join(root,to))){occupied.set(key,f);return to;}
        if(earlier&&sameFile(f,earlier)){if(kind==='copy')return null;if(kind==='external move')return to===requested?reserve(f,path.posix.join(unusedFolder,'중복다운로드',path.basename(to)),'unused move'):null;}
        if(kind==='internal move')fail('같은 이름의 정리 대상이 이미 있습니다: '+to);
        to=path.posix.join(slash(parts.dir),`${parts.name} (${i})${parts.ext}`);
      }
    }
    for(const f of files) {
      if(f.relative.startsWith(unusedFolder+'/'))continue;
      const name=path.basename(f.file),key=pathKey(f.file),pinned=sources.draft.has(key)||sources.protectedDraftPaths.has(key);
      const temp=/\.(?:tmp|part|bak|old)$/i.test(name);
      const counterpart=temp&&occupied.get(pathKey(f.file.replace(/\.(?:tmp|part|bak|old)$/i,'')));
      const emptyVideo=!f.relative.includes('/')&&f.size===0&&/\.(mp4|mov|webm|mkv)$/i.test(name);
      const unused=!sources.pinned.has(key)&&(emptyVideo||temp&&(f.size===0||counterpart&&sameFile(f,counterpart)))&&
        !texts.some(t=>t.file!==f.file&&t.text.includes(name));
      const requested=unused?`${unusedFolder}/${f.relative}`:destination(f.relative);
      if(requested===f.relative){if(!f.relative.includes('/'))preserved.push({path:f.relative,reason:'프로젝트 루트 자료 유지'});continue;}
      if(mode==='outputs'&&(!isOutput(requested)||pinned))continue;
      if(mode==='precapcut'&&pinned){preserved.push({path:f.relative,reason:'CapCut 연결 경로 유지'});continue;}
      const to=reserve(f,requested,pinned?'copy':unused?'unused move':'internal move');
      if(to)(pinned?copies:moves).push({from:f.relative,to,unused,reason:pinned?'CapCut 연결 경로 유지':unused?'비어 있거나 동일한 임시 사본':''});
      if(pinned&&!f.relative.includes('/'))preserved.push({path:f.relative,reason:'CapCut 편집이 읽는 원래 경로 유지'});
    }
    for(const f of sources.imports){
      if(mode==='outputs'&&(!isOutput(f.to)||f.copy))continue;
      if(mode==='precapcut'&&(f.copy||/다른PC|백업/i.test(path.basename(f.file)))){preserved.push({path:f.file,reason:'CapCut 연결, 공용 자료 또는 백업 보관'});continue;}
      const to=reserve(f,f.to,f.copy?'copy':f.unused?'unused move':'external move');
      if(to)(f.copy?copies:moves).push({from:f.file,to,external:true,unused:to.startsWith(unusedFolder+'/'),reason:f.reason});
    }
    const localMoves=moves.filter(move=>!move.external);
    const referenceMoves=[...moves,...directoryMoves.filter(dir=>localMoves.some(move=>move.from.startsWith(dir.from+'/')))];
    const updates=[];
    for(const t of referenceMoves.length?texts:[]) {
      if(t.relative.startsWith(unusedFolder+'/')||localMoves.some(move=>move.from===t.relative&&move.unused))continue;
      const move=localMoves.find(m=>m.from===t.relative),nextFile=move?path.join(root,move.to):t.file;
      const next=rewrite(t.text,t.file,nextFile,root,referenceMoves);
      if(next!==t.text)updates.push({from:t.file,file:nextFile,original:t.text,next});
    }
    const pending=Array.from({length:ctx.current.workflowOrderVersion===4?14:13},(_,i)=>i+1).filter(n=>n!==(mode==='precapcut'?10:0)&&(ctx.steps[n]?.state!=='completed'||ctx.imageReview.required?.includes(n)));
    return {moves,copies,preserved,updates,pending,stamp,referenceMoves};
  }
  function isOutput(value){return /^본편최종결과\/[^/]+\.(?:mp4|mov|webm|mkv)$/i.test(value)||value.startsWith('유튜브업로드/');}
  function checkMode(ctx,mode){
    if(!['legacy','precapcut','outputs'].includes(mode))fail('정리 방식을 다시 선택해 주세요.');
    if(mode==='precapcut'&&(ctx.current.workflowOrderVersion!==4||ctx.steps[9]?.state!=='completed'||ctx.imageReview.required?.includes(9)))fail('9단계 본편 검수를 완료한 뒤 폴더를 정리해 주세요.');
  }
  async function preview(session,mode='legacy') {
    const ctx=await context(session);if(locks.has(ctx.root))fail('이 작품의 폴더를 정리하고 있습니다.');
    checkMode(ctx,mode);
    const plan=build(ctx,mode),token=crypto.randomBytes(24).toString('hex');
    for(const [k,v] of plans)if(v.expires<Date.now())plans.delete(k);
    if(plans.size>=20)plans.delete(plans.keys().next().value);
    plans.set(token,{session,mode,stamp:plan.stamp,expires:Date.now()+10*60*1000});
    return {token,mode,projectPath:ctx.root,topic:ctx.current.topic,moves:plan.moves,copies:plan.copies,preserved:plan.preserved,pending:plan.pending,referenceUpdates:plan.updates.length,canFinish:mode!=='precapcut'&&plan.pending.length===0,note:mode==='precapcut'?'현재 작품으로 확인된 작업 자료를 지정 폴더로 이동하고 연결표 경로를 갱신합니다. 기존 CapCut 연결, 공용 자료, 다른 PC용 백업은 보관합니다.':mode==='outputs'?'완성 영상과 업로드 자료를 정리합니다. 편집용 이미지·음원·자막은 현재 위치에서 계속 사용합니다.':'현재 작품의 자료를 정리합니다.'};
  }
  async function execute(session,token) {
    const saved=plans.get(token);
    if(!saved||saved.session!==session||saved.expires<Date.now())fail('정리 미리보기가 만료되었습니다. 대상을 다시 확인해 주세요.');
    const ctx=await context(session);
    if(locks.has(ctx.root))fail('이 작품의 폴더를 정리하고 있습니다.');
    const mode=saved.mode;checkMode(ctx,mode);
    const plan=build(ctx,mode);
    if(saved.stamp!==plan.stamp)fail('미리보기 이후 파일이나 진행 상태가 변경되었습니다. 정리 대상을 다시 확인해 주세요.');
    plans.delete(token);locks.add(ctx.root);
    const staged=mode==='precapcut';
    const moved=[],copied=[],written=[],createdDirs=[],stateOriginal=fs.readFileSync(ctx.currentFile),stepsOriginal=fs.readFileSync(ctx.stepsFile),
      reportFile=path.join(ctx.root,staged?'제작관리/10단계_폴더정리.md':'프로젝트안내.md');
    const reportOriginal=fs.existsSync(reportFile)?fs.readFileSync(reportFile):null;
    const recordFile=path.join(ctx.root,'00_제작진행.md');
    const recordOriginal=fs.existsSync(recordFile)?fs.readFileSync(recordFile):null;
    const snapshotFile=path.join(ctx.root,'현황표상태.json'),snapshotOriginal=fs.existsSync(snapshotFile)?fs.readFileSync(snapshotFile):null;
    function target(dir){
      if(fs.existsSync(dir))return;
      const created=fs.mkdirSync(dir,{recursive:true});
      for(let part=dir;created&&within(ctx.root,part);part=path.dirname(part)){
        createdDirs.push(part);
        if(part===created)break;
      }
    }
    function moveFile(from,to){
      if(fs.existsSync(to))fail('다른 파일이 같은 위치에 있습니다: '+to);
      try{fs.renameSync(from,to);}catch(error){
        if(error.code!=='EXDEV')throw error;
        fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
        try{fs.unlinkSync(from);}catch(error){fs.unlinkSync(to);throw error;}
      }
    }
    try {
      for(const m of plan.copies){
        const from=m.external?m.from:path.join(ctx.root,m.from),to=path.join(ctx.root,m.to);
        target(path.dirname(to));fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);copied.push(to);
      }
      for(const m of plan.moves) {
        const from=m.external?m.from:path.join(ctx.root,m.from),to=path.join(ctx.root,m.to);
        target(path.dirname(to));moveFile(from,to);moved.push({from,to});
      }
      for(const u of plan.updates){atomic(u.file,u.next);written.push(u);}
      for(const folder of [...requiredFolders,unusedFolder])target(path.join(ctx.root,folder));
      const at=new Date().toISOString(),finished=!staged&&plan.pending.length===0;
      const summary={at,moved:plan.moves.length,copied:plan.copies.length,unused:[...plan.moves,...plan.copies].filter(m=>m.unused).length,external:[...plan.moves,...plan.copies].filter(m=>m.external).length,layoutVersion:4,referenceUpdates:plan.updates.length,finished,pending:plan.pending};
      const rewriteState=file=>JSON.parse(rewrite(fs.readFileSync(file,'utf8'),file,file,ctx.root,plan.referenceMoves).replace(/^\uFEFF/,''));
      const next=rewriteState(ctx.currentFile), nextSteps=rewriteState(ctx.stepsFile);
      if(staged){
        next.preCapcutFolderCleanup=summary;
        nextSteps[10]={state:'completed',completionSource:'folder_cleanup',completedAt:at,resultText:`작품 자료 ${summary.moved}개 이동 · 문서 경로 ${summary.referenceUpdates}개 갱신`,resultFiles:[{label:'10단계 폴더 정리 기록',path:'제작관리/10단계_폴더정리.md'}]};
        if(next.projectStatus!=='closed'&&nextSteps[11]?.state!=='completed')Object.assign(next,{step:11,status:'awaiting_input',nextInput:'11단계 CapCut PC 홈 등록'});
      }else{next.folderCleanup=summary;next.projectStatus=finished?'finished':'in_progress';}
      if(!staged&&ctx.current.projectStatus==='closed'&&!finished){next.status='awaiting_input';next.resumedAt=at;next.nextInput='같은 작품의 추가 작업을 채팅에서 이어가세요.';}
      if(finished){next.status='completed';next.nextInput='최종 폴더 정리 완료 · 프로젝트 마무리';}
      atomic(ctx.stepsFile,JSON.stringify(nextSteps,null,2)+'\n');
      atomic(ctx.currentFile,JSON.stringify(next,null,2)+'\n');
      atomic(snapshotFile,JSON.stringify({steps:nextSteps,currentWork:next,chatId:session},null,2)+'\n');
      const status=staged?'10단계 폴더 정리 완료':finished?'프로젝트 마무리 완료':'폴더 정리 완료 · 미완료 단계 유지';
      const lines=['# 프로젝트 파일 안내','',`작품: ${ctx.current.topic||path.basename(ctx.root)}`,`정리 시각: ${new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}`,`상태: ${status}`,'',`작품 폴더: \`${ctx.root}\``,'','- 더빙원고/본문종합, 분할더빙원고','- 이미지폴더/캐릭터, 에셋, 장면, 스타일참조, 제공원본','- 인트로영상/인트로이미지, 인트로영상, 제작자료','- 오디오자막소스/SRT, MP3, WAV','- 본편최종결과/: 본편 영상·편집소스·검수·CapCut인계','- 유튜브업로드/: 썸네일·제목·설명·태그','- 제작관리/: 원본대본·시놉시스·기획·기타 MD·JSON','- 사용하지않은 파일/: 미사용 자료·중복·빈 파일','',`이동 ${summary.moved}개 · 사본 ${summary.copied}개 · 미사용 보관 ${summary.unused}개 · 참조 갱신 ${summary.referenceUpdates}개`,'','CapCut과 제작 기록이 참조하는 외부 파일, 공용 소스의 원래 경로는 유지했습니다.'];
      if(plan.pending.length)lines.push('',`미완료 단계: ${plan.pending.join(', ')}. 실제 제작·검증 후 현황을 갱신해 주세요.`);
      if(plan.moves.length)lines.push('','## 이동',...plan.moves.map(m=>`- \`${m.from}\` → \`${m.to}\``));
      if(plan.copies.length)lines.push('','## 사본 보관',...plan.copies.map(m=>`- \`${m.from}\` → \`${m.to}\``));
      atomic(reportFile,lines.join('\n')+'\n');
      if(staged){
        const existing=recordOriginal?fs.readFileSync(recordFile,'utf8'):'';
        if(!existing.includes('## 10단계. 폴더 정리'))atomic(recordFile,existing.trimEnd()+'\n\n## 10단계. 폴더 정리\n\n[폴더 정리 기록](제작관리/10단계_폴더정리.md)\n');
      }else if(recordOriginal){const marker='\n<!-- folder-cleanup -->';const existing=fs.readFileSync(recordFile,'utf8').split(marker)[0];atomic(recordFile,existing+marker+'\n\n## 최종 폴더 정리\n\n'+status+`\n\n[프로젝트 파일 안내](프로젝트안내.md) · 이동 ${summary.moved}개 · 사본 ${summary.copied}개 · 미사용 ${summary.unused}개\n`);}
      return {...summary,mode,message:status,reportPath:reportFile};
    } catch(error) {
      for(const u of written.reverse())atomic(u.file,u.original);
      for(const m of moved.reverse())if(fs.existsSync(m.to))moveFile(m.to,m.from);
      for(const file of copied.reverse())if(fs.existsSync(file))fs.unlinkSync(file);
      atomic(ctx.currentFile,stateOriginal);atomic(ctx.stepsFile,stepsOriginal);
      for(const [file,original] of [[reportFile,reportOriginal],[recordFile,recordOriginal],[snapshotFile,snapshotOriginal]]){if(original)atomic(file,original);else if(fs.existsSync(file))fs.unlinkSync(file);}
      for(const dir of createdDirs.sort((a,b)=>b.length-a.length))if(fs.existsSync(dir)&&fs.readdirSync(dir).length===0)fs.rmdirSync(dir);
      throw error;
    } finally {locks.delete(ctx.root);}
  }
  async function closeProject(session,expectedProjectPath) {
    const ctx=await context(session,false);
    if(expectedProjectPath!==ctx.current.projectPath)fail('현재 작품이 변경되었습니다. 현황표를 새로고침해 주세요.');
    if(locks.has(ctx.root))fail('폴더 정리가 끝난 후 프로젝트를 종료해 주세요.');
    const message='100만유튜버 화이팅!! 새채팅에서 프로젝트를 시작해주세요';
    if(ctx.current.projectStatus==='closed')return {closed:true,message,closedAt:ctx.current.closedAt};
    const at=new Date().toISOString();
    const current={...ctx.current,projectStatus:'closed',status:'closed',closedAt:at,closedBy:'user',nextInput:message};
    // Closing is the user's project-level decision, not evidence that each
    // externally produced intro or production stage was verified here.
    const snapshot=path.join(ctx.root,'현황표상태.json'),record=path.join(ctx.root,'00_제작진행.md');
    const targets=[ctx.currentFile,snapshot,record];
    const originals=targets.map(file=>[file,fs.existsSync(file)?fs.readFileSync(file):null]);
    try {
      atomic(ctx.currentFile,JSON.stringify(current,null,2)+'\n');
      atomic(snapshot,JSON.stringify({steps:ctx.steps,currentWork:current,chatId:session},null,2)+'\n');
      const text=fs.existsSync(record)?fs.readFileSync(record,'utf8'):'종료 작품: '+ctx.current.topic+'\n';
      atomic(record,text+'\n\n## 사용자 프로젝트 종료\n\n'+new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' 사용자 종료 버튼으로 마무리했습니다. 외부 CapCut에서 진행한 작업의 개별 단계 검증 상태는 유지합니다.\n\n'+message+'\n');
    } catch(error) {
      for(const [file,original] of originals){if(original)atomic(file,original);else if(fs.existsSync(file))fs.unlinkSync(file);}
      throw error;
    }
    return {closed:true,message,closedAt:at};
  }
  async function completeStage(session,expectedProjectPath,step) {
    const ctx=await context(session);
    const upgraded=ctx.current.workflowOrderVersion===4;
    if(!(upgraded?[11,12,13]:[10,11,12]).includes(step))fail('사용자 완료 버튼은 CapCut·인트로·고정화자 단계에서 사용할 수 있습니다.');
    if(upgraded&&step===11&&ctx.steps[10]?.state!=='completed'&&ctx.steps[11]?.state!=='completed')fail('10단계 폴더 정리를 완료한 뒤 CapCut 인계를 확인해 주세요.');
    if(expectedProjectPath!==ctx.current.projectPath)fail('현재 작품이 변경되었습니다. 현황표를 새로고침해 주세요.');
    if(locks.has(ctx.root))fail('폴더 정리가 끝난 후 완료를 표시해 주세요.');
    if(![3,4].includes(ctx.current.workflowOrderVersion))fail('77로 현황표를 다시 열어 단계 순서를 갱신해 주세요.');
    const affected=ctx.imageReview.required??[];
    const review=affected.includes(step);
    if(review&&affected.some(n=>n===8||n===9))fail('새 이미지의 8·9단계 검수 후 CapCut 인계 완료를 표시해 주세요.');
    if(ctx.steps[step]?.state==='completed'&&!review)return {completed:true,step};
    const at=new Date().toISOString();
    const entry={...ctx.steps[step],state:'completed',completionSource:'user',completedAt:at};
    if(review){
      const previous=ctx.steps[step]??{};
      const {previousCompletions=[],...previousResult}=previous;
      if(previousResult.state==='completed')entry.previousCompletions=[...previousCompletions,previousResult];
      entry.reviewedImageRevision=ctx.imageReview.revision;
    }
    const steps={...ctx.steps,[step]:entry};
    const pending=Array.from({length:upgraded?14:13},(_,i)=>i+1).filter(n=>steps[n]?.state!=='completed'||(n!==step&&affected.includes(n)));
    const current={...ctx.current,projectStatus:pending.length?'in_progress':'finished',status:pending.length?'awaiting_input':'completed',step:pending[0]||(upgraded?14:13),nextInput:pending.length?`${pending[0]}단계 작업을 채팅에서 이어가세요.`:'제작 단계 완료 · 폴더 정리 또는 프로젝트 종료를 선택하세요.'};
    if(ctx.current.projectStatus==='closed')current.resumedAt=at;
    const snapshot=path.join(ctx.root,'현황표상태.json'),record=path.join(ctx.root,'00_제작진행.md');
    const originals=[ctx.currentFile,ctx.stepsFile,snapshot,record].map(file=>[file,fs.existsSync(file)?fs.readFileSync(file):null]);
    try {
      atomic(ctx.stepsFile,JSON.stringify(steps,null,2)+'\n');atomic(ctx.currentFile,JSON.stringify(current,null,2)+'\n');
      atomic(snapshot,JSON.stringify({steps,currentWork:current,chatId:session},null,2)+'\n');
      const text=fs.existsSync(record)?fs.readFileSync(record,'utf8'):'';
      atomic(record,text+`\n\n## ${step}단계 사용자 완료 확인\n\n${new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} 사용자가 현황표에서 직접 완료를 표시했습니다.\n`);
    } catch(error){for(const [file,original] of originals){if(original)atomic(file,original);else if(fs.existsSync(file))fs.unlinkSync(file);}throw error;}
    return {completed:true,step,resumed:ctx.current.projectStatus==='closed'};
  }
  function resetProject(session,expectedProjectPath) {
    const {currentFile,stepsFile}=sessionFiles(session);
    const current=json(currentFile);
    const selectedProjectPath=current.projectPath??null;
    if((current.dashboardSession&&current.dashboardSession!==session)||selectedProjectPath!==expectedProjectPath)fail('현재 작품이 변경되었습니다. 현황표를 새로고침해 주세요.');
    const previousSteps=fs.readFileSync(stepsFile);
    if(selectedProjectPath){
      const root=projectRoot(selectedProjectPath);
      if(locks.has(root))fail('폴더 정리가 끝난 후 새 이야기를 시작해 주세요.');
      atomic(path.join(root,'현황표상태.json'),JSON.stringify({steps:json(stepsFile),currentWork:current,chatId:session},null,2)+'\n');
    }
    const resetAt=new Date().toISOString();
    const next={
      skill:'77-yadam-capcut-production',workflowOrderVersion:4,dashboardSession:session,
      step:0,status:'idle',projectPath:null,topic:null,duration:null,
      nextInput:'1단계 주제·길이 선택',interactionMode:'chat_with_read_only_dashboard',resetAt
    };
    atomic(stepsFile,'{}\n');
    try {
      atomic(currentFile,JSON.stringify(next,null,2)+'\n');
    } catch(error) {
      atomic(stepsFile,previousSteps);
      throw error;
    }
    return {reset:true};
  }

  function restartStage(session,{step,expectedProjectPath,resetAt:expectedResetAt},{carryFields=[]}={}) {
    if(!Number.isInteger(step)||step<1||step>14)fail('초기화할 단계를 확인해 주세요.');
    const {stateDir,currentFile,stepsFile}=sessionFiles(session);
    const current=json(currentFile), steps=json(stepsFile);
    if(current.dashboardSession!==session||(current.projectPath??null)!==expectedProjectPath||(current.resetAt??null)!==expectedResetAt){
      fail('현재 작품이 바뀌었습니다. 현황표를 새로고침해 주세요.');
    }
    if(step===1){
      resetProject(session,expectedProjectPath);
      return {reset:true,step,resetAt:json(currentFile).resetAt};
    }
    if(!current.topic||!current.duration||(step>2&&!current.projectPath))fail('먼저 주제와 길이를 정하고 작품을 시작해 주세요.');
    const root=current.projectPath?projectRoot(current.projectPath):null;
    if(root&&locks.has(root))fail('폴더 정리가 끝난 뒤 다시 시작해 주세요.');
    const at=new Date().toISOString();
    const retained=['skill','workflowOrderVersion','dashboardSession','projectPath','topic','duration',
      'interactionMode','topicSelection','genre','mood','origin',...carryFields];
    const next={
      ...Object.fromEntries(retained.filter(key=>Object.hasOwn(current,key)).map(key=>[key,current[key]])),
      projectStatus:'in_progress',status:'awaiting_input',step,resetAt:at,
      restartFromStep:Math.min(step,current.restartFromStep??(current.dubbingRestartAt?4:step)),
      nextInput:`준비되면 ${step}단계의 시작을 누르세요.`
    };
    const nextSteps=Object.fromEntries(Object.entries(steps).filter(([number])=>Number(number)<step));
    const runsFile=path.join(stateDir,'dashboard-runs.json');
    const saved=fs.existsSync(runsFile)?json(runsFile):{};
    const runs=Object.fromEntries(Object.entries(saved.generation===(current.resetAt??null)?saved.steps??{}:{}).filter(([number])=>Number(number)<step));
    const changes=[
      [stepsFile,nextSteps],
      [runsFile,{generation:at,steps:runs}],
      [currentFile,next]
    ];
    if(step<=8)changes.push([path.join(stateDir,'scene-image-review.json'),{}]);
    if(root)changes.push([path.join(root,'현황표상태.json'),{steps:nextSteps,currentWork:next,chatId:session}]);
    const originals=changes.map(([file])=>fs.existsSync(file)?fs.readFileSync(file):null);
    const written=[];
    try {
      for(const [index,[file,value]] of changes.entries()){
        atomic(file,JSON.stringify(value,null,2)+'\n');
        written.push(index);
      }
    } catch(error){
      for(const index of written.reverse()){
        const [file]=changes[index];
        if(originals[index]===null)fs.unlinkSync(file);
        else atomic(file,originals[index]);
      }
      throw error;
    }
    return {reset:true,step,resetAt:at};
  }
  return {preview,execute,closeProject,completeStage,resetProject,restartStage};
}
