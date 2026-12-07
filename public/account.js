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
  return {loggedAt:data.loggedAt || {}, minutes:data.minutes || {}, done:new Set(data.done), saved:new Set(data.saved), revision:data.revision || {}, notes:data.notes || {}};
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
  const film=el('loginFilm'), panel=el('authPanel'), button=el('loginMotion');
  const preference=matchMedia('(prefers-reduced-motion: reduce)');
  function setMotion(on){
    panel.classList.toggle('moving',on);
    button.textContent=on?'Pause motion':'Play motion';
    button.setAttribute('aria-label',button.textContent);
    if(on){
      if(!film.hasAttribute('src')) film.src='/workspace-loop.mp4';
      film.play().catch(()=>{});
    } else film.pause();
  }
  button.onclick=()=>setMotion(!panel.classList.contains('moving'));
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
  const days=Array.from({length:7},(_,i)=>{
    const date=new Date();date.setDate(date.getDate()-6+i);
    const minutes=sum(timed.filter(p=>new Date(state.loggedAt[p.id]).toDateString()===date.toDateString()));
    return {label:date.toLocaleDateString(undefined,{weekday:'short'}),minutes};
  });
  const peak=Math.max(1,...days.map(d=>d.minutes));
  const points=days.map((day,i)=>({x:38+i*51,y:147-day.minutes/peak*105,...day}));
  const labels=points.map(p=>'<circle cx="'+p.x+'" cy="'+p.y+'" r="4" fill="#ff996b"/><text x="'+p.x+'" y="'+(p.y-10)+'">'+p.minutes+'</text><text x="'+p.x+'" y="175">'+p.label+'</text>').join('');
  const line='<svg class="timeLine" viewBox="0 0 382 188" role="img" aria-label="'+days.map(d=>d.label+' '+d.minutes+' minutes').join(', ')+'"><path d="M38 42H344 M38 95H344 M38 147H344" stroke="#424348"/><polyline fill="none" stroke="#ff996b" stroke-width="3" points="'+points.map(p=>p.x+','+p.y).join(' ')+'"/>'+labels+'</svg>';
  const pie=slices.length ? '<div class="difficultyPie" role="img" aria-label="Solved question distribution by difficulty" style="background:conic-gradient('+slices.join(',')+')"></div>' : '<div class="emptyPie">No solves yet</div>';
  el('analytics').innerHTML='<div class="dashMetrics">'+metric('Questions solved',solved.length+' / '+catalog.length)+metric('Logged solve time',total+' min')+metric('Solving speed',total?(timed.length*60/total).toFixed(1)+' / hr':'&mdash;')+'</div><div class="dashGrid"><section><h2>Daily solve time</h2><p>Minutes logged · Last 7 days</p>'+line+'</section><section><h2>Solved by difficulty</h2>'+pie+rows+'</section></div>';
}
function syncDashboard() {
  const open=location.hash==='#profile';
  el('dashboard').hidden=!open;
  el('practiceContent').hidden=open;
  if(open){drawDashboard();el('crumb').textContent='Profile';}
  else {render();}
}
function showProfile(){location.hash='profile';}
window.addEventListener('hashchange',()=>{if(cloud.user?.name) syncDashboard();});
document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>{
  if(location.hash==='#profile') location.hash='';
}));
el('manageAccount').onclick=showProfile;
el('openProfile').onclick=showProfile;
el('nameDialog').oncancel=e=>e.preventDefault();
el('nameForm').onsubmit=async e=>{
  e.preventDefault();
  try {await api({action:'profile',name:el('displayName').value});location.reload();}
  catch(error){el('nameMessage').textContent=error.message;}
};
let timingId;
function askMinutes(id){
  timingId=id;
  el('minutesInput').value=state.minutes[id] || '';
  el('timeDialog').showModal();
}
el('skipTime').onclick=()=>el('timeDialog').close();
el('timeForm').onsubmit=e=>{
  e.preventDefault();
  const minutes=Number(el('minutesInput').value);
  state.minutes[timingId]=minutes;
  queueChange('minutes',timingId,minutes);
  el('timeDialog').close();
};

el('reloadAuth').onclick=()=>location.reload();
async function boot() {
  try {
    const data=await api();
    cloud.user=data.user;cloud.googleId=data.googleClientId;cloud.nonce=data.nonce;
    if (cloud.user) {
      if (!cloud.user.name) {el("authPanel").hidden=true;el("nameDialog").showModal();return;}
      state=unpack(data.progress);
      await start();
      const label=cloud.user.name;
      el('sheetOwner').textContent=label+"'s";
      document.title=label+"'s A2Z DSA Sheet";
      el('profileName').textContent=label;
      el('profileInitial').textContent=label.charAt(0).toUpperCase();
      el('accountName').textContent=label;
      syncDashboard();
      try {
        const old=readLegacy();
        el('importLocal').hidden=!(old.done.length || old.saved.length || Object.keys(old.revision || {}).length || Object.keys(old.notes).length);
      } catch {el('importLocal').hidden=true;}
      document.body.classList.add('signed-in');
      el('authPanel').hidden=true;
      showSync('Saved to account');
    } else {startLoginMotion();googleButton();}
  } catch(error) {el('authMessage').textContent=error.message;el('reloadAuth').hidden=false;}
}
boot();
