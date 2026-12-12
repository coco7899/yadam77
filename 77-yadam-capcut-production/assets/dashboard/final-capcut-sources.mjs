import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathKey,sourceLocations} from './cleanup-sources.mjs';

import {below,legacyFolder,mediaExtension,prepareSource,safeDirectory,sourceFolder} from './capcut-source-folder.mjs';

const manifestName='15단계_CapCut_소스목록.txt';
const absoluteLocal=value=>typeof value==='string'&&path.isAbsolute(value)&&!/^[/\\]{2}/.test(value);
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const slash=file=>file.split(path.sep).join('/');
const key=value=>createHash('sha256').update(value).digest('hex');

function regular(file){
  try {
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||pathKey(fs.realpathSync(file))!==pathKey(file))return null;
    return [stat.size,stat.mtimeMs,stat.ino];
  } catch(error){
    if(['ENOENT','ENOTDIR','EACCES','EPERM','UNKNOWN'].includes(error.code))return null;
    throw error;
  }
}
function readableSource(file,workspaceRoot){
  const stat=regular(file);
  if(stat)return {source:file,stat};
  // CapCut can keep old AppData cache paths after its User Data directory was moved.
  const localData=/^([A-Za-z]:[/\\]Users[/\\][^/\\]+[/\\]AppData[/\\]Local[/\\]CapCut[/\\]User Data)[/\\]/i.exec(file);
  if(!localData)return {source:file,stat:null};
  const cacheRoot=process.env.CAPCUT_USER_DATA_ROOT??path.join(path.dirname(workspaceRoot),'CapCut','User Data');
  const alternate=path.join(cacheRoot,path.relative(localData[1],file));
  const relocated=regular(alternate);
  return relocated?{source:alternate,stat:relocated}:{source:file,stat:null};
}
function existsAsDirectory(file){
  try{return fs.lstatSync(file).isDirectory()&&pathKey(fs.realpathSync(file))===pathKey(file);}
  catch(error){if(['ENOENT','ENOTDIR','EACCES','EPERM','UNKNOWN'].includes(error.code))return false;throw error;}
}
function atomic(file,content){
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,content,{flag:'wx'});fs.renameSync(tmp,file);}
  finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}

function findDraft(project,current,workspaceRoot){
  const handoff=path.resolve(project,current.capCutHandoffPath??'본편최종결과/CapCut인계/CapCut_PC/11단계_CapCut_PC_인계.json');
  const receipt=below(project,handoff)&&regular(handoff)?read(handoff):{};
  const loc=sourceLocations(workspaceRoot);
  const roots=[process.env.CAPCUT_DRAFT_ROOT,loc.draftRoot,...loc.extraDraftRoots].filter(Boolean);
  const exactNames=[...new Set([path.basename(project),current.topic].filter(name=>name&&path.basename(name)===name))];
  const directories=[receipt.registeredDraft,...roots.flatMap(root=>exactNames.map(name=>path.join(root,name)))];
  for(const dir of new Set(directories)){
    if(!absoluteLocal(dir)||below(project,dir)||!existsAsDirectory(dir))continue;
    const metaFile=path.join(dir,'draft_meta_info.json');
    if(!regular(metaFile))continue;
    const meta=read(metaFile);
    if(receipt.draftId ? meta.draft_id!==receipt.draftId : !exactNames.includes(meta.draft_name))continue;
    const projectFile=path.join(dir,'Timelines','project.json');
    const file=path.join(dir,'draft_content.json');
    if(regular(projectFile)||regular(file))return {name:meta.draft_name??path.basename(dir),dir,file,projectFile,metaFile};
  }
  throw Error('이 작품과 연결된 CapCut PC 프로젝트를 찾지 못했습니다. 11단계 등록과 CapCut 저장 상태를 확인해 주세요.');
}

