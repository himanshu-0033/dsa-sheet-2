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
  return {completedAt:data.completedAt || {}, minutes:data.minutes || {}, done:new Set(data.done), saved:new Set(data.saved), revision:data.revision || {}, notes:data.notes || {}};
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
    if(location.hash==='#profile') drawDashboard();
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
    if(location.hash==='#profile') drawDashboard();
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
el('logout').onclick=async()=>{
  if(canManage()) await authenticate({action:'logout'},el('accountMessage'));
};
let creatingAccount=true;
el('switchMode').onclick=()=>{
  creatingAccount=!creatingAccount;
  el('signupName').hidden=!creatingAccount;
  el('newName').required=creatingAccount;
  el('deskPassword').autocomplete=creatingAccount?'new-password':'current-password';
  el('deskPassword').value='';
  el('authHeading').textContent=creatingAccount?'Create your account':'Welcome back';
  el('submitCredentials').textContent=creatingAccount?'Create account →':'Sign in →';
  el('switchHint').textContent=creatingAccount?'Already have an account?':'New to DSA Desk?';
  el('switchMode').textContent=creatingAccount?'Sign in':'Create account';
  el('authMessage').textContent='';
};
el('credentials').onsubmit=async event=>{
  event.preventDefault();
  el('submitCredentials').disabled=true;
  el('switchMode').disabled=true;
  try {
    await authenticate({action:creatingAccount?'register':'login',loginId:el('deskId').value,
      name:el('newName').value,password:el('deskPassword').value},el('authMessage'));
  } finally {el('submitCredentials').disabled=false;el('switchMode').disabled=false;}
};
function startLoginMotion(){
  const film=el('loginFilm'), panel=el('authPanel');
  const preference=matchMedia('(prefers-reduced-motion: reduce)');
  function setMotion(on){
    panel.classList.toggle('moving',on);
    if(on){
      if(!film.hasAttribute('src')) film.src='/workspace-loop.mp4';
      film.play().catch(()=>{});
    } else film.pause();
  }
  preference.onchange=()=>setMotion(!preference.matches);
  setMotion(!preference.matches);
}
function googleButton() {
  const place=el('googleSign');
  if (!cloud.googleId) {
    el('authMessage').textContent='Google sign-in is not configured yet.';
    return;
  }
  const script=document.createElement('script');
  script.src='https://accounts.google.com/gsi/client';
  script.onload=()=>{
    google.accounts.id.initialize({client_id:cloud.googleId,nonce:cloud.nonce,auto_select:false,
      callback:res=>authenticate({action:'google',credential:res.credential},el('authMessage'))});
    let previousWidth=0;
    const sizeButton=()=>{
      const width=Math.floor(place.clientWidth);
      if(!width || width===previousWidth) return;
      previousWidth=width;
      place.replaceChildren();
      google.accounts.id.renderButton(place,{theme:'filled_black',size:'large',text:'continue_with',width});
    };
    sizeButton();
    new ResizeObserver(sizeButton).observe(place);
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
function drawDashboard() {
  const solved=catalog.filter(p=>state.done.has(p.id));
  const timed=solved.filter(p=>state.minutes[p.id]>0);
  const sum=items=>items.reduce((n,p)=>n+state.minutes[p.id],0);
  const total=sum(timed);
  const metric=(label,value)=>'<div><small>'+label+'</small><strong>'+value+'</strong></div>';
  const colors={Basic:"#72d7bc",Easy:"#78aafa",Medium:"#ffc069",Hard:"#e68aa9"};
  const slices=[];
  let cumulative=0;
  const rows=Object.entries(difficultyStars).map(([level,stars])=>{
    const count=solved.filter(p=>p.difficulty===level).length;
    const available=catalog.filter(p=>p.difficulty===level).length;
    const samples=timed.filter(p=>p.difficulty===level);
    const average=samples.length ? (sum(samples)/samples.length).toFixed(1)+' min average' : 'No timed solves';
    if(count){
      const start=cumulative;
      cumulative+=100*count/solved.length;
      slices.push(colors[level]+' '+start+'% '+cumulative+'%');
    }
    return '<div class="statrow"><strong><i class="legendDot" style="background:'+colors[level]+'"></i>'+level+' '+ '&#9733;'.repeat(stars)+'</strong><span>'+count+' / '+available+'</span><small>'+average+'</small></div>';
  }).join('');
  const days=Array.from({length:7},(_,index)=>{
    const date=new Date();
    date.setDate(date.getDate()-6+index);
    const count=solved.filter(p=>new Date(state.completedAt[p.id]).toDateString()===date.toDateString()).length;
    return {label:date.toLocaleDateString(undefined,{weekday:'short'}),count};
  });
  const peak=Math.max(1,...days.map(day=>day.count));
  const points=days.map((day,i)=>({...day,x:30+i*52,y:142-105*day.count/peak}));
  const labels=points.map(p=>'<circle cx="'+p.x+'" cy="'+p.y+'" r="4" fill="#ff996b"/><text x="'+p.x+'" y="'+(p.y-10)+'">'+p.count+'</text><text x="'+p.x+'" y="170">'+p.label+'</text>').join('');
  const chart='<svg class="solveTrend" viewBox="0 0 372 184" role="img" aria-label="'+days.map(d=>d.label+' '+d.count+' solved').join(', ')+'"><path d="M30 37H342 M30 90H342 M30 142H342" stroke="#424348"/><polyline fill="none" stroke="#ff996b" stroke-width="3" points="'+points.map(p=>p.x+','+p.y).join(' ')+'"/>'+labels+'</svg>';
  const pie=slices.length ? '<div class="difficultyPie" role="img" aria-label="Solved question distribution by difficulty" style="background:conic-gradient('+slices.join(',')+')"></div>' : '<div class="emptyPie">No solves yet</div>';
  el('analytics').innerHTML='<div class="dashMetrics">'+metric('Questions solved',solved.length+' / '+catalog.length)+metric('Logged solve time',total+' min')+metric('Solving speed',total?(timed.length*60/total).toFixed(1)+' / hr':'&mdash;')+'</div><div class="dashGrid"><section><h2>Daily solves</h2><p>Questions completed in the last 7 days</p>'+chart+'</section><section><h2>Solved by difficulty</h2>'+pie+rows+'</section></div>';
}
function syncDashboard() {
  const open=location.hash==='#profile';
  el('dashboard').hidden=!open;
  el('practiceContent').hidden=open;
  if(open){drawDashboard();el('crumb').textContent='Profile';}
  else {render();}
}
function showProfile(){location.hash='profile';}
window.addEventListener('hashchange',()=>{if(cloud.user) syncDashboard();});
document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>{
  if(location.hash==='#profile') location.hash='';
}));
el('manageAccount').onclick=showProfile;
el('openProfile').onclick=showProfile;
el('reloadAuth').onclick=()=>location.reload();
function renderIdentity() {
  const label=cloud.user.name || cloud.user.email;
  el('sheetOwner').textContent=cloud.user.name ? label+"'s" : "Your";
  document.title=el('sheetOwner').textContent+" A2Z DSA Sheet";
  el('profileName').textContent=label;
  el('profileInitial').textContent=label.charAt(0).toUpperCase();
  el('accountName').textContent=label;
}
function renderPhoto() {
  const photo=cloud.user.photo;
  for (const id of ['sheetPhoto','sidebarPhoto']) {
    const img=el(id);
    if (photo) img.src=photo;
    img.hidden=!photo;
  }
  el('profileInitial').hidden=Boolean(photo);
  el('choosePhoto').textContent=photo?'Change photo':'Upload photo';
}
el('choosePhoto').onclick=()=>el('photoFile').click();
el('photoFile').onchange=async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if (!file) return;
  const status=el('photoStatus');
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>10*1024*1024) {
    status.textContent='Choose a JPG, PNG or WebP image up to 10 MB.';
    return;
  }
  el('choosePhoto').disabled=true;
  status.textContent='Saving photo...';
  const url=URL.createObjectURL(file);
  try {
    const image=new Image();
    image.src=url;
    await image.decode().catch(()=>{throw new Error('This image could not be opened.');});
    const side=Math.min(image.naturalWidth,image.naturalHeight);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=96;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,96,96);
    const bytes=ctx.getImageData(0,0,96,96).data;
    const result=await api({action:'photo',pixels:btoa(String.fromCharCode(...bytes))});
    cloud.user.photo=result.photo;
    renderPhoto();
    status.textContent='Profile photo saved.';
  } catch(error) {
    status.textContent=error.message;
  } finally {
    URL.revokeObjectURL(url);
    el('choosePhoto').disabled=false;
  }
};
function toggleNameEditor(open) {
  el('renameForm').hidden=!open;
  el('editName').setAttribute('aria-expanded', String(open));
  if (open) {
    el('profileInput').value=cloud.user.name || '';
    el('profileInput').focus();
  } else el('editName').focus();
}
el('editName').onclick=()=>{
  el('renameStatus').textContent='';
  toggleNameEditor(el('renameForm').hidden);
};
el('cancelName').onclick=()=>toggleNameEditor(false);
el('renameForm').onsubmit=async event=>{
  event.preventDefault();
  const controls=[el('profileInput'),el('saveName'),el('cancelName'),el('editName')];
  const name=el('profileInput').value.trim();
  controls.forEach(control=>control.disabled=true);
  try {
    const result=await api({action:'rename',name});
    cloud.user.name=result.name;
    renderIdentity();
    el('renameStatus').textContent='Name saved.';
  } catch(error) {
    el('renameStatus').textContent=error.message;
    return;
  } finally { controls.forEach(control=>control.disabled=false); }
  toggleNameEditor(false);
};
async function boot() {
  try {
    const data=await api();
    cloud.user=data.user;cloud.googleId=data.googleClientId;cloud.nonce=data.nonce;
    if (cloud.user) {
      state=unpack(data.progress);
      await start();
      renderIdentity();
      renderPhoto();
      syncDashboard();
      try {
        const old=readLegacy();
        el('importLocal').hidden=!(old.done.length || old.saved.length || Object.keys(old.revision || {}).length || Object.keys(old.notes).length);
      } catch {el('importLocal').hidden=true;}
      document.body.classList.add('signed-in');
      el('authPanel').hidden=true;
      showSync('Saved to account');
    } else {
      el('authPanel').hidden=false;
      startLoginMotion();
      googleButton();
    }
    el('sessionLoading').hidden=true;
  } catch(error) {
    el('authPanel').hidden=true;
    el('sessionStatus').textContent=error.message;
    el('reloadAuth').hidden=false;
  }
}
boot();
