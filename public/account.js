const cloud = {
  user: null, googleId: '', nonce: '', pending: [], sending: false, refreshKey: 0,
  channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel('dsa-account') : null
};
const el = id => document.getElementById(id);
async function api(body) {
  const result = await fetch('/api/index', body ? {
    method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json','X-DSA-Request':'1'},
    body:JSON.stringify({...body, account:cloud.user?.id})
  } : {credentials:'same-origin', cache:'no-store'});
  let payload;
  try { payload = await result.json(); } catch { throw new Error('Account service unavailable. Please retry.'); }
  if (!result.ok) throw Object.assign(new Error(payload.error || 'Request failed.'), {status:result.status});
  return payload;
}
function unpack(data) {
  return {done:new Set(data.done), saved:new Set(data.saved), revision:data.revision || {}, notes:data.notes || {}};
}
function showSync(message, retry=false) {
  el('syncText').textContent=message;
  el('retrySync').hidden=!retry;
}
function queueChange(field,id,value) {
  const last=cloud.pending.at(-1);
  if(last && last!==cloud.active && last.field===field && last.id===id) last.value=value;
  else cloud.pending.push({action:'change',field,id,value});
  cloud.refreshKey++;
  showSync('Saving…');
  flush();
}
async function flush() {
  if(cloud.sending || !cloud.pending.length) return;
  cloud.sending=true;
  let latest;
  try {
    while(cloud.pending.length) {
      cloud.active=cloud.pending[0];
      latest=await api(cloud.active);
      cloud.pending.shift();
    }
    const remote=latest.progress;
    const sameIds=(local, ids)=>local.size===ids.length && ids.every(id=>local.has(id));
    const changed=!sameIds(state.done, remote.done) || !sameIds(state.saved, remote.saved) ||
      JSON.stringify(state.revision)!==JSON.stringify(remote.revision);
    state=unpack(remote);
    if(changed) render();
    if(view==='roadmap' && document.activeElement!==el('studyNote')) el('studyNote').value=state.notes[currentStep[0]] || '';
    showSync('Saved to account');
    cloud.channel?.postMessage({saved:cloud.user.id});
  } catch(error) {
    showSync(error.message, true);
    if(error.status===401) location.reload();
  } finally { cloud.active=null; cloud.sending=false; }
}
async function refreshProgress() {
  if(!cloud.user || cloud.pending.length || document.hidden) return;
  const version=++cloud.refreshKey;
  try {
    const data=await api();
    if (version!==cloud.refreshKey || cloud.pending.length) return;
    if (data.user?.id!==cloud.user.id) { location.reload(); return; }
    state=unpack(data.progress);
    render();
    if(view==='roadmap' && document.activeElement!==el('studyNote')) el('studyNote').value=state.notes[currentStep[0]] || '';
    showSync('Saved to account');
  } catch(error) { showSync(error.message,true); }
}
el('retrySync').onclick=()=>cloud.pending.length ? flush() : refreshProgress();
window.addEventListener('beforeunload', e=>{if(cloud.pending.length){e.preventDefault();e.returnValue='';}});
window.addEventListener('pageshow', e=>{if(e.persisted) location.reload();});
document.addEventListener('visibilitychange',refreshProgress);
cloud.channel?.addEventListener('message',e=>{
  if(e.data.auth) location.reload();
  else if(e.data.saved===cloud.user?.id) refreshProgress();
});
let authMode='login';
function setMode(mode) {
  authMode=mode;
  const creating=mode==='register';
  el('authHeading').textContent=creating ? 'Create your account' : 'Sign in to DSA Desk';
  el('authSubmit').textContent=creating ? 'Create account' : 'Sign in';
  el('authSwitch').textContent=creating ? 'Already registered? Sign in' : 'Create an account';
  el('password').autocomplete=creating ? 'new-password' : 'current-password';
  el('password').minLength=creating ? 12 : 1;
  el('authMessage').textContent='';
}
el('authSwitch').onclick=()=>setMode(authMode==='login'?'register':'login');
function finishAuth() {
  cloud.channel?.postMessage({auth:true});
  location.reload();
}
function canManage() {
  if (!cloud.pending.length && !cloud.sending) return true;
  el('accountMessage').textContent='Save pending changes before continuing.';
  return false;
}
async function authenticate(body, message) {
  try { await api(body); finishAuth(); } catch(error) { message.textContent=error.message; }
}
el('authForm').onsubmit=async e=>{
  e.preventDefault();
  el('authSubmit').disabled=true;
  await authenticate({action:authMode,login:el('loginId').value.trim(),password:el('password').value},el('authMessage'));
  el('authSubmit').disabled=false;
};
el('addPassword').onsubmit=async e=>{
  e.preventDefault();
  if(canManage()) await authenticate({action:'addPassword',login:el('newId').value.trim(),password:el('newPassword').value},el('accountMessage'));
};
el('logout').onclick=async()=>{
  if(canManage()) await authenticate({action:'logout'},el('accountMessage'));
};
function googleButton() {
  if (!cloud.googleId || cloud.user?.hasGoogle) return;
  const place=el(cloud.user ? 'linkGoogle' : 'googleSign');
  const script=document.createElement('script');
  script.src='https://accounts.google.com/gsi/client';
  script.onload=()=>{
    google.accounts.id.initialize({client_id:cloud.googleId,nonce:cloud.nonce,auto_select:false,
      callback:res=>{
        if(cloud.user && !canManage()) return;
        authenticate({action:cloud.user?'linkGoogle':'google',credential:res.credential},
                     el(cloud.user?'accountMessage':'authMessage'));
      }});
    google.accounts.id.renderButton(place,{theme:'filled_black',size:'large',text:'continue_with'});
  };
  script.onerror=()=>{place.textContent='Google sign-in could not load. Refresh to retry.';};
  document.head.append(script);
}
const legacyKey='himanshu.dsa-desk.v1';
function readLegacy() {
  const raw=localStorage.getItem(legacyKey);
  const progress=raw ? JSON.parse(raw) : {done:[],saved:[],revision:{}};
  progress.notes={};
  for(let i=0;i<localStorage.length;i++){
    const k=localStorage.key(i), prefix=legacyKey+'.roadmap-note.';
    if(k.startsWith(prefix)) progress.notes[k.slice(prefix.length)]=localStorage.getItem(k);
  }
  return progress;
}
function exportLegacy() {
  const backup=readLegacy();
  if(!backup.done.length && !backup.saved.length && !Object.keys(backup.revision || {}).length && !Object.keys(backup.notes).length) {
    alert('No saved DSA Desk progress on this page. Open the original sheet in the browser you used to practice.');return;
  }
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:'application/json'}));
  link.download='dsa-progress.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}
