'use strict';
const URL_BASE='https://xccvgspwtilxicwpjbnq.supabase.co';
const KEY='sb_publishable_bsFsKo8z3f3IxRRno0BVQQ_Yu5Bhc_T';
const DAY=86400000, LEASE=7*DAY;
const $=id=>document.getElementById(id);
const namespace='sigo-auth-v1:'+location.pathname.replace(/index\.html$/,'');
let state=null, db=null, cryptoKey=null, busy=false, onlineVerified=false, currentVersion=0, users=[], shellReady=false;
let generation=0, lastTick=0, cacheGood=false;
class ApiError extends Error{constructor(status,body){super(body?.msg||body?.message||body?.error_description||body?.error||'Falha na comunicação');this.status=status;}}
class NetworkError extends Error{}
async function api(path,{method='GET',body,token,timeout=11000}={}){
 const controller=new AbortController(),t=setTimeout(()=>controller.abort(),timeout);
 try{
  let headers={apikey:KEY,'Content-Type':'application/json'};
  if(token)headers.Authorization='Bearer '+token;
  let res;
  try{res=await fetch(URL_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});}catch(e){throw new NetworkError('Sem comunicação com o servidor');}
  const raw=await res.text();let value;try{value=raw?JSON.parse(raw):null}catch{value=null}
  if(!res.ok)throw new ApiError(res.status,value);
  return value;
 }finally{clearTimeout(t)}
}
const rpc=(name,body,token)=>api('/rest/v1/rpc/'+name,{method:'POST',body,token});
function session(a){if(!a?.access_token||!a?.refresh_token||!a?.user?.id)throw Error('Sessão inválida');return {access:a.access_token,refresh:a.refresh_token,id:a.user.id,expires:Date.now()+Number(a.expires_in||3600)*1000}}
function dbOpen(){return new Promise((resolve,reject)=>{const req=indexedDB.open(namespace,1);req.onupgradeneeded=()=>req.result.createObjectStore('vault');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function get(k){return new Promise((resolve,reject)=>{const r=db.transaction('vault').objectStore('vault').get(k);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function write(entries,remove=[]){return new Promise((resolve,reject)=>{const tx=db.transaction('vault','readwrite'),s=tx.objectStore('vault');for(const [k,v] of entries)s.put(v,k);for(const k of remove)s.delete(k);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})}
async function initVault(){
 db=await dbOpen();cryptoKey=await get('key');
 if(!cryptoKey){cryptoKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);await write([['key',cryptoKey]])}
 const record=await get('state');if(!record)return null;
 try{const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv},cryptoKey,record.data);return JSON.parse(new TextDecoder().decode(bytes))}catch{await write([],['state']);return null}
}
async function persist(){
 if(!state||!db||!cryptoKey){cacheGood=false;return false}
 try{const gen=generation;const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},cryptoKey,new TextEncoder().encode(JSON.stringify(state)));if(gen!==generation)return false;await write([['state',{iv,data}]]);cacheGood=true;return true}catch{cacheGood=false;return false}
}
async function clearState(){
 generation++;state=null;cacheGood=false;onlineVerified=false;currentVersion=0;users=[];$('users').replaceChildren();$('mapFrame').removeAttribute('srcdoc');
 if(db){try{await write([],['state','key'])}catch{}cryptoKey=null}
}
async function ensureVault(){if(db&&!cryptoKey){cryptoKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);await write([['key',cryptoKey]])}}
function formMode(mode,msg){
 $('gate').hidden=false;$('operational').hidden=true;$('admin').hidden=true;$('adminBtn').hidden=true;
 $('headActions').hidden=!state?.session;$('syncBtn').hidden=!state?.session;
 for(const name of ['login','signup','complete','retry'])$(name).hidden=true;
 $('heading').textContent=({login:'Acesso restrito',signup:'Solicitar acesso',complete:'Completar cadastro',pending:'Aguardando aprovação',blocked:'Acesso bloqueado',loading:'Verificando acesso',error:'Acesso indisponível'})[mode]||'SIGO';
 if(['login','signup','complete'].includes(mode))$(mode).hidden=false;
 if(['pending','error'].includes(mode)&&state?.session)$('retry').hidden=false;
 $('message').textContent=msg||'';
}
function leaseValid(){
 if(!state?.html||!state?.profile||state.profile.status!=='aprovado'||state.profile.id!==state.session?.id)return false;
 const now=Date.now(),v=Number(state.validatedAt),seen=Number(state.lastSeen);
 return Number.isFinite(v)&&Number.isFinite(seen)&&now>=v-60000&&now>=seen-60000&&now<v+LEASE;
}
function showMap(verified){
 onlineVerified=verified;
 $('gate').hidden=true;$('admin').hidden=true;$('operational').hidden=false;
 $('headActions').hidden=false;$('adminBtn').hidden=!(verified&&state.profile.perfil==='administrador');$('syncBtn').hidden=false;
 $('who').textContent=state.profile.posto_graduacao+' '+state.profile.nome_guerra;
 if(currentVersion!==state.version||!$('mapFrame').hasAttribute('srcdoc')){$('mapFrame').srcdoc=state.html;currentVersion=state.version}
 statusText();
}
function statusText(){
 if(!state?.html)return;
 let remaining=Math.max(0,Math.ceil((state.validatedAt+LEASE-Date.now())/3600000));
 $('state').textContent=(onlineVerified?'Online · autorização validada':'Offline · '+remaining+' h restantes')+' · '+(cacheGood&&shellReady?'dados offline preparados':'offline ainda não confirmado');
}
async function refresh(force=false){
 if(!state?.session)throw new ApiError(401,{message:'Faça login'});
 if(!force&&Date.now()<state.session.expires-90000)return;
 const s=await api('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:state.session.refresh}});
 const fresh=session(s);if(fresh.id!==state.session.id)throw new ApiError(401,{message:'Sessão inválida'});
 state.session=fresh;await persist();
}
async function authenticated(fn){
 await refresh();try{return await fn(state.session.access)}catch(e){if(e.status!==401)throw e;await refresh(true);return await fn(state.session.access)}
}
function pendingProfile(p){return p?.matricula?.startsWith('TEMP-')||p?.nome_guerra==='A preencher'||p?.posto_graduacao==='A preencher'}
async function validate(){
 if(busy||!state?.session)return;busy=true;const gen=generation;
 try{
  if(!navigator.onLine)throw new NetworkError();
  const records=await authenticated(t=>api('/rest/v1/perfis?select=id,nome_guerra,posto_graduacao,matricula,perfil,status&id=eq.'+encodeURIComponent(state.session.id),{token:t}));
  if(generation!==gen)return;
  const p=records?.[0];
  if(!p||p.id!==state.session.id||p.status==='bloqueado'){await clearState();formMode('login','Acesso bloqueado ou não autorizado. Procure a administração.');return}
  state.profile=p;
  if(p.status!=='aprovado'){
   delete state.html;delete state.validatedAt;delete state.lastSeen;delete state.version;
   $('mapFrame').removeAttribute('srcdoc');currentVersion=0;onlineVerified=false;await persist();
   formMode(pendingProfile(p)?'complete':'pending',pendingProfile(p)?'Preencha seus dados para solicitar autorização.':'Cadastro recebido. Aguarde a aprovação da administração.');return
  }
  const snap=await authenticated(t=>rpc('sigo_snapshot',{p_versao:state.html?state.version:0},t));
  if(generation!==gen)return;
  if(!snap||!Number.isInteger(snap.versao)||!Number.isFinite(Date.parse(snap.servidor)))throw Error('Resposta inválida do servidor.');
  const html=snap.conteudo?.html??(snap.versao===state.version?state.html:null);
  if(typeof html!=='string'||!html.startsWith('<!doctype html>'))throw Error('Mapa ainda não disponível.');
  // O prazo começa em uma autorização online bem-sucedida. Não se confia no JWT para o prazo offline.
  if(Math.abs(Date.now()-Date.parse(snap.servidor))>300000)throw Error('Ajuste a data e a hora automáticas do aparelho.');
  state.html=html;state.version=snap.versao;state.validatedAt=Date.now();state.lastSeen=Date.now();
  const adminOpen=!$('admin').hidden&&p.perfil==='administrador';
  await persist();onlineVerified=true;
  if(!adminOpen)showMap(true);else statusText();
 }catch(e){
  if(generation!==gen)return;
  // Cache somente quando a comunicação falhou, nunca após negativa explícita.
  if((e instanceof NetworkError||e.status>=500)&&leaseValid()){
   state.lastSeen=Math.max(state.lastSeen,Date.now());await persist();showMap(false);
  }else if(e.status===401||e.status===403||e.status===400&&/refresh|token|sess/i.test(e.message)){
   await clearState();formMode('login','Autorização encerrada. Entre novamente ou consulte a administração.');
  }else{
   onlineVerified=false;$('mapFrame').removeAttribute('srcdoc');currentVersion=0;
   if(state?.html&&!leaseValid()){delete state.html;delete state.validatedAt;delete state.lastSeen;delete state.version;await persist()}
   formMode('error',e instanceof NetworkError?'Conecte à internet para validar seu acesso.':e.message||'Não foi possível validar. Tente novamente.');
  }
 }finally{busy=false}
}
async function startSession(result){
 await clearState();try{await ensureVault()}catch{}state={session:session(result)};try{await persist()}catch{};formMode('loading','Validando autorização…');await validate()
}
function disable(form,yes){for(const el of form.elements)el.disabled=yes}
function details(form){return {nome_guerra:form.nome.value.trim().toUpperCase(),posto_graduacao:form.posto.value.trim().toUpperCase(),matricula:form.matricula.value.trim().toUpperCase()}}
$('login').onsubmit=async e=>{e.preventDefault();const f=e.target,body={email:f.email.value.trim(),password:f.password.value};disable(f,true);$('message').textContent='Entrando…';
 try{if(!navigator.onLine)throw new NetworkError();const a=await api('/auth/v1/token?grant_type=password',{method:'POST',body});f.reset();await startSession(a)}
 catch(err){$('message').textContent=err instanceof NetworkError?'Primeiro acesso exige internet.':'Não foi possível entrar. Confira e-mail, senha e confirmação do cadastro.'}finally{disable(f,false)}};
$('signup').onsubmit=async e=>{e.preventDefault();const f=e.target,data=details(f),body={email:f.email.value.trim(),password:f.password.value,data};disable(f,true);$('message').textContent='Enviando solicitação…';
 try{if(data.matricula.startsWith('TEMP-'))throw Error('Matrícula inválida.');const a=await api('/auth/v1/signup',{method:'POST',body});f.reset();if(a?.access_token)await startSession(a);else formMode('login','Solicitação registrada. Se receber a confirmação por e-mail, confirme e entre. Aguarde aprovação administrativa.')}
 catch(err){$('message').textContent='Não foi possível cadastrar: '+err.message}finally{disable(f,false)}};
$('complete').onsubmit=async e=>{e.preventDefault();const f=e.target,d=details(f);disable(f,true);try{await authenticated(t=>rpc('completar_perfil',{p_nome:d.nome_guerra,p_posto:d.posto_graduacao,p_matricula:d.matricula},t));f.reset();await validate()}catch(err){$('message').textContent='Não foi possível salvar: '+err.message}finally{disable(f,false)}};
$('openSignup').onclick=()=>formMode('signup','Após o cadastro, aguarde a aprovação do 15º BBM.');
$('backLogin').onclick=()=>formMode('login','Informe suas credenciais.');
$('retry').onclick=$('syncBtn').onclick=()=>{navigator.serviceWorker?.getRegistration().then(r=>r?.update()).catch(()=>{});validate()};
$('logoutBtn').onclick=async()=>{
 if(busy)return;
 if(!confirm('Sair e remover os dados offline deste dispositivo?'))return;
 const token=state?.session?.access;await clearState();try{localStorage.setItem(namespace+':logout',String(Date.now()))}catch{}
 formMode('login','Sessão encerrada neste aparelho.');
 if(token&&navigator.onLine)try{await api('/auth/v1/logout?scope=local',{method:'POST',token})}catch{}
};
window.addEventListener('storage',async e=>{if(e.key===namespace+':logout'){await clearState();formMode('login','Sessão encerrada neste aparelho.')}});
function make(tag,txt,cls){const el=document.createElement(tag);if(txt!==undefined)el.textContent=txt;if(cls)el.className=cls;return el}
function renderUsers(){
 const q=$('filter').value.toLowerCase();$('users').replaceChildren();
 for(const u of users.filter(u=>[u.nome_guerra,u.posto_graduacao,u.matricula,u.status,u.email].some(x=>String(x).toLowerCase().includes(q)))){
  const box=make('article',undefined,'user');box.append(make('strong',u.posto_graduacao+' '+u.nome_guerra),make('small','Matrícula: '+u.matricula+' · '+u.email),make('span',u.status+' · '+u.perfil,u.status==='aprovado'?'approved':u.status==='bloqueado'?'blocked':'pending'));
  if(u.perfil!=='administrador'){
   const actions=make('div',undefined,'userActions');
   for(const [label,status,role] of [['Aprovar','aprovado','militar'],['Bloquear','bloqueado','militar'],['Tornar editor','aprovado','editor']]){
    if(u.status===status&&u.perfil===role)continue;
    const b=make('button',label);b.disabled=(!onlineVerified||(status==='aprovado'&&pendingProfile(u)));
    b.onclick=async()=>{if(!navigator.onLine||!onlineVerified)return;if(!confirm(label+' '+u.nome_guerra+'?'))return;b.disabled=true;
     try{await authenticated(t=>rpc('gerenciar_militar',{p_id:u.id,p_status:status,p_perfil:role},t));await loadUsers();$('adminMessage').textContent='Alteração registrada.'}catch(e){$('adminMessage').textContent=e.message;b.disabled=false}};actions.append(b)
   }box.append(actions)
  }$('users').append(box)
 }
 if(!$('users').children.length)$('users').append(make('p','Nenhum cadastro encontrado.'));
}
async function loadUsers(){if(!onlineVerified||state?.profile?.perfil!=='administrador'||!navigator.onLine)throw Error('Administração disponível somente online.');users=await authenticated(t=>rpc('sigo_usuarios',{},t));renderUsers()}
$('filter').oninput=renderUsers;
$('adminBtn').onclick=async()=>{try{await loadUsers();$('operational').hidden=true;$('admin').hidden=false;$('adminMessage').textContent='';}catch(e){$('state').textContent='Painel indisponível: '+e.message}};
$('closeAdmin').onclick=()=>showMap(onlineVerified);
window.addEventListener('online',validate);
window.addEventListener('pageshow',e=>{if(e.persisted&&state?.session)validate()});
window.addEventListener('offline',()=>{onlineVerified=false;if(leaseValid())showMap(false);else validate()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&state?.session)validate()});
setInterval(()=>{if(state?.session&&navigator.onLine&&document.visibilityState==='visible')validate()},120000);
setInterval(async()=>{
 if(!state?.html)return;
 if(!leaseValid()){
  if(busy)return;delete state.html;delete state.version;delete state.lastSeen;delete state.validatedAt;await persist();currentVersion=0;$('mapFrame').removeAttribute('srcdoc');
  formMode('error','Autorização offline vencida. Conecte à internet.');if(navigator.onLine)validate();return
 }
 if(!busy&&Date.now()-lastTick>60000){lastTick=Date.now();state.lastSeen=Math.max(state.lastSeen,Date.now());await persist()}
 statusText()
},5000);
async function swStatus(){
 try{const r=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});await navigator.serviceWorker.ready;
  const w=navigator.serviceWorker.controller||r.active;if(!w)return;
  const result=await new Promise(resolve=>{const ch=new MessageChannel(),t=setTimeout(()=>resolve(false),3000);ch.port1.onmessage=e=>{clearTimeout(t);resolve(e.data===true)};w.postMessage('SHELL_READY',[ch.port2])});
  shellReady=result;statusText()
 }catch{}
}
(async()=>{
 if(location.hash)history.replaceState(null,'',location.pathname+location.search);
 if('serviceWorker'in navigator)swStatus();
 try{state=await initVault();cacheGood=!!state}catch{state=null;cacheGood=false}
 if(state?.session){await validate()}else formMode('login','Acesso exclusivo aos militares autorizados.');
})();