function usedMedia(draft){
  const files=new Map(), loaded=new Map(), issues=new Set(), visited=new Set();
  function load(file){
    const stamp=regular(file);
    if(!stamp)return null;
    const raw=fs.readFileSync(file);
    if(JSON.stringify(stamp)!==JSON.stringify(regular(file)))throw Error('CapCut이 초안을 저장 중입니다. 잠시 후 다시 확인해 주세요.');
    loaded.set(file,key(raw));
    return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
  }
  function collect(doc){
    if(!Array.isArray(doc.tracks))throw Error('CapCut 타임라인을 읽을 수 없습니다.');
    const used=new Set(doc.tracks.flatMap(track=>(track.segments??[]).flatMap(segment=>[segment.material_id,...(segment.extra_material_refs??[])])));
    for(const m of [...(doc.materials?.videos??[]),...(doc.materials?.audios??[])]){
      if(!used.has(m.id))continue;
      // Compound clips and CapCut built-in materials can have an empty path.
      if(absoluteLocal(m.path)&&mediaExtension.test(m.path))files.set(pathKey(m.path),path.normalize(m.path));
    }
    for(const compound of doc.materials?.drafts??[]){
      if(!used.has(compound.id))continue;
      if(compound.draft?.tracks){collect(compound.draft);continue;}
      const match=String(compound.draft_file_path??'').match(/(?:^|[/\\])subdraft[/\\]([a-zA-Z0-9_-]+)[/\\]draft_content\.json$/);
      if(!match){issues.add('복합 클립 '+compound.id);continue;}
      const file=path.join(draft.dir,'subdraft',match[1],'draft_content.json');
      if(visited.has(file))continue;
      visited.add(file);
      const sub=load(file);
      if(sub)collect(sub);else issues.add(file);
    }
  }
  const index=load(draft.projectFile);
  const ids=Array.isArray(index?.timelines)?index.timelines.filter(track=>!track.is_marked_delete).map(track=>track.id):[index?.main_timeline_id].filter(Boolean);
  const timelines=ids.length?ids.map(id=>{
    if(typeof id!=='string'||! /^[A-Za-z0-9_-]{1,100}$/.test(id))throw Error('CapCut 타임라인 ID를 읽을 수 없습니다.');
    return path.join(draft.dir,'Timelines',id,'draft_content.json');
  }):[draft.file];
  for(const file of new Set(timelines)){
    const doc=load(file);
    if(doc)collect(doc);else issues.add(file);
  }
  const meta=load(draft.metaFile);
  return {files:[...files.values()].sort((a,b)=>a.localeCompare(b)),loaded,issues:[...issues],meta};
}

