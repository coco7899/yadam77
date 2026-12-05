import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const unusedFolder='사용하지않은 파일';
const supported=/\.(?:mp4|mov|webm|mkv|mp3|wav|m4a|aac|srt|vtt|png|jpe?g|webp|gif|md|txt|docx|zip)$/i;
const media=/\.(?:mp4|mov|webm|mkv|mp3|wav|m4a|aac|png|jpe?g|webp|gif)$/i;
export const pathKey=file=>path.resolve(file).toLowerCase();
const below=(root,file)=>pathKey(file).startsWith(pathKey(root)+path.sep);
const normalizedName=name=>name.normalize('NFC').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
const originalName=name=>name.replace(/(?:\s*-\s*복사본(?:\s*\(\d+\))?|\s*\(\d+\))(?=\.[^.]+$)/i,'');

function entries(dir) {
  try{return fs.readdirSync(dir,{withFileTypes:true});}catch{return [];}
}

function existingFile(file) {
  try {
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||pathKey(fs.realpathSync(file))!==pathKey(file))return null;
    return {file,size:stat.size,mtime:stat.mtimeMs,ino:stat.ino};
  } catch{return null;}
}

function digest(file) {
  const hash=crypto.createHash('sha256'),buffer=Buffer.alloc(1024*1024),fd=fs.openSync(file,'r');
  try {
    for(let bytes;(bytes=fs.readSync(fd,buffer,0,buffer.length,null))>0;)hash.update(buffer.subarray(0,bytes));
    return hash.digest('hex');
  } finally {fs.closeSync(fd);}
}

export function sameFile(a,b) {
  return a.size===b.size&&(pathKey(a.file)===pathKey(b.file)||digest(a.file)===digest(b.file));
}

function readDraft(file) {
  try {
    const data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
    const sources=[];
    function collect(draft,active){
      const segments=draft.tracks?.flatMap(track=>track.segments??[])??[];
      const used=new Set(segments.flatMap(segment=>[segment.material_id,...(segment.extra_material_refs??[])]));
      for(const item of [...(draft.materials?.videos??[]),...(draft.materials?.audios??[])]){
        if(typeof item.path==='string'&&path.isAbsolute(item.path)&&!item.path.startsWith('//')){
          sources.push({file:path.normalize(item.path),used:active&&used.has(item.id)});
        }
      }
      for(const compound of draft.materials?.drafts??[]){
        if(compound.draft)collect(compound.draft,active&&used.has(compound.id));
      }
    }
    collect(data,true);
    return sources;
  } catch{return [];}
}

function draftSources(draftRoot,project,protectAll=false) {
  const files=new Map();
  function inspect(dir){
    const group=[path.join(dir,'draft_content.json'),...['Timelines','subdraft'].flatMap(folder=>
      entries(path.join(dir,folder)).filter(entry=>entry.isDirectory()&&!entry.isSymbolicLink())
        .map(entry=>path.join(dir,folder,entry.name,'draft_content.json')))];
    const materials=group.flatMap(file=>existingFile(file)?readDraft(file):[]);
    if(!protectAll&&!materials.some(item=>item.used&&below(project,item.file)))return;
    for(const item of materials){
      const key=pathKey(item.file);
      files.set(key,{file:item.file,used:item.used||files.get(key)?.used===true});
    }
  }
  function scan(dir,cloud=false){
    for(const entry of entries(dir)){
      if(!entry.isDirectory()||entry.isSymbolicLink())continue;
      const file=path.join(dir,entry.name);
      if(!cloud&&entry.name.startsWith('.cloud_cache_'))scan(file,true);
      else inspect(file);
    }
  }
  if(draftRoot)scan(draftRoot);
  return files;
}

export function sourceLocations(workspace) {
  const profile=process.env.USERPROFILE,oneDrive=process.env.OneDrive||process.env.OneDriveConsumer;
  const roots=[path.dirname(workspace), ...['0000다운로드','00무조건 여기로저장'].map(dir=>path.join(path.dirname(workspace),dir))];
  if(profile)roots.push(...['Downloads','Desktop','Documents','Videos','Pictures'].map(dir=>path.join(profile,dir)));
  if(oneDrive)roots.push(...['Desktop','Documents'].map(dir=>path.join(oneDrive,dir)));
  return {roots,draftRoot:process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'CapCut','User Data','Projects','com.lveditor.draft'), extraDraftRoots:[path.join(path.dirname(workspace),'캡컷','CapCut Drafts')]};
}

function externalDestination(file,{draft,linked}) {
  const name=path.basename(file),ext=path.extname(file).toLowerCase();
  if(/\.(?:srt|vtt|mp3|wav|m4a|aac)$/i.test(name))return `오디오자막소스/${ext.slice(1).toUpperCase()}/${name}`;
  if(/\.(?:mp4|mov|webm|mkv)$/i.test(name)){
    if(/인트로|intro/i.test(name))return `인트로영상/인트로영상/${name}`;
    if(!draft&&/최종|완성|_본편|final/i.test(name))return `본편최종결과/${name}`;
    return `본편최종결과/편집소스/${name}`;
  }
  if(/\.(?:png|jpe?g|webp|gif)$/i.test(name)){
    if(/썸네일|thumbnail/i.test(name))return `유튜브업로드/${name}`;
    if(/인트로|intro/i.test(name))return `인트로영상/인트로이미지/${name}`;
    return `이미지폴더/${/^SC\d/i.test(name)?'장면':'에셋'}/${name}`;
  }
  return `제작관리/${linked?'외부자료':'원본대본'}/${name}`;
}

