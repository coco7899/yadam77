const currentSteps=['주제 선택','시놉시스','대본 작성·두 번 검수','더빙용 원고 확정','스타일·캐릭터·참조 에셋','이미지프롬프트생성','파일 검증·스토리 매칭\n(MP3 필수 · SRT 선택)','이미지 연결표','본편 렌더링·검수','CapCut으로 보내기','인트로 제작','썸네일·업로드 준비'];
const expandedSteps=[...currentSteps.slice(0,9),'폴더 정리',...currentSteps.slice(9,11),'페르소나 고정화자 나레이션\n(별도 영상제작권유)',currentSteps[11],'최종 CapCut 소스 정리'];
let steps=expandedSteps;
let projectClosed=false,activeProjectPath=null,projectCloseBusy=false;
let stageCompleteBusy=null;
let dashboardRunner={available:false,busy:false,runs:{}};
let dashboardWork={};
let dashboardSynopsisRevision=null;
let dashboardStageResetOnly=false;
let openStageResult=null;
const session=new URLSearchParams(location.search).get('session');const query=session?'?session='+encodeURIComponent(session):'';const container=document.getElementById('steps');let statuses={};let signature='';let fetching=false;
const resetButton=document.getElementById('project-reset');
const resetError=document.getElementById('project-reset-error');
const chatGuide=document.getElementById('chat-guide');
let resetBusy=false;

function canRestartStage(step){
 if(!dashboardStageResetOnly||!session||!signature||resetBusy||cleanupBusy||projectCloseBusy||stageCompleteBusy!==null||reviewBusy||dashboardRunner.busy)return false;
 if(step===1)return Boolean(activeProjectPath||dashboardWork.topicSelection?.candidates?.length||dashboardWork.topic);
 if(!dashboardWork.topic||!dashboardWork.duration)return false;
 if(step===2)return true;
 return Boolean(activeProjectPath);
}

async function restartStage(step,button){
 if(!canRestartStage(step))return;
 resetBusy=true;
 button.disabled=true;
 notifyStage('');
 try{
  const response=await fetch('/api/steps/restart'+query,{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({step,expectedProjectPath:activeProjectPath??null,resetAt:dashboardWork.resetAt??null})
  });
  const result=await response.json();
  if(!response.ok||!result.reset)throw Error(result.error||`${step}단계부터 초기화하지 못했습니다.`);
  notifyStage(`${step}단계부터 초기화했습니다. 준비되면 채팅에서 요청해 주세요.`);
 }catch(error){
  notifyStage(error.message);
 }finally{
  resetBusy=false;
  signature='';
  await refresh();
 }
}

resetButton.addEventListener('click',async()=>{
 if(!session||resetBusy||cleanupBusy||projectCloseBusy||stageCompleteBusy!==null||reviewBusy||dashboardRunner.busy)return;
 resetBusy=true;
 resetButton.disabled=true;
 resetError.hidden=true;
 try{
  const response=await fetch('/api/project/reset'+query,{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({expectedProjectPath:activeProjectPath??null})
  });
  const result=await response.json();
  if(!response.ok||!result.reset)throw Error(result.error||'현황표를 리셋하지 못했습니다.');
  location.reload();
 }catch(error){
  resetError.textContent=error.message;
  resetError.hidden=false;
  resetBusy=false;
  resetButton.disabled=false;
  void refresh();
 }
});

const usageNotice=document.getElementById('usage-notice');
const usageNoticeKey='yadam77.usage-notice.v1';
let usageNoticeSeen=false;
try {
 usageNoticeSeen=localStorage.getItem(usageNoticeKey)==='acknowledged';
}catch{}
usageNotice.addEventListener('cancel',event=>event.preventDefault());
usageNotice.querySelector('form').addEventListener('submit',()=>{
 try {
  localStorage.setItem(usageNoticeKey,'acknowledged');
 }catch{}
});
if(!usageNoticeSeen)usageNotice.showModal();

