import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {pathKey,sameFile} from './cleanup-sources.mjs';

export const sourceFolder='CapCut소스';
export const legacyFolder='본편최종결과/15단계_CapCut사용소스';
export const mediaExtension=/\.(?:mp4|mov|m4v|mkv|avi|webm|mp3|wav|m4a|aac|flac|ogg|opus|wma|png|jpe?g|webp|gif|bmp|tiff?|heic|avif|srt|vtt|ass)$/i;
export function mediaCategory(file){
  if(/\.(srt|vtt|ass)$/i.test(file))return '자막';
  if(/\.(mp3|wav|m4a|aac|flac|ogg|opus|wma)$/i.test(file))return '오디오';
  if(/\.(png|jpe?g|webp|gif|bmp|tiff?|heic|avif)$/i.test(file))return '이미지';
  return '영상';
}
export function below(root,file){
  const rel=path.relative(root,file);
  return !!rel&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);
}
export function safeDirectory(dir){
  if(!fs.existsSync(dir)){safeDirectory(path.dirname(dir));fs.mkdirSync(dir,{recursive:true});}
  if(!fs.lstatSync(dir).isDirectory()||pathKey(fs.realpathSync(dir))!==pathKey(dir))
    throw Error('CapCut 소스 폴더의 실제 경로를 확인해 주세요.');
}
function fileInfo(file){
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return null;
  if(!stat.isFile())throw Error('일반 파일만 CapCut 소스로 사용할 수 있습니다. '+file);
  return {file,size:stat.size,mtime:stat.mtimeMs,ino:stat.ino};
}
export function prepareSource(project,source){
  const input=fileInfo(source);
  if(!input?.size||!mediaExtension.test(source))throw Error('사용할 수 없는 CapCut 소스입니다. '+source);
  const base=path.join(project,sourceFolder);
  if(below(base,source)&&pathKey(fs.realpathSync(source))===pathKey(source))return {file:source,status:'linked'};
  const directory=path.join(base,mediaCategory(source));
  safeDirectory(directory);
  const {base:name,name:stem,ext}=path.parse(source);
  const temp=path.join(directory,'.'+randomUUID()+'.tmp');
  try{
    for(let index=1;;index++){
      const file=path.join(directory,index===1?name:stem+'_'+index+ext);
      const existing=fileInfo(file);
      if(existing){
        if(sameFile(input,existing))return {file,status:'reused'};
        continue;
      }
      if(!fs.existsSync(temp)){
        fs.copyFileSync(source,temp,fs.constants.COPYFILE_EXCL);
        if(JSON.stringify(fileInfo(source))!==JSON.stringify(input)||!sameFile(input,fileInfo(temp)))
          throw Error('복사 중 CapCut 소스가 바뀌었습니다. '+source);
      }
      try{fs.linkSync(temp,file);}
      catch(error){if(error.code==='EEXIST')continue;throw error;}
      return {file,status:'copied'};
    }
  }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [project,list]=process.argv.slice(2);
    const workspace=fs.realpathSync(process.env.YADAM_WORKSPACE_ROOT??path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
    const work=fs.realpathSync(project);
    if(!['❤️야담작업','야담작업'].some(name=>pathKey(path.dirname(work))===pathKey(path.join(workspace,name))))throw Error('야담 작품 폴더를 지정해 주세요.');
    const sources=JSON.parse(fs.readFileSync(list,'utf8').replace(/^\uFEFF/,''));
    if(!Array.isArray(sources)||!sources.length||sources.some(file=>typeof file!=='string'||!path.isAbsolute(file)||/^[/\\]{2}/.test(file)))
      throw Error('절대 경로가 담긴 JSON 배열을 지정해 주세요.');
    console.log(JSON.stringify(sources.map(source=>({source,...prepareSource(work,fs.realpathSync(source))})),null,2));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