export function createFinalSources({allowedRoot,workspaceRoot}){
  function organize(stateDir,session,expectedProjectPath){
    const currentFile=path.join(stateDir,'current-work.json'),stepsFile=path.join(stateDir,'steps.json');
    const current=read(currentFile),steps=read(stepsFile);
    if(current.dashboardSession!==session||!current.projectPath||current.projectPath!==expectedProjectPath)throw Error('현재 작품의 현황표에서 다시 열어 주세요.');
    const project=fs.realpathSync(current.projectPath);
    if(!existsAsDirectory(project)||!below(fs.realpathSync(allowedRoot),project))throw Error('작품 폴더 경로를 확인해 주세요.');
    const draft=findDraft(project,current,workspaceRoot);
    const scan=usedMedia(draft);
    if(!scan.files.length&&!scan.issues.length)throw Error('최종 CapCut 타임라인에서 로컬 미디어를 찾지 못했습니다.');
    const base=path.join(project,sourceFolder),legacy=path.join(project,legacyFolder);
    const saved=[],missing=[...scan.issues],relink=[];
    let copied=0,reused=0,linked=0;
    for(const file of scan.files){
      let {source,stat}=readableSource(file,workspaceRoot);
      if(!stat){
        // Older projects may still use an earlier folder name through the compatibility junction.
        let actual;
        try{actual=fs.realpathSync(file);}catch(error){if(!['ENOENT','ENOTDIR','EACCES','EPERM','UNKNOWN'].includes(error.code))throw error;}
        if(actual&&below(project,actual)){source=actual;stat=regular(actual);}
      }
      if(!stat?.[0]){missing.push(file);continue;}
      if(below(base,source)||below(legacy,source)){
        linked++;
        saved.push({from:file,to:source});
        continue;
      }
      const prepared=prepareSource(project,source);
      if(prepared.status==='copied')copied++;else reused++;
      saved.push({from:file,to:prepared.file});
      relink.push({from:file,to:slash(path.relative(project,prepared.file))});
    }
    for(const group of scan.meta?.draft_materials??[]){
      for(const item of group.value??[]){
        const file=item.file_Path;
        if(!absoluteLocal(file)||!mediaExtension.test(file)||saved.some(row=>pathKey(row.from)===pathKey(file)))continue;
        const {stat}=readableSource(file,workspaceRoot);
        if(!stat?.[0]&&!fs.existsSync(file))missing.push(file);
      }
    }
    if([...scan.loaded].some(([file,hash])=>!regular(file)||key(fs.readFileSync(file))!==hash))
      throw Error('CapCut이 저장 중입니다. 저장한 뒤 정리 버튼을 다시 눌러 주세요.');
    const uniqueMissing=[...new Set(missing)];
    safeDirectory(base);
    const manifest=path.join(base,manifestName);
    const reportPath=slash(path.relative(project,manifest));
    const lines=['15단계 최종 CapCut 소스 정리','','작품 '+current.topic,'CapCut 초안 '+draft.name,
      '실사용 소스 '+scan.files.length+'개 · 연결 확인 '+linked+'개 · 새로 복사 '+copied+'개 · 보관본 재사용 '+reused+'개','',
      ...saved.map(({from,to})=>slash(path.relative(project,to))+' ← '+from)];
    if(relink.length)lines.push('','CapCut에서 다시 연결할 파일',...relink.map(({from,to})=>from+' → '+to));
    if(uniqueMissing.length)lines.push('','찾을 수 없는 파일 또는 복합 클립',...uniqueMissing);
    atomic(manifest,lines.join('\n')+'\n');
    const needsInput=uniqueMissing.length>0||relink.length>0;
    const message='실사용 소스 '+scan.files.length+'개 · 연결 확인 '+linked+'개 · 새로 복사 '+copied+'개 · 보관본 재사용 '+reused+'개'+
      (needsInput?' · 확인 필요 '+(uniqueMissing.length+relink.length)+'개':'');
    const at=new Date().toISOString();
    steps[15]={state:needsInput?'awaiting_input':'completed',updatedAt:at,...(!needsInput?{completedAt:at,completionSource:'final_capcut_sources'}:{}),
      resultText:message,reportPath,resultFiles:[{label:'15단계 CapCut 소스 목록',path:reportPath}]};
    const next={...current,finalCapCutSourceReportPath:reportPath,updatedAt:at};
    if(current.step>=14){
      const pending=Array.from({length:14},(_,i)=>i+1).filter(n=>steps[n]?.state!=='completed');
      next.step=15;
      next.status=needsInput||pending.length?'awaiting_input':'completed';
      next.nextInput=needsInput?'CapCut 누락 소스 연결 확인':pending.length?'남은 제작 단계 '+pending.join(', ')+' 확인':'15단계 최종 CapCut 소스 정리 완료';
      if(!pending.length&&!needsInput)next.projectStatus='finished';
      else if(needsInput&&next.projectStatus==='finished')delete next.projectStatus;
    }
    const snapshot=path.join(project,'현황표상태.json');
    const writes=[[stepsFile,steps],[currentFile,next],[snapshot,{steps,current:next,currentWork:next,chatId:session}]];
    const originals=writes.map(([file])=>fs.existsSync(file)?fs.readFileSync(file):null);
    let written=0;
    try{for(const [file,value] of writes){atomic(file,JSON.stringify(value,null,2)+'\n');written++;}}
    catch(error){while(written){const index=--written,file=writes[index][0];
      if(originals[index])atomic(file,originals[index]);else fs.unlinkSync(file);}throw error;}
    return {mode:'capcut-final',message,reportPath,folder:sourceFolder,copied,reused,linked,relink,missing:uniqueMissing};
  }
  return {organize};
}