let imageReview={};
const reviewPrompt=document.getElementById('image-review-prompt');
const reviewScenes=document.getElementById('image-review-scenes');
const reviewError=document.getElementById('image-review-error');
const reviewRestart=document.getElementById('image-review-restart');
const reviewKeep=document.getElementById('image-review-keep');
let reviewBusy=false;
let displayedReview;
function paintReviewPrompt(){
 const pending=imageReview.pending;
 reviewPrompt.hidden=!pending;
 if(displayedReview!==pending?.revision){
  reviewError.hidden=true;
  reviewError.textContent='';
  displayedReview=pending?.revision;
 }
 if(!pending)return;
 const names=pending.scenes.slice(0,8).join(', ');
 const more=pending.scenes.length-8;
 reviewScenes.textContent=names+(more>0?` 외 ${more}컷`:'');
 reviewRestart.disabled=reviewBusy;
 reviewKeep.disabled=reviewBusy;
}
async function chooseImageReview(decision){
 const revision=imageReview.pending?.revision;
 if(!revision||reviewBusy)return;
 reviewBusy=true;
 paintReviewPrompt();
 reviewError.hidden=true;
 try{
  const response=await fetch('/api/image-review/decision'+query,{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({revision,decision,expectedProjectPath:activeProjectPath})
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error);
  imageReview=result.imageReview;
  signature='';
  paint();
 }catch(error){
  reviewError.textContent=error.message||'선택을 저장하지 못했어요. 다시 시도해 주세요.';
  reviewError.hidden=false;
 }finally{
  reviewBusy=false;
  paintReviewPrompt();
  void refresh();
 }
}
reviewRestart.addEventListener('click',()=>chooseImageReview('restart'));
reviewKeep.addEventListener('click',()=>chooseImageReview('keep'));

function paint(){
 paintReviewPrompt();
 container.querySelectorAll(':scope > .step').forEach(card=>card.remove());
 const required=new Set(imageReview.required??[]);
 const imported=Boolean(dashboardWork.externalScript?.sourcePath&&dashboardWork.externalScript?.sha256);
 const skip=n=>imported&&n<=2&&statuses[n]?.state==='skipped';
 const complete=n=>skip(n)||(statuses[n]?.state==='completed'&&!required.has(n));
 const done=steps.filter((_,i)=>!skip(i+1)&&complete(i+1)).length;
 const total=steps.filter((_,i)=>!skip(i+1)).length;
 document.getElementById('progress').textContent=`${done} / ${total}`;
 document.getElementById('meter').max=total;
 document.getElementById('meter').value=done;
 const restartStep=dashboardWork.restartFromStep&&dashboardWork.step;
 const current=restartStep>=1&&restartStep<=steps.length&&!complete(restartStep)
  ?restartStep-1:steps.findIndex((_,i)=>!complete(i+1));
 const active=current>=0?statuses[current+1]?.state:null;
 document.getElementById('next').textContent=projectClosed
  ?'프로젝트 종료 · 상단 리셋으로 새 이야기 시작'
  :current<0?'모든 단계 완료':`${active==='running'?'현재':'다음'} · ${current+1}단계 ${steps[current]}`;
 steps.forEach((title,index)=>{
  const n=index+1;
  const entry=statuses[n]||{};
  const state=entry.state;
  const review=required.has(n);
  const run=dashboardRunner.runs[n];
  const inProgress=run?.phase==='running'||(state==='running'&&!run);
  const card=document.createElement('article');
  card.dataset.step=n;
  card.className='step'+(review?' review-required':complete(n)?' done':inProgress?' running':index===current&&!projectClosed?' next':'');
  const top=document.createElement('div');
  top.className='top';
  const num=document.createElement('span');
  num.textContent=String(n).padStart(2,'0');
  const mark=document.createElement('span');
  mark.className='mark';
  mark.textContent=skip(n)?'—':review?'!':complete(n)?'✓':inProgress?'…':index===current?'다음':'';
  const numberGroup=document.createElement('span');
  numberGroup.className='step-number-group';
  const restart=document.createElement('button');
  restart.type='button';
  restart.className='stage-restart';
  restart.textContent='★';
  restart.title=dashboardStageResetOnly?'초기화':'현황표 서버를 다시 열면 초기화할 수 있습니다.';
  restart.setAttribute('aria-label',`${n}단계부터 초기화`);
  restart.disabled=skip(n)||!canRestartStage(n);
  restart.addEventListener('click',()=>void restartStage(n,restart));
  numberGroup.append(num,restart);
  top.append(numberGroup,mark);
  const name=document.createElement('h2');
  name.textContent=imported&&n===9?'전체합본 렌더링·검수':imported&&n===3?'완성 대본 원문 확정':title;
  if(n===2)name.tabIndex=-1;
  name.style.whiteSpace='pre-line';
  const text=document.createElement('p');
  text.className='state';
  text.textContent=skip(n)?'생략':inProgress?(run?.stalled?'응답 지연 · 상태 확인 필요':'진행 중'):run?.phase==='failed'||run?.phase==='interrupted'?'작업 중단 · 채팅에서 다시 요청':
   review
   ?(state==='completed'||entry.previousCompletions?.length?'이전 완료 기록 있음 · 재검수 필요':'재검수 필요')
   :complete(n)?'완료':state==='running'?'작업 중':state==='awaiting_input'?'입력 대기':state==='failed'?'확인이 필요합니다':index===current?'다음 작업':'대기';
  if(inProgress){
   const dots=document.createElement('span');
   dots.className=run?.stalled?'stage-running-dots is-stalled':'stage-running-dots';
   dots.setAttribute('aria-hidden','true');
   dots.append(...Array.from({length:3},()=>document.createElement('i')));
   text.append(dots);
  }
  if(n===7&&state==='awaiting_input'&&!['failed','interrupted'].includes(run?.phase))text.textContent=entry.nextInput||'MP3를 첨부하세요. SRT는 제공하면 그대로 사용하고, 없으면 7단계에서 생성합니다.';
  if(review&&imageReview.scenes?.length)text.title='새 장면 이미지: '+imageReview.scenes.join(', ');
  card.append(top,name,text);
  const resultKey=skip(n)?null:stageResultKey(n);
  if(resultKey){
   const resultButton=document.createElement('button');
   resultButton.type='button';
   resultButton.className='quiet stage-result-toggle';
   const expanded=openStageResult?.id===resultKey;
   resultButton.textContent=expanded?(n===12?'결과 접기':'접기'):'결과 보기';
   resultButton.setAttribute('aria-expanded',String(expanded));
   resultButton.setAttribute('aria-controls','stage-result-panel');
   resultButton.addEventListener('click',()=>void toggleStageResult(n,resultKey));
   card.append(resultButton);
  }
  if(n===10){
   const button=document.createElement('button');
   button.type='button';button.className='stage-complete';
   button.textContent=complete(10)?'폴더 정리 다시 확인':'폴더 정리';
   button.disabled=!session||!activeProjectPath||!complete(9)||required.has(9)||cleanupBusy||projectCloseBusy||stageCompleteBusy!==null||dashboardRunner.busy;
   if(!complete(9)||required.has(9))button.title='9단계 본편 검수 완료 후 폴더를 정리할 수 있어요.';
   button.addEventListener('click',()=>void openCleanup('precapcut'));
   card.append(button);
  }
  if(n===15){
   const button=document.createElement('button');
   button.type='button';button.className='stage-complete';
   button.textContent=complete(15)?'최종 CapCut 소스 다시 확인':'최종 CapCut 소스 정리';
   button.disabled=!session||!activeProjectPath||cleanupBusy||projectCloseBusy||stageCompleteBusy!==null||dashboardRunner.busy;
   button.addEventListener('click',()=>void organizeFinalSources());
   card.append(button);
  }
  if(n>=11&&n<=13){
   const button=document.createElement('button');
   const blocked=n===11&&(!complete(10)||review&&(required.has(8)||required.has(9)));
   button.type='button';
   button.className='stage-complete';
   button.textContent=complete(n)?'완료됨':stageCompleteBusy===n?'저장 중…':'완료';
   button.setAttribute('aria-label',`${n}단계 ${title} ${button.textContent}`);
   button.disabled=!activeProjectPath||complete(n)||blocked||stageCompleteBusy!==null||cleanupBusy||projectCloseBusy||dashboardRunner.busy;
   if(blocked)button.title='9단계 검수와 10단계 폴더 정리 후 CapCut 인계를 완료할 수 있어요.';
   button.addEventListener('click',()=>completeStageFromCard(n));
   card.append(button);
  }
  container.append(card);
 });
 if(openStageResult){
  const {step,id}=openStageResult;
  const card=container.querySelector(`.step[data-step="${step}"]`);
  if(card&&stageResultKey(step)===id){
   card.after(stageResultPanel);
   stageResultPanel.hidden=false;
  }else{
   openStageResult=null;
   stageResultPanel.hidden=true;
  }
 }
}
document.querySelector('.project').after(document.getElementById('topic-choice-template').content.cloneNode(true));
const topicChoice=document.getElementById('topic-choice');
const topicForm=document.getElementById('topic-choice-form');
const topicCandidates=document.getElementById('topic-candidates');
const topicDurations=document.getElementById('topic-durations');
const topicSubmit=topicForm.querySelector('button[type=submit]');
const topicNext=document.getElementById('topic-next');
const topicOtherHelp=document.getElementById('topic-other-help');
const topicListStatus=document.getElementById('topic-list-status');
const topicError=document.getElementById('topic-choice-error');
const stageNotice=document.getElementById('stage-notice');
const stageResultPanel=document.getElementById('stage-result-panel');
const stageResultTitle=document.getElementById('stage-result-title');
const stageResultContent=document.getElementById('stage-result-content');
let dashboardResultSteps=[];
let topicSignature='';
let topicDurationSignature='';
let topicBatchNumber=0;
let topicBusy=false;
let requestingMoreTopics=false;
let lastTopicFailure;

function topicRadio(name,value,title,details,summary){
 const label=document.createElement('label');
 const radio=document.createElement('input');
 radio.type='radio';
 radio.name=name;
 radio.value=value;
 radio.required=true;
 const text=document.createElement('span');
 const heading=document.createElement('strong');
 heading.textContent=title;
 text.append(heading);
 for(const line of [details,summary].filter(Boolean)){
  const description=document.createElement('span');
  description.textContent=line;
  text.append(description);
 }
 label.append(radio,text);
 return label;
}

function updateTopicButton(){
 const nextRun=dashboardRunner.runs[1];
 const generating=requestingMoreTopics||(nextRun?.moreTopics&&nextRun.phase==='running');
 topicNext.hidden=Boolean(dashboardWork.topic);
 topicOtherHelp.hidden=Boolean(dashboardWork.topic)||!topicNext.hidden;
 topicNext.textContent=generating?'추가 후보 만드는 중…':'후보 더 보기';
 topicNext.disabled=topicBusy||dashboardRunner.busy;
 topicSubmit.disabled=topicBusy||dashboardRunner.busy||
  (!topicCandidates.hidden&&!topicCandidates.querySelector('input:checked'))||
  (!topicDurations.hidden&&!topicDurations.querySelector('input:checked'));
 if(nextRun?.moreTopics&&['failed','interrupted'].includes(nextRun.phase)&&lastTopicFailure!==nextRun.id){
  lastTopicFailure=nextRun.id;
  topicError.textContent=nextRun.topicError||'추가 후보를 만들지 못했어요. 다시 시도해 주세요.';
  topicError.hidden=false;
 }
}

function notifyStage(text){
 stageNotice.textContent=text;
 stageNotice.hidden=!text;
}

function stageResultKey(step){
 if(step===10)return dashboardWork.projectPath&&statuses[10]?.state==='completed'?JSON.stringify([dashboardWork.projectPath,step,dashboardWork.resetAt]):null;
 if(step===1&&dashboardWork.topic)return JSON.stringify([dashboardWork.resetAt,step,dashboardWork.topic]);
 if(step===2&&dashboardSynopsisRevision)return JSON.stringify([dashboardWork.projectPath,step,dashboardSynopsisRevision]);
 const run=dashboardRunner.runs[step];
 if(run?.resultAvailable&&!run.moreTopics&&run.phase!=='running')return run.id;
 const entry=statuses[step];
 const hasRecordedResult=entry?.state==='completed'||entry?.resultText?.trim()||entry?.resultFiles?.length;
 return hasRecordedResult&&dashboardResultSteps.includes(step)?JSON.stringify([dashboardWork.projectPath,step]):null;
}

const resultOpenNotice=document.createElement('div');
const resultExplorerBridge=(['127.0.0.1','localhost'].includes(location.hostname)&&location.port==='8790')?'http://127.0.0.1:8792':null;
resultOpenNotice.className='result-open-notice';
resultOpenNotice.setAttribute('role','status');
resultOpenNotice.setAttribute('aria-atomic','true');
document.body.append(resultOpenNotice);
let resultOpenNoticeTimer;

function showResultOpenNotice(message,detail,error=false){
 const title=document.createElement('strong');
 title.textContent=message;
 const description=document.createElement('span');
 description.textContent=detail;
 resultOpenNotice.classList.toggle('is-error',error);
 resultOpenNotice.replaceChildren(title,description);
 clearTimeout(resultOpenNoticeTimer);
 resultOpenNoticeTimer=setTimeout(()=>resultOpenNotice.replaceChildren(),6500);
}

async function requestResultOpen(payload){
 const endpoints=resultExplorerBridge?[resultExplorerBridge,'']:[''];
 for(const [index,bridge] of endpoints.entries()){
  try{
   const response=await fetch(bridge+'/api/steps/result/open'+query,{
    method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(11000),
    body:JSON.stringify(payload)
   });
   const result=await response.json();
   if(!response.ok||!result.verified)throw Error(result.error||'파일 탐색기 창을 확인할 수 없습니다.');
   return;
  }catch(error){
   if(index===endpoints.length-1)throw error;
  }
 }
}

function renderSelectedTopic(target){
 const selection=dashboardWork.topicSelection;
 const selected=selection?.candidates?.find(candidate=>candidate.title===dashboardWork.topic);
 if(!dashboardWork.topic)return;
 const name=document.createElement('strong');
 name.textContent=dashboardWork.topic;
 target.append(name);
 const summary=selected?.summary||dashboardWork.synopsisSummary;
 if(summary){
  const description=document.createElement('p');
  description.textContent=summary;
  target.append(description);
 }
}

function scriptLengthNote(result){
 let characters=result.bodyCharacters;
 if(!Number.isInteger(characters)){
  const body=result.text?.match(/(?:^|\n)#{1,6}[ \t]+본편[ \t]*\r?\n([\s\S]*?)(?=\r?\n#{1,6}[ \t]+마무리|$)/)?.[1];
  if(!body)return '';
  characters=body.replace(/\r\n/g,'\n').split(/^#{1,6}[^\n]*\n/gm).map(part=>part.trim()).filter(Boolean).join('\n\n').length;
 }
 if(characters<=0)return '';
 const duration=minutes=>minutes<60?`${minutes}분`:`${Math.floor(minutes/60)}시간${minutes%60?' '+minutes%60+'분':''}`;
 const min=Math.round(characters/340),max=Math.round(characters/300);
 const range=max<60?`${min}~${max}분`:`${duration(min)}~${duration(max)}`;
 return `본편 ${characters.toLocaleString('ko-KR')}자 · 예상 낭독 약 ${range}`;
}

function resultCopyButton(label,text,status,container,anchor){
 const button=document.createElement('button');
 button.type='button';
 button.className='quiet';
 button.textContent=label;
 button.addEventListener('click',async()=>{
  try{
   await navigator.clipboard.writeText(text);
   container.querySelector('.result-copy-field')?.remove();
   status.textContent=`${button.getAttribute('aria-label')??label} 완료. Ctrl+V로 붙여 넣을 수 있습니다.`;
  }catch{
   status.textContent='자동 복사를 사용할 수 없어 내용을 선택했습니다. Ctrl+C로 복사하세요.';
   const field=document.createElement('textarea');
   field.className='result-copy-field';
   field.value=text;
   field.readOnly=true;
   field.setAttribute('aria-label',button.getAttribute('aria-label')??label);
   container.querySelector('.result-copy-field')?.remove();
   if(anchor)anchor.before(field);else container.append(field);
   field.focus();
   field.select();
  }
 });
 return button;
}

function renderIntroVideoPrompts(prompts,target){
 if(!prompts?.length)return;
 const section=document.createElement('section');
 section.className='result-video-prompts';
 const heading=document.createElement('h3');
 heading.textContent='영상 프롬프트';
 const status=document.createElement('p');
 status.className='result-copy-status';
 status.setAttribute('role','status');
 section.append(heading,status);
 for(const {id,title,prompt,translation} of prompts){
  const row=document.createElement('div');
  row.className='result-prompt-row';
  const details=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent=title?`${id} · ${title}`:id;
  details.append(summary);
  const actions=document.createElement('div');
  actions.className='result-prompt-actions';
  const versions=translation?[['영문',prompt,'en'],['한국어',translation,'ko']]:[['',prompt,'']];
  for(const [language,text,lang] of versions){
   if(language){
    const label=document.createElement('h4');
    label.textContent=language;
    details.append(label);
   }
   const content=document.createElement('pre');
   content.textContent=text;
   if(lang)content.lang=lang;
   details.append(content);
   const copy=resultCopyButton(language?language+' 복사':'복사',text,status,section);
   copy.setAttribute('aria-label',[id,language,'영상 프롬프트 복사'].filter(Boolean).join(' '));
   actions.append(copy);
  }
  row.append(details,actions);
  section.append(row);
 }
 target.append(section);
}

function appendResultText(target,text,title){
 const headingLine=/^(?:#{1,6}[ \t]+\S|■[ \t]+\S|\d{1,2}(?:-[A-Z])?단계(?:[.·\s]|$)|제\s*\d+\s*장(?:[.\s]|$))/;
 const plainLabel=/^([ \t]*(?:[-+*][ \t]+)?)(현재 선택 제목|제목 추천(?:[ \t]+\d+개)?|영상 제목|설명문|(?:영상[ \t]+)?태그|해시태그|고정 댓글|현재 한국어 썸네일 시안|썸네일 문구|상단|하단|파일|본문|인트로|본편|마무리(?: 나레이션)?|짧은 줄거리|주요 인물(?:과 관계)?|장별 시놉시스|검수(?: 결과)?|목적|작업 결과|완료한 작업|다음 작업|주의사항|영상 프롬프트|이미지 프롬프트)(?=[ \t]*(?:$|[:：·]))/;
 let fence;
 for(const line of text.split(/(\r?\n)/)){
  const marker=line.match(/^ {0,3}(`{3,}|~{3,})/);
  if(marker){
   if(!fence)fence=marker[1];
   else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length&&/^\s*$/.test(line.slice(marker[0].length)))fence=null;
  }
  const trimmed=line.trim();
  const markedLabel=line.match(/^([ \t]*(?:[-+*][ \t]+|\d+[.)][ \t]+)?)(\*\*[^*\r\n]+\*\*|__[^_\r\n]+__)/);
  const label=markedLabel??line.match(plainLabel);
  if(marker||fence||!trimmed||(!label&&trimmed!==title&&!headingLine.test(trimmed))){
   target.append(line);
   continue;
  }
  const strong=document.createElement('strong');
  const prefix=label?.[1]??'';
  strong.textContent=label?.[2]??line;
  target.append(prefix,strong,line.slice(prefix.length+strong.textContent.length));
 }
}

function renderStageResult(step,result,target){
 if(step===13){
  const summary=statuses[step]?.resultText??result.text??'';
  const quote=summary.match(/^ {0,3}>[^\r\n]*(?:\r?\n {0,3}>[^\r\n]*)*/m)?.[0];
  const draft=result.narratorDraft??quote?.replace(/^ {0,3}>[ \t]?/gm,'').trim();
  const section=document.createElement('section');
  section.className='result-presenter';
  const text=document.createElement('p');
  text.textContent=draft||'저장된 멘트 초안이 없습니다.';
  section.append(text);
  if(draft){
   const status=document.createElement('p');
   status.className='result-copy-status';
   status.setAttribute('role','status');
   const copy=resultCopyButton('복사',draft,status,section);
   copy.setAttribute('aria-label','멘트 초안 복사');
   section.append(copy,status);
  }
  target.append(section);
  return;
 }
 const projectPath=dashboardWork.projectPath??null;
 const resetAt=dashboardWork.resetAt??null;
 const entry=statuses[step]??{};
 const curatedResults=step===5||step===6;
 const section=document.createElement('section');
 section.className='result-files';
 if(step===1)renderSelectedTopic(section);
 if(step===12){
  const note=document.createElement('p');
  const emphasis=document.createElement('strong');
  emphasis.textContent='쇼츠용 9:16 이미지는 요청할 때만 생성합니다.';
  note.append(emphasis);
  section.append(note);
  renderIntroVideoPrompts(result.videoPrompts??entry.introVideoPrompts,section);
 }
 const preview=document.createElement('section');
 preview.className='result-txt-preview';
 preview.hidden=true;
 preview.id="stage-result-txt-preview";
 let activeTxtButton=null;
 const documents=new Map((result.txt??[]).map(document=>[document.id,document]));
 function txtButton(documentInfo,label){
  const button=document.createElement('button');
  button.type='button';
  button.className='quiet result-txt-button';
  button.textContent=label;
  button.setAttribute('aria-label',`${documentInfo.name} TXT 열기`);
  button.title='TXT 원문 열기 · 다시 누르면 닫기';
  button.setAttribute('aria-controls',preview.id);
  button.setAttribute('aria-expanded','false');
  button.addEventListener('click',async()=>{
   const wasOpen=activeTxtButton===button;
   activeTxtButton?.setAttribute('aria-expanded','false');
   if(wasOpen){
    activeTxtButton=null;
    preview.hidden=true;
    preview.replaceChildren();
    return;
   }
   activeTxtButton=button;
   button.setAttribute('aria-expanded','true');
   const status=document.createElement('p');
   status.setAttribute('role','status');
   status.textContent='TXT를 여는 중입니다.';
   preview.replaceChildren(status);
   preview.hidden=false;
   try{
    const response=await fetch('/api/steps/result/txt'+query,{
     method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({step,id:documentInfo.id,expectedProjectPath:projectPath,resetAt})
    });
    const documentResult=await response.json();
    if(status.parentNode!==preview)return;
    if(!response.ok)throw Error(documentResult.error);
    const title=document.createElement('strong');
    title.textContent=documentInfo.name;
    const body=document.createElement('pre');
    const sceneRows=/^(\|[ \t]*I\d{2,}(?:-[A-Z])?[ \t]*\|[^\r\n]*)(\r?\n)(?=\|[ \t]*I\d{2,}(?:-[A-Z])?[ \t]*\|)/gm;
    const previewText=step===12?documentResult.text.replace(sceneRows,'$1$2$2'):documentResult.text;
    appendResultText(body,previewText,dashboardWork.topic);
    body.tabIndex=0;
    body.setAttribute('aria-label',documentInfo.name+' 원문');
    status.textContent='TXT 원문을 열었습니다.';
    const actions=document.createElement('div');
    actions.className='result-txt-actions';
    actions.append(resultCopyButton('본문 복사',previewText,status,preview,body));
    preview.replaceChildren(title,status,actions,body);
   }catch(error){status.textContent=error.message||'TXT를 열지 못했습니다.';}
  });
  return button;
 }
 function openButton(label,file){
  const button=document.createElement('button');
  button.type='button';
  button.textContent=label;
  button.addEventListener('click',async()=>{
   button.disabled=true;
   showResultOpenNotice('파일 탐색기를 여는 중이에요',label);
   try{
    await requestResultOpen({step,file,expectedProjectPath:projectPath,resetAt});
    showResultOpenNotice(file?'탐색기에서 파일을 선택했어요':'저장 폴더를 열었어요',label);
   }catch(error){
    showResultOpenNotice('파일 탐색기를 열지 못했어요',error.message||label,true);
   }
   finally{button.disabled=false;}
  });
  return button;
 }
 if(result.folder&&!curatedResults){
  const folder=openButton(step===10?'작품 폴더 열기':'저장 폴더 열기',null);
  folder.className='result-file-link result-folder-link';
  section.append(folder);
 }
 let files=result.files??[];
 const isValidation=file=>/(?:분할\s*검증|분할검증|split.?validation)/i.test(file.path+' '+file.label);
 if(step===4){
  for(const file of files.filter(isValidation))documents.delete(file.path);
  files=files.filter(file=>!isValidation(file));
 }
 const stage5Items=[
  ['이미지 기준과 프롬프트',/이미지[ _-]*(기준|스타일).*프롬프트/i],
  ['캐릭터목록',/캐릭터[ _-]*목록|등장인물[ _-]*목록|character[ _-]*list/i],
  ['에셋목록',/에셋[ _-]*목록|asset[ _-]*(manifest|index)/i],
  ['기본 화풍참조',/기본\s*화풍\s*참조|스타일참조[/\\]/i]
 ];
 const characterFiles=step===5?files.filter(file=>/(?:^|\/)캐릭터\//i.test(file.path)&&/\.(png|jpe?g|webp|gif|avif)$/i.test(file.path)):[];
 if(step===5){
  files=stage5Items.map(([label,pattern])=>{
   const matches=files.filter(file=>pattern.test(file.label+' '+file.path));
   const file=matches.find(file=>/\.md$/i.test(file.path))??matches[0];
   if(!file&&label==='캐릭터목록'&&characterFiles.length)return {label,characters:characterFiles};
   return file?{...file,label}:{label,missing:true};
  });
 }
 if(step===6){
  const prompts=files.filter(file=>/이미지[ _-]*(?:생성[ _-]*)?프롬프트|(?:scene|image)[ _-]*prompts?/i.test(file.label+' '+file.path));
  const prompt=prompts.find(file=>/\.txt$/i.test(file.path))??prompts[0];
  files=[prompt?{...prompt,label:'씬별 이미지 프롬프트'}:{label:'씬별 이미지 프롬프트',missing:true}];
 }
 const plainFiles=new Map(files.filter(file=>file.path&&/\.txt$/i.test(file.path)).map(file=>[file.path.toLowerCase(),file]));
 const companionFor=new Map();
 for(const file of files){
  if(!file.path||!/\.(md|markdown)$/i.test(file.path))continue;
  const companion=plainFiles.get(file.path.replace(/\.(md|markdown)$/i,'.txt').toLowerCase());
  if(companion&&documents.has(companion.path))companionFor.set(file.path,companion.path);
 }
 const companions=new Set(companionFor.values());
 const list=document.createElement('ol');
 const attachedTxt=new Set();
 for(const file of files){
  if(companions.has(file.path))continue;
  const item=document.createElement('li');
  if(file.characters){
   const group=document.createElement('details');
   group.className='result-characters';
   const title=document.createElement('summary');
   title.textContent=file.label;
   const names=document.createElement('ul');
   for(const character of file.characters){
    const row=document.createElement('li');
    const link=openButton(character.label,character.path);
    link.className='result-file-link';
    row.append(link);
    names.append(row);
   }
   group.append(title,names);
   item.append(group);
   list.append(item);
   continue;
  }
  if(file.missing){
   const label=document.createElement('strong');
   label.textContent=file.label;
   item.append(label,' · 준비 중');
   list.append(item);
   continue;
  }
  const companion=companionFor.get(file.path);
  const primaryFile=step===14&&companion?plainFiles.get(companion.toLowerCase()):file;
  const button=openButton(primaryFile.label,primaryFile.path);
  button.className='result-file-link';
  button.title='파일 탐색기에서 '+primaryFile.label+' 선택';
  item.append(button);
  if(primaryFile.detail)item.append(' · '+primaryFile.detail);
  const txt=step===5&&file.label==='에셋목록'?null:documents.get(companion??file.path);
  if(txt){
   item.append(txtButton(txt,'TXT'));
   attachedTxt.add(txt.id);
   if(companion)attachedTxt.add(file.path);
  }
  list.append(item);
 }
 const externalLinks=new Map();
 function addExternal(label,url){
  if(!/^https?:\/\//i.test(url))return;
  try{
   const href=new URL(url).href;
   if(!externalLinks.has(href))externalLinks.set(href,label);
  }catch{}
 }
 if(!curatedResults){
  if(entry.editorUrl)addExternal('CapCut 편집 링크',entry.editorUrl);
  for(const match of (result.text??'').matchAll(/\[([^\]\r\n]+)\]\(<?(https?:\/\/[^\s)>]+)>?\)/gi)){
   if(/편집 링크|초안|결과|미리보기|완성본|공유 링크/.test(match[1]))addExternal(match[1],match[2]);
  }
 }
 for(const [href,label] of externalLinks){
  const item=document.createElement('li');
  const link=document.createElement('a');
  link.className='result-file-link';
  link.textContent=label;
  link.href=href;
  link.target='_blank';
  link.rel='noopener noreferrer';
  item.append(link);
  list.append(item);
 }
 const remaining=curatedResults?[]:[...documents.values()].filter(document=>document.id!=='summary'&&!attachedTxt.has(document.id));
 if(!curatedResults&&!remaining.length&&!attachedTxt.size&&documents.has('summary'))remaining.push(documents.get('summary'));
 for(const documentInfo of remaining){
  const item=document.createElement('li');
  const button=txtButton(documentInfo,documentInfo.name);
  button.classList.add('result-document-title');
  item.append(button);
  list.append(item);
 }
 if(list.children.length)section.append(list);
 const nextInput=entry.nextInput??(dashboardWork.step===step?dashboardWork.nextInput:null);
 const failed=entry.state==='failed'||dashboardRunner.runs[step]?.phase==='failed';
 const guidance=step===3?scriptLengthNote(result):curatedResults?null:failed?(entry.note??result.text?.trim().split(/\r?\n/)[0]):nextInput;
 if(typeof guidance==='string'&&guidance.trim()){
  const note=document.createElement('p');
  note.className='result-guidance';
  note.textContent=guidance.trim();
  section.append(note);
 }
 section.append(preview);
 target.append(section);
}

async function toggleStageResult(step,id){
 if(openStageResult?.id===id){
  openStageResult=null;
  stageResultPanel.hidden=true;
  paint();
  focusStageResultButton(step);
  return;
 }
 openStageResult={step,id};
 stageResultTitle.textContent=step===13?'멘트 초안':`${step}단계 작업 결과`;
 stageResultContent.replaceChildren();
 if(step===1)renderSelectedTopic(stageResultContent);
 paint();
 focusStageResultButton(step);
 try{
  const revision=step===2?dashboardSynopsisRevision:null;
  const endpoint=revision?'/api/synopsis'+query:'/api/steps/result'+query+'&step='+step;
  const response=await fetch(endpoint,{cache:'no-store'});
  const result=await response.json();
  if(!response.ok)throw Error(result.error);
  if(openStageResult?.id!==id||stageResultKey(step)!==id)return;
  if(revision&&result.revision!==revision)throw Error('시놉시스가 갱신됐습니다. 잠시 후 다시 열어 주세요.');
  stageResultContent.replaceChildren();
  renderStageResult(step,result,stageResultContent);
  paint();
  focusStageResultButton(step);
 }catch(error){notifyStage(error.message||'작업 결과를 불러오지 못했습니다.');}
}

function focusStageResultButton(step){
 container.querySelector(`.step[data-step="${step}"] .stage-result-toggle`)?.focus({preventScroll:true});
}

function showTopicChoice(current){
 const selection=current.topicSelection;
 const visible=session&&current.step===1&&current.status==='awaiting_input'&&!current.projectPath&&selection&&!selection.submittedAt&&
  (!current.topic||!current.duration);
 topicChoice.hidden=!visible;
 const next=visible?JSON.stringify([current.topic,current.duration,selection]):'';
 if(next===topicSignature)return;
 topicSignature=next;
 if(!visible||selection.submittedAt)topicDurationSignature='';
 if(!visible)return;
 topicError.hidden=true;
 topicCandidates.hidden=Boolean(current.topic);
 topicDurations.hidden=Boolean(current.duration);
 const batchNumber=selection.batchNumber??0;
 if(batchNumber>topicBatchNumber)topicListStatus.textContent='새 주제 후보 3개를 추가했습니다.';
 topicBatchNumber=batchNumber;
 const candidates=topicCandidates.querySelector('.topic-options');
 const chosen=candidates.querySelector('input:checked');
 candidates.replaceChildren();
 if(!current.topic){
  for(const candidate of selection.candidates??[]){
   const details=[candidate.genre?.join('·'),candidate.mood?.join('·'),candidate.origin].filter(Boolean).join(' / ');
   const title=candidate.idiom?`${candidate.title} (${candidate.idiom})`:candidate.title;
   const option=topicRadio('candidate',candidate.number,`${candidate.number}번 · ${title}`,details,candidate.summary);
   const input=option.querySelector('input');
   input.dataset.title=candidate.title;
   input.checked=input.value===chosen?.value&&input.dataset.title===chosen?.dataset.title;
   candidates.append(option);
  }
 }
 const durationSignature=JSON.stringify([current.duration,selection.durationOptions]);
 if(durationSignature!==topicDurationSignature){
  topicDurationSignature=durationSignature;
  const durations=topicDurations.querySelector('.topic-options');
  durations.replaceChildren();
  if(!current.duration){
   for(const duration of selection.durationOptions??[]){
    durations.append(topicRadio('duration',duration,duration));
   }
  }
 }
 updateTopicButton();
}

async function requestTopicChoice(route,input){
 topicBusy=true;
 requestingMoreTopics=route.endsWith('/next');
 updateTopicButton();
 topicError.hidden=true;
 try{
  const response=await fetch(route+query,{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify(input)
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error);
  if(result.run){
   dashboardRunner={...dashboardRunner,busy:true,runs:{...dashboardRunner.runs,1:result.run}};
   return;
  }
  dashboardWork=result.current;
  showTopicChoice(result.current);
  if(result.current.step===2){
   statuses[1]={...statuses[1],state:'completed'};
   paint();
   const card=container.querySelector('.step[data-step="2"]');
   card?.querySelector('h2')?.focus({preventScroll:true});
   card?.scrollIntoView({block:'start'});
   notifyStage('주제와 영상 길이를 저장했습니다. 채팅에 “2”를 보내면 시놉시스를 시작합니다.');
  }
 }catch(error){
  topicError.textContent=error.message||'선택을 저장하지 못했어요. 다시 시도해 주세요.';
  topicError.hidden=false;
 }finally{
  topicBusy=false;
  requestingMoreTopics=false;
  updateTopicButton();
  signature='';
  void refresh();
 }
}

topicForm.addEventListener('change',updateTopicButton);
topicForm.addEventListener('submit',event=>{
 event.preventDefault();
 if(topicSubmit.disabled||topicForm.hidden)return;
 const candidate=topicCandidates.querySelector('input:checked');
 const duration=topicDurations.querySelector('input:checked')?.value;
 void requestTopicChoice('/api/topic-choice',{candidateNumber:candidate?Number(candidate.value):undefined,candidateTitle:candidate?.dataset.title,duration});
});
topicNext.addEventListener('click',()=>{
 if(topicNext.disabled||topicNext.hidden)return;
 void requestTopicChoice('/api/topic-choice/next',{batchNumber:topicBatchNumber});
});

const finishedScriptButton=document.getElementById('finished-script-open');
const finishedScriptStatus=document.getElementById('finished-script-status');
const finishedScriptDialog=document.getElementById('finished-script-dialog');
const finishedScriptForm=document.getElementById('finished-script-form');
const finishedScriptName=document.getElementById('finished-script-name');
const finishedScriptText=document.getElementById('finished-script-text');
const finishedScriptFile=document.getElementById('finished-script-file');
const finishedScriptError=document.getElementById('finished-script-error');
const finishedScriptBoundaries=document.getElementById('finished-script-boundaries');
const finishedScriptBodyStart=document.getElementById('finished-script-body-start');
const finishedScriptClosingStart=document.getElementById('finished-script-closing-start');
const finishedScriptResume=document.getElementById('finished-script-resume');
const finishedScriptSubmit=document.getElementById('finished-script-submit');
let finishedScriptSending=false;
let exactPastedScript=null;

function updateFinishedScript(){
 const intake=dashboardWork.externalScript;
 finishedScriptButton.disabled=!session||!signature||!dashboardRunner.available||dashboardRunner.busy||finishedScriptSending||resetBusy||cleanupBusy||projectCloseBusy;
 finishedScriptStatus.hidden=!intake;
 finishedScriptStatus.textContent=intake?(intake.phase==='running'&&!dashboardRunner.busy?
  '자동 작업이 중단됐습니다. 00완성대본입력에서 이어갈 수 있습니다.':intake.message??''):'';
 finishedScriptResume.hidden=!intake||intake.phase==='completed';
}
finishedScriptButton.addEventListener('click',()=>{
 if(finishedScriptButton.disabled)return;
 finishedScriptError.hidden=true;
 const checkingBoundaries=dashboardWork.externalScript?.phase==='paused'&&dashboardWork.externalScript?.step===4;
 finishedScriptBoundaries.open=checkingBoundaries;
 finishedScriptDialog.showModal();
 (checkingBoundaries?finishedScriptBodyStart:finishedScriptName).focus();
});
document.getElementById('finished-script-close').addEventListener('click',()=>{if(!finishedScriptSending)finishedScriptDialog.close();});
finishedScriptDialog.addEventListener('cancel',event=>{if(finishedScriptSending)event.preventDefault();});
finishedScriptText.addEventListener('input',()=>{exactPastedScript=null;});
finishedScriptText.addEventListener('paste',event=>{
 if(finishedScriptText.selectionStart!==0||finishedScriptText.selectionEnd!==finishedScriptText.value.length||!event.clipboardData)return;
 event.preventDefault();
 exactPastedScript=event.clipboardData.getData('text/plain');
 finishedScriptText.value=exactPastedScript;
});
finishedScriptFile.addEventListener('change',()=>{
 const file=finishedScriptFile.files[0];
 if(file&&!finishedScriptName.value.trim())finishedScriptName.value=file.name.replace(/\.(txt|md)$/i,'');
});
async function submitFinishedScript(resume){
 if(finishedScriptSending)return;
 finishedScriptSending=true;
 finishedScriptError.hidden=true;
 finishedScriptSubmit.disabled=true;
 finishedScriptResume.disabled=true;
 updateFinishedScript();
 try{
  const payload={expectedProjectPath:activeProjectPath??null,resetAt:dashboardWork.resetAt??null,resume};
  if(!resume||dashboardWork.externalScript?.step===4){
   const body=finishedScriptBodyStart.value.trim(),closing=finishedScriptClosingStart.value.trim();
   if(body||closing){
    if(!body||!closing)throw Error('본편과 마무리 나레이션의 첫 문구를 모두 입력해 주세요.');
    payload.dubbingStarts={body,closing};
   }
  }
  if(!resume){
   payload.title=finishedScriptName.value;
   const file=finishedScriptFile.files[0];
   if(file&&(exactPastedScript??finishedScriptText.value).trim())throw Error('대본을 붙여넣거나 파일을 선택하는 방법 중 하나만 사용해 주세요.');
   if(file){
    if(file.size>1024*1024)throw Error('1MB 이하의 TXT·MD 파일을 선택해 주세요.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const parts=[];
    for(let i=0;i<bytes.length;i+=16384)parts.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
    payload.file=btoa(parts.join(''));
   }else payload.text=exactPastedScript??finishedScriptText.value;
  }
  const response=await fetch('/api/script/finished'+query,{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'자동 제작을 시작하지 못했습니다.');
  finishedScriptForm.reset();
  exactPastedScript=null;
  finishedScriptDialog.close();
  dashboardRunner={...dashboardRunner,busy:true};
  signature='';
 }catch(error){
  finishedScriptError.textContent=error.message;
  finishedScriptError.hidden=false;
 }finally{
  finishedScriptSending=false;
  finishedScriptSubmit.disabled=false;
  finishedScriptResume.disabled=false;
  updateFinishedScript();
  await refresh();
 }
}
finishedScriptForm.addEventListener('submit',event=>{event.preventDefault();void submitFinishedScript(false);});
finishedScriptResume.addEventListener('click',()=>void submitFinishedScript(true));

async function refresh(){if(fetching)return;fetching=true;try{const r=await fetch('/api/snapshot'+query,{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();const snapshot=await r.json();if(snapshot.session!==session||!snapshot.steps||typeof snapshot.steps!=='object')throw Error();container.classList.remove('connection-lost');const next=JSON.stringify(snapshot);if(next!==signature){signature=next;statuses=snapshot.steps;imageReview=snapshot.imageReview??{};const current=snapshot.current||{};projectClosed=current.projectStatus==='closed';activeProjectPath=current.projectPath;dashboardWork=current;dashboardResultSteps=snapshot.resultSteps??[];dashboardRunner=snapshot.runner??{available:false,busy:false,runs:{}};dashboardSynopsisRevision=snapshot.synopsisRevision??null;dashboardStageResetOnly=snapshot.stageResetOnly===true;showTopicChoice(current);updateTopicButton();
chatGuide.textContent=current.step===2&&current.status==='ready'?'채팅에 “2”를 보내면 시놉시스를 시작합니다.':current.topic?'채팅에 “7”처럼 진행할 단계 번호만 보내세요.':'채팅에 “1”을 보내면 주제와 길이를 고를 수 있어요.';
updateProjectClose(current);updateFinishedScript();steps=expandedSteps;showChannelName(snapshot.channelName||'');document.querySelector('.project-info h2').textContent=current.topic||'작품 선택 전';document.querySelector('.project-info p').textContent=current.topic?[(current.duration||'길이 미정'),current.externalScript?'완성 대본':'고전풍 창작'].join(' · '):'현황표에서 주제와 영상 길이를 골라주세요.';paint()}resetButton.disabled=!session||resetBusy||dashboardRunner.busy;document.getElementById('connection').textContent='현황 연결됨 · '+new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}catch{container.classList.add('connection-lost');document.getElementById('connection').textContent='현황 연결 끊김 · 표시된 상태는 최신이 아닐 수 있습니다.'}finally{fetching=false}}
let checkingImages=false;
let refreshTimer;
let imageReviewTimer;
async function refreshImageReview(){
 if(!session||!dashboardWork.projectPath||document.hidden||checkingImages)return;
 checkingImages=true;
 try{
  const response=await fetch('/api/image-review/status'+query,{cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(response.ok)void refresh();
 }catch{/* The next background check retries without interrupting the status display. */}
 finally{checkingImages=false;}
}
paint();
function scheduleRefresh(delay=0){
 clearTimeout(refreshTimer);
 if(document.hidden)return;
 refreshTimer=setTimeout(async()=>{
  await refresh();
  const working=dashboardRunner.busy||dashboardWork.status==='running';
  scheduleRefresh(working?2500:8000);
 },delay);
}
function scheduleImageReview(delay=0){
 clearTimeout(imageReviewTimer);
 if(document.hidden)return;
 imageReviewTimer=setTimeout(async()=>{
  await refreshImageReview();
  scheduleImageReview(30000);
 },delay);
}
function refreshWhenVisible(){
 scheduleRefresh();
 scheduleImageReview(1000);
}
refreshWhenVisible();
document.addEventListener('visibilitychange',refreshWhenVisible);

const channelForm=document.getElementById('channel-form');
const channelInput=document.getElementById('channel-name');
const channelStatus=document.getElementById('channel-status');
let savedChannelName='';
function showChannelName(name){
 const dirty=channelInput.value!==savedChannelName;
 savedChannelName=name;
 if(!dirty)channelInput.value=name;
}
channelForm.addEventListener('submit',async event=>{
 event.preventDefault();
 const button=channelForm.querySelector('button');
 button.disabled=true;
 try{
  const response=await fetch('/api/channel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({channelName:channelInput.value})});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'채널 이름을 저장하지 못했습니다.');
  savedChannelName=result.channelName;
  channelInput.value=savedChannelName;
  channelStatus.textContent='채널 이름을 이 컴퓨터에 저장했습니다.';
 }catch(error){channelStatus.textContent=error.message;}
 finally{button.disabled=false;}
});
const cleanupDialog=document.getElementById('cleanup-dialog');
const cleanupConfirm=document.getElementById('cleanup-confirm');
let cleanupToken=null,cleanupBusy=false,cleanupController=null,cleanupMode=null;
async function cleanupRequest(action,input={},signal){
 const response=await fetch('/api/cleanup/'+action+query,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal});
 const result=await response.json();if(!response.ok)throw Error(result.error||'정리 요청에 실패했습니다.');return result;
}
function planSection(title,items){
 const section=document.createElement('section'),heading=document.createElement('h3');heading.textContent=title;section.append(heading);
 if(!items.length){const empty=document.createElement('p');empty.className='empty';empty.textContent='대상 없음';section.append(empty);}
 else{const list=document.createElement('ul');for(const text of items){const li=document.createElement('li');li.textContent=text;list.append(li);}section.append(list);}
 document.getElementById('cleanup-plan').append(section);
}
async function organizeFinalSources(){
 if(cleanupBusy||!activeProjectPath)return;
 cleanupBusy=true;
 document.getElementById('cleanup-dialog-title').textContent='최종 CapCut 소스 정리';
 document.getElementById('cleanup-project').textContent=activeProjectPath;
 document.getElementById('cleanup-note').textContent='저장된 CapCut 타임라인과 소스를 확인하고 있습니다…';
 document.getElementById('cleanup-plan').replaceChildren();
 document.getElementById('cleanup-error').textContent='';
 document.getElementById('cleanup-pending').textContent='';
 cleanupConfirm.hidden=true;
 cleanupDialog.showModal();
 for(const id of ['cleanup-close','cleanup-cancel'])document.getElementById(id).disabled=true;
 try{
  const result=await cleanupRequest('execute',{mode:'capcut-final',expectedProjectPath:activeProjectPath});
  document.getElementById('cleanup-note').textContent=result.message;
  planSection('정리 결과',[result.folder,'소스 목록 '+result.reportPath]);
  if(result.relink.length)planSection('CapCut에서 다시 연결할 파일',result.relink.map(item=>item.from+' → '+item.to));
  if(result.missing.length)planSection('찾을 수 없는 파일 또는 복합 클립',result.missing);
  if(result.relink.length)document.getElementById('cleanup-pending').textContent='CapCut에서 보관본에 연결하고 저장한 뒤 다시 확인하세요.';
  signature='';
 }catch(error){
  document.getElementById('cleanup-note').textContent='';
  document.getElementById('cleanup-error').textContent=error.message;
 }finally{
  cleanupBusy=false;
  for(const id of ['cleanup-close','cleanup-cancel'])document.getElementById(id).disabled=false;
  await refresh();
 }
}
async function openCleanup(mode){
 cleanupConfirm.hidden=false;
 cleanupMode=mode;
 document.getElementById('cleanup-dialog-title').textContent='현재 작품 폴더 정리';
 cleanupToken=null;cleanupConfirm.disabled=true;cleanupConfirm.textContent='정리 실행';document.getElementById('cleanup-error').textContent='';document.getElementById('cleanup-plan').replaceChildren();document.getElementById('cleanup-project').textContent='현재 작품의 파일과 참조를 확인하고 있습니다…';document.getElementById('cleanup-note').textContent='';document.getElementById('cleanup-pending').textContent='';cleanupDialog.showModal();
 cleanupController=new AbortController();
 try{
  const result=await cleanupRequest('preview',{mode,expectedProjectPath:activeProjectPath},cleanupController.signal);if(!cleanupDialog.open)return;
  cleanupToken=result.token;document.getElementById('cleanup-project').textContent=result.projectPath;document.getElementById('cleanup-note').textContent=result.note;
  const where=m=>m.from+' → '+m.to;
  const moves=result.moves.filter(m=>!m.unused),copies=result.copies.filter(m=>!m.unused);
  const unused=[...result.moves.filter(m=>m.unused).map(m=>where(m)+' · 이동 · '+m.reason),...result.copies.filter(m=>m.unused).map(m=>where(m)+' · 사본 · '+m.reason)];
  planSection(`이동 · ${moves.length}개`,moves.map(where));
  planSection(`원본을 유지하고 사본 보관 · ${copies.length}개`,copies.map(where));
  planSection(`사용하지않은 파일 · ${unused.length}개`,unused);
  planSection(`현재 위치에 유지 · ${result.preserved.length}개`,result.preserved.map(p=>p.path+' — '+p.reason));
  document.getElementById('cleanup-pending').textContent=`연결 경로를 갱신할 문서 ${result.referenceUpdates}개. `+(result.mode==='precapcut'?'정리가 끝나면 11단계 CapCut 등록으로 이어갑니다.':result.canFinish?'모든 단계가 완료되어 정리 후 프로젝트를 마무리합니다.':`미완료 단계 ${result.pending.join(', ')}번은 그대로 유지합니다. 지금 정리해도 나중에 다시 이어갈 수 있습니다.`);
  cleanupConfirm.textContent=result.canFinish?'정리하고 프로젝트 마무리':'정리 실행';cleanupConfirm.disabled=false;
 }catch(error){if(error.name!=='AbortError')document.getElementById('cleanup-error').textContent=error.message;}
}
function closeCleanup(){if(cleanupBusy)return;cleanupController?.abort();cleanupDialog.close();cleanupToken=null;}
for(const id of ['cleanup-close','cleanup-cancel'])document.getElementById(id).addEventListener('click',closeCleanup);
cleanupDialog.addEventListener('cancel',event=>{if(cleanupBusy)event.preventDefault();else{cleanupController?.abort();cleanupToken=null;}});
cleanupConfirm.addEventListener('click',async()=>{
 if(!cleanupToken||cleanupBusy)return;
 cleanupBusy=true;cleanupConfirm.disabled=true;cleanupConfirm.textContent='정리 중…';document.getElementById('cleanup-error').textContent='';
 for(const id of ['cleanup-close','cleanup-cancel'])document.getElementById(id).disabled=true;
 try{
  const result=await cleanupRequest('execute',{token:cleanupToken,mode:cleanupMode});cleanupToken=null;
  document.getElementById('cleanup-plan').replaceChildren();
  planSection(result.message,[`이동 ${result.moved}개 · 사본 ${result.copied}개 · 미사용 보관 ${result.unused}개 · 외부에서 모은 파일 ${result.external}개`,`문서 경로 갱신 ${result.referenceUpdates}개`,`정리 안내: ${result.reportPath}`]);
  document.getElementById('cleanup-pending').textContent=result.mode==='precapcut'?'11단계 CapCut 등록을 진행할 수 있습니다.':result.finished?'최종 폴더 정리가 끝났습니다.':`미완료 단계 ${result.pending.join(', ')}번은 제작 상태를 유지했습니다.`;
  cleanupConfirm.textContent='정리 완료';signature='';
 }catch(error){cleanupToken=null;document.getElementById('cleanup-error').textContent=error.message+' 창을 닫고 정리 대상을 다시 확인해 주세요.';cleanupConfirm.textContent='다시 확인 필요';}
 finally{cleanupBusy=false;for(const id of ['cleanup-close','cleanup-cancel'])document.getElementById(id).disabled=false;await refresh();}
});

const projectCloseButton=document.getElementById('project-close');
function updateProjectClose(current){
 projectCloseButton.disabled=!session||!current.projectPath||projectClosed||projectCloseBusy||cleanupBusy||dashboardRunner.busy;
 projectCloseButton.textContent=projectClosed?'프로젝트 종료 완료':projectCloseBusy?'종료 중…':'이 프로젝트 종료';
 document.getElementById('project-closed-message').hidden=!projectClosed;
 document.querySelector('.project-info .label').textContent=projectClosed?'종료된 작품':'진행 중인 작품';
}
projectCloseButton.addEventListener('click',async()=>{
 if(!activeProjectPath||projectClosed||projectCloseBusy||cleanupBusy)return;
 projectCloseBusy=true;projectCloseButton.disabled=true;projectCloseButton.textContent='종료 중…';document.getElementById('project-close-error').textContent='';
 try{
  const response=await fetch('/api/project/close'+query,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedProjectPath:activeProjectPath})});
  const result=await response.json();if(!response.ok)throw Error(result.error||'프로젝트 종료를 저장하지 못했습니다.');
  projectClosed=true;document.getElementById('project-closed-message').textContent=result.message;document.getElementById('project-closed-message').hidden=false;celebrateProjectClose();signature='';
 }catch(error){document.getElementById('project-close-error').textContent=error.message;}
 finally{projectCloseBusy=false;projectCloseButton.disabled=projectClosed;projectCloseButton.textContent=projectClosed?'프로젝트 종료 완료':'이 프로젝트 종료';await refresh();}
});

async function completeStageFromCard(step){
 if(stageCompleteBusy!==null||!activeProjectPath||cleanupBusy||projectCloseBusy)return;
 stageCompleteBusy=step;paint();document.getElementById('project-close-error').textContent='';
 try{
  const response=await fetch('/api/steps/complete'+query,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({step,expectedProjectPath:activeProjectPath})});
  const result=await response.json();if(!response.ok)throw Error(result.error||'완료 상태를 저장하지 못했습니다.');signature='';
 }catch(error){document.getElementById('project-close-error').textContent=error.message;}
 finally{stageCompleteBusy=null;paint();await refresh();}
}

function celebrateProjectClose(){
 document.querySelector('.project-fireworks')?.remove();
 const layer=document.createElement('div');layer.className='project-fireworks';layer.setAttribute('aria-hidden','true');
 const colors=['#ffbf35','#fa6e44','#f16fa9','#4bcd94','#6b9df5','#bc8af0'];
 for(let burst=0;burst<3;burst++){
  for(let i=0;i<36;i++){
   const spark=document.createElement('i');spark.className='firework-spark';
   const angle=Math.PI*2*i/36,reach=80+Math.random()*130;
   spark.style.setProperty('--burst-x',[24,76,50][burst]+'vw');
   spark.style.setProperty('--burst-y',[40,35,55][burst]+'vh');
   spark.style.setProperty('--spark-x',Math.cos(angle)*reach+'px');
   spark.style.setProperty('--spark-y',Math.sin(angle)*reach+'px');
   spark.style.setProperty('--delay',burst*0.65+'s');
   spark.style.setProperty('--spark-color',colors[(i+burst)%colors.length]);
   spark.style.setProperty('--spin',(Math.random()*540-270)+'deg');layer.append(spark);
  }
 }
 const badge=document.createElement('div');badge.className='firework-badge';badge.textContent='🎉';layer.append(badge);
 document.body.append(layer);
 const message=document.getElementById('project-closed-message');
 message.classList.remove('celebrating');void message.offsetWidth;message.classList.add('celebrating');
 message.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
 setTimeout(()=>{layer.remove();message.classList.remove('celebrating');},4500);
}
