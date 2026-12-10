import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

const requestTimeoutMs=45_000;
const idleTimeoutMs=60_000;
const connectionError='Codex 서비스에 연결하지 못했습니다. 연결이 복구되면 이 단계의 시작 버튼을 다시 눌러 주세요.';
const networkUnavailable=()=>Object.assign(Error(connectionError),{code:'CODEX_NETWORK_UNAVAILABLE'});

export function createCodexWorker({cli,workspaceRoot,launch=spawn}) {
 let worker;
 let idleTimer;
 let activeRuns=0;

 function start() {
  const env={...process.env,YADAM_WORKSPACE_ROOT:workspaceRoot};
  delete env.CODEX_THREAD_ID;
  delete env.CODEX_SESSION_ID;
  delete env.CODEX_TOOL_CALL_ID;
  const child=launch(cli,['app-server','--listen','stdio://'],{
   cwd:workspaceRoot,env,windowsHide:true,stdio:['pipe','pipe','pipe']
  });
  const pending=new Map();
  const threads=new Map();
  let nextId=0;
  let closed=false;
  const connection={pid:child.pid,ready:null,run,stop};
  worker=connection;

  function send(message) {
   child.stdin.write(JSON.stringify(message)+'\n');
  }

  function request(method,params) {
   if(closed)return Promise.reject(Error('Codex 실행기가 종료되었습니다.'));
   return new Promise((resolve,reject)=>{
    const id=++nextId;
    const timer=setTimeout(()=>{
     pending.delete(id);
     reject(Error('Codex 실행기가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.'));
    },requestTimeoutMs);
    pending.set(id,{resolve,reject,timer});
    send({id,method,params});
   });
  }

  function close() {
   if(closed)return;
   closed=true;
   if(worker===connection)worker=undefined;
   const error=Error('Codex 실행기가 종료되었습니다. 이 단계의 시작 버튼을 다시 눌러 주세요.');
   for(const {reject,timer} of pending.values()){
    clearTimeout(timer);
    reject(error);
   }
   pending.clear();
   for(const job of threads.values())job.reject(error);
   threads.clear();
  }

  function stop(){
   close();
   child.kill();
  }

  createInterface({input:child.stdout}).on('line',line=>{
   let message;try{message=JSON.parse(line);}catch{return;}
   if(!message||closed)return;
   if(message.id!==undefined){
    if(message.method){
     send({id:message.id,error:{code:-32601,message:'Interactive requests are unavailable in the dashboard.'}});
     return;
    }
    const callback=pending.get(message.id);
    if(!callback)return;
    pending.delete(message.id);
    clearTimeout(callback.timer);
    if(message.error)callback.reject(Error(message.error.message));
    else callback.resolve(message.result);
    return;
   }
   const {threadId,turnId,turn,item,error,willRetry}=message.params??{};
   const job=threads.get(threadId);
   if(!job||(job.turnId&&(turnId??turn?.id)&&(turnId??turn.id)!==job.turnId))return;
   if(message.method==='error'&&willRetry&&/waiting for network/i.test(error?.message??'')){
    if(++job.networkWaits===2){
     job.networkFailed=true;
     void request('turn/interrupt',{threadId,turnId:turnId??job.turnId})
      .catch(()=>job.reject(networkUnavailable()));
    }
    return;
   }
   job.onActivity();
   if(message.method==='item/started'||message.method==='item/completed')job.networkWaits=0;
   if(message.method==='item/completed'&&item?.type==='agentMessage')job.text=item.text;
   if(message.method==='turn/completed'){
    if(job.networkFailed)job.reject(networkUnavailable());
    else if(turn.status==='completed')job.resolve(job.text);
    else job.reject(Error(turn.error?.message||'Codex 실행이 중단되었습니다. 다시 시도해 주세요.'));
   }
  });
  child.stderr.resume();
  child.stdin.on('error',close);
  child.on('error',close);
  child.on('close',close);

  connection.ready=request('initialize',{
   clientInfo:{name:'yadam77_dashboard',title:'77 야담 현황표',version:'1.0.0'},capabilities:null
  }).then(()=>send({method:'initialized'})).catch(error=>{
   stop();
   throw error;
  });
  return connection;

  async function run({prompt,readOnly,effort,onActivity}) {
   await connection.ready;
   const {thread}=await request('thread/start',{
    cwd:workspaceRoot,approvalPolicy:'never',sandbox:readOnly?'read-only':'workspace-write',ephemeral:true
   });
   const threadId=thread.id;
   try {
    return await new Promise((resolve,reject)=>{
     const job={resolve,reject,onActivity,text:'',turnId:null,networkWaits:0};
     threads.set(threadId,job);
     void request('turn/start',{
      threadId,effort,serviceTierForTurn:'default',input:[{type:'text',text:prompt,text_elements:[]}]
     })
      .then(({turn})=>{job.turnId=turn.id;})
      .catch(reject);
    });
   }finally{
    threads.delete(threadId);
    void request('thread/unsubscribe',{threadId}).catch(()=>{});
   }
  }
 }

 async function run(input){
  clearTimeout(idleTimer);
  activeRuns++;
  try{
   return await (worker??start()).run(input);
  }finally{
   activeRuns--;
   if(!activeRuns&&worker){
    idleTimer=setTimeout(()=>worker?.stop(),idleTimeoutMs);
    idleTimer.unref();
   }
  }
 }
 return {run,pid:()=>worker?.pid??null};
}