el('exportOld').href='javascript:('+exportLegacy.toString().replace('const backup=readLegacy();',
  'const legacyKey='+JSON.stringify(legacyKey)+';const backup=('+readLegacy.toString()+')();')+')();void 0';
el('exportOld').onclick=e=>{e.preventDefault();el('accountMessage').textContent='Drag this link to your bookmarks, then click the bookmark on your original sheet.';};
async function importData(backup) {
  if(!canManage()) return;
  const message=el('accountMessage');
  const data=await api({action:'import',backup});
  state=unpack(data.progress);
  render();
  if(view==='roadmap') el('studyNote').value=state.notes[currentStep[0]] || '';
  message.textContent='Imported. Your account now has '+state.done.size+' completed and '+state.saved.size+' bookmarked.' + (data.skipped ? ' Skipped '+data.skipped+' retired question IDs.' : '');
  cloud.channel?.postMessage({saved:cloud.user.id});
}
el('importFile').onchange=async e=>{
  try {
    const file=e.target.files[0]; if(!file)return;
    if(file.size>1000000) throw new Error('Choose a backup smaller than 1 MB.');
    await importData(JSON.parse(await file.text()));
  } catch(error) { el('accountMessage').textContent=error.message; }
  finally {e.target.value='';}
};
el('importLocal').onclick=async()=>{
  try {await importData(readLegacy());} catch(error){el('accountMessage').textContent=error.message;}
};
el('manageAccount').onclick=()=>el('accountDialog').showModal();
el('closeAccount').onclick=()=>el('accountDialog').close();
el('reloadAuth').onclick=()=>location.reload();
async function boot() {
  try {
    const data=await api();
    cloud.user=data.user;cloud.googleId=data.googleClientId;cloud.nonce=data.nonce;
    if (cloud.user) {
      state=unpack(data.progress);
      await start();
      const label=cloud.user.name;
      el('profileName').textContent=label;
      el('profileInitial').textContent=label.charAt(0).toUpperCase();
      el('accountName').textContent=label;
      el('addPassword').hidden=cloud.user.hasPassword;
      el('googleLinkGroup').hidden=cloud.user.hasGoogle || !cloud.googleId;
      try {
        const old=readLegacy();
        el('importLocal').hidden=!(old.done.length || old.saved.length || Object.keys(old.revision || {}).length || Object.keys(old.notes).length);
      } catch {el('importLocal').hidden=true;}
      document.body.classList.add('signed-in');
      el('authPanel').hidden=true;
      showSync('Saved to account');
    } else {setMode('login');el('authForm').hidden=false;}
    googleButton();
  } catch(error) {el('authMessage').textContent=error.message;el('reloadAuth').hidden=false;}
}
boot();