export function collectSources({root,topic,files,records,workspace,locations=sourceLocations(workspace),moveOwned=false,protectDrafts=false}) {
  const roots=[...new Map(locations.roots.map(dir=>[pathKey(dir),path.resolve(dir)])).values()];
  const draft=new Map(),protectedDraftPaths=new Set(),linked=new Set(),candidates=new Map();
  for(const draftRoot of [locations.draftRoot,...(locations.extraDraftRoots??[])]){
    if(protectDrafts)for(const key of draftSources(draftRoot,root,true).keys())protectedDraftPaths.add(key);
    for(const [key,item] of draftSources(draftRoot,root))draft.set(key,{...item,used:item.used||draft.get(key)?.used===true});
  }
  const titles=[path.basename(root),topic].filter(Boolean).map(normalizedName).filter(name=>name.length>=4);
  const matchesTitle=name=>titles.some(title=>normalizedName(name).includes(title));
  function add(file,topicMatch=false){
    if(below(root,file)||!supported.test(file))return;
    if(!below(workspace,file)&&!roots.some(dir=>below(dir,file)))return;
    const details=existingFile(file);
    if(details)candidates.set(pathKey(file),{...details,topicMatch:topicMatch||candidates.get(pathKey(file))?.topicMatch===true});
  }
  function recordPaths(value){
    if(typeof value==='string'&&path.isAbsolute(value)&&value.length<1024){
      linked.add(pathKey(value));add(value);
    }else if(value&&typeof value==='object')Object.values(value).forEach(recordPaths);
  }
  records.forEach(recordPaths);
  for(const item of draft.values())add(item.file);

  for(const dir of roots){
    function scan(folder,owned,depth){
      for(const item of entries(folder)){
        if(item.isSymbolicLink())continue;
        const file=path.join(folder,item.name);
        if(pathKey(file)===pathKey(workspace)||below(workspace,file)||pathKey(file)===pathKey(root))continue;
        if(item.isFile()){
          const topicMatch=owned||matchesTitle(path.parse(item.name).name);
          if(topicMatch||originalName(item.name)!==item.name||moveOwned&&files.some(f=>path.basename(f.file).toLowerCase()===item.name.toLowerCase()))add(file,topicMatch);
        }
        else if(item.isDirectory()&&depth<3&&(owned||matchesTitle(item.name)))scan(file,true,depth+1);
      }
    }
    scan(dir,false,0);
  }

  const byName=new Map();
  for(const item of [...files,...candidates.values()]){
    const name=path.basename(item.file).toLowerCase();
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push(item);
  }
  const associated=item=>below(root,item.file)&&!item.relative?.startsWith(unusedFolder+'/')||
    candidates.get(pathKey(item.file))?.topicMatch||draft.get(pathKey(item.file))?.used||linked.has(pathKey(item.file));
  const imports=[];
  for(const item of [...candidates.values()].sort((a,b)=>a.file.localeCompare(b.file))){
    const key=pathKey(item.file),record=draft.get(key),isLinked=linked.has(key)||!!record;
    const name=path.basename(item.file),original=originalName(name);
    const duplicate=(name!==original||moveOwned)&&(byName.get(original.toLowerCase())??[]).some(other=>pathKey(other.file)!==key&&associated(other)&&sameFile(item,other));
    const unused=!linked.has(key)&&!record?.used&&(duplicate||(item.topicMatch&&!item.size&&media.test(name))||!!record);
    if(!item.topicMatch&&!isLinked&&!duplicate)continue;
    const to=unused?`${unusedFolder}/${duplicate?'중복다운로드/':''}${name}`:externalDestination(item.file,{draft:record,linked:isLinked});
    const inProject=(byName.get(name.toLowerCase())??[]).filter(other=>below(root,other.file)&&other.relative?.startsWith(unusedFolder+'/')===unused);
    if(inProject.some(other=>sameFile(item,other)))continue;
    const shared=below(workspace,item.file);
    imports.push({...item,to,copy:moveOwned?!!record||protectedDraftPaths.has(key)||shared:isLinked||shared||protectedDraftPaths.has(key),unused,reason:duplicate?'사용 소스와 내용이 같은 사본':unused?(record?'CapCut 편집 목록에서 배치되지 않은 소스':'내용이 없는 미디어'):isLinked?'제작 기록에서 참조하는 소스':'작품명이 일치하는 자료'});
  }
  return {imports,pinned:new Set([...linked,...draft.keys(),...protectedDraftPaths]),draft,protectedDraftPaths};
}
