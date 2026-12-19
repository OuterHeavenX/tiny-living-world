import { createRoom, catalog } from './room.js';

const activities = {
  Sleep: [100,'energy',58], Cook: [20,'hunger',60,'Cooking'], Shower: [12,'hygiene',75],
  Toilet: [5,'bladder',90], Read: [20,'fun',40,'Charisma'], Paint: [35,'fun',45,'Painting'],
  Exercise: [25,'fun',30,'Fitness'], Garden: [30,'fun',24,'Gardening'], Repair: [25,'fun',15,'Handiness'],
  Work: [135,null,0,'Business'], Chat: [12,'social',28,'Charisma'], Flirt: [15,'social',25,'Charisma'],
  Date: [40,'fun',45], Propose: [10,'social',35], Separate: [5], Visit: [0], Leave: [0], Walk: [0],
  Play: [15,'fun',30], Care: [20,'social',20], Relax: [15,'fun',22], Celebrate: [35,'fun',60]
};
const extras = ['hygiene','fun','bladder'];
const $ = id => document.getElementById(id);
function button(text, fn, title = text) {
  const b = document.createElement('button');
  b.textContent = text; b.onclick = fn; b.title = title; return b;
}
function line(text) {
  const d = document.createElement('div'); d.textContent = text; return d;
}
export function createLive({ THREE, scene, looks, getSociety, residents, route, stop, toast, focus, inspect, syncPopulation, ambitions, dress }) {
  const room = createRoom(THREE);
  const season = () => ['Spring','Summer','Autumn','Winter'][Math.floor((S().day-1)/14)%4];
  const climate = () => (S().day*7+3)%11<4 ? (season()==='Winter'?'Snow':'Rain') : 'Clear';
  const holiday = () => S().day%14===0;
  const precipitation = new THREE.Group();
  // Weather is visual only. Three.js raycasts even through hidden groups.
  precipitation.raycast = () => false;
  scene.add(precipitation);
  const particles = new Float32Array(900*3);
  for (let i=0;i<particles.length;i+=3) {
    particles[i]=Math.random()*64-32; particles[i+1]=Math.random()*20; particles[i+2]=Math.random()*64-32;
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(particles,3));
  const flakes=new THREE.Points(geo,new THREE.PointsMaterial({size:.16,color:0xffffff,transparent:true,opacity:.85}));
  const drops=new THREE.InstancedMesh(new THREE.BoxGeometry(.024,.56,.024),new THREE.MeshBasicMaterial({color:0xa7d9ed,transparent:true,opacity:.6}),900);
  const matrix=new THREE.Matrix4();
  for(let i=0;i<900;i++) drops.setMatrixAt(i,matrix.makeTranslation(...particles.subarray(i*3,i*3+3)));
  for(const obj of [flakes,drops]) {
    const above=obj.clone();above.position.y=20;obj.add(above);precipitation.add(obj);
  }
  function weather(started,t) {
    precipitation.visible=!!(started && data()?.enabled && climate()!=='Clear');
    if (!precipitation.visible) return;
    flakes.visible=climate()==='Snow'; drops.visible=!flakes.visible;
    precipitation.position.y=-(t*(flakes.visible?1.3:16)%20);
    precipitation.position.x=flakes.visible?Math.sin(t)*.6:0;
  }
  const S = getSociety, data = () => S().s.life;
  const actor = () => residents.find(r => r.pid === data()?.actor);
  const person = r => S().s.people[r.pid];
  const profile = p => data().profiles[p.id] ??= { hygiene:80, fun:70, bladder:85, skills:{}, kids:[] };
  const panel = $('livePanel'), menu = $('liveMenu');
  let current, tracking = false, tab = '', tool = '', floor = 0, target, destination;
  function release(keep = null) {
    for (const r of residents) {
      const p = person(r);
      if (!p.decision?.manual) continue;
      p.decision = null; r.decSeq = -1; stop(r); if (r !== keep) S().decide(p);
    }
    current = null;
  }
  function reset() {
    current = null; tracking = false; floor = 0; tool = tab = ''; room.hide();
    const d = data();
    if (d && (!Array.isArray(d.queue) || !d.profiles || !d.rooms || !actor())) delete S().s.life;
    if (data()) {
      d.queue = d.queue.filter(a => a && Object.hasOwn(activities,a.kind) && S().s.plots[a.plot] &&
        (!a.other || S().s.people[a.other]) && (a.kind !== 'Walk' || [a.x,a.z].every(v => Number.isFinite(v) && Math.abs(v)<31))).slice(0,6);
      for (const r of residents) {
        const f = d.profiles[r.pid];
        if (f && (!Array.isArray(f.kids) || !f.skills || typeof f.skills!=='object')) delete d.profiles[r.pid];
        dress(r,d.profiles[r.pid]?.look);
      }
      if (d.enabled) { tracking=true; tick(0); }
    } else for (const r of residents) dress(r);
    refresh();
  }
  function switchTo(r) {
    release(r);
    const d = S().s.life ??= {profiles:{}, rooms:{}, queue:[]};
    d.enabled = true; d.actor = r.pid; d.auto = false; d.queue = [];
    floor = 0; tool = tab = ''; tracking = true; focus(r); room.hide();
    tick(0); refresh();
  }
  $('liveBtn').onclick = () => {
    if (data()?.enabled) {
      release(); data().enabled = false; data().queue = []; room.hide(); tracking = false; refresh();
    } else { switchTo(actor() || residents[0]); toast('Tap the ground to walk or choose an activity'); }
  };
  function add(kind, plot = person(actor()).home, other, point) {
    const d = data();
    if (d.queue.length >= 6) return toast('Queue full · tap an action to cancel');
    if (!S().s.plots[plot]) return toast('No destination available');
    if (!point && plot===person(actor()).home) {
      const items=Object.entries(home(plot).tiles);
      const match=items.find(([,item])=>catalog[item]?.action===kind);
      if(match) point={cell:Number(match[0]),level:floor};
    }
    d.queue.push({kind,plot,other,...point});
    tab = tool = ''; tick(0); refresh();
  }
  function manual(r, a) {
    const p = person(r);
    p.decision = {manual:true,seq:-2,kind:'live',label:a?.kind || 'Free time',reason:'Player control',
      plot:a?.plot || p.loc.plot || p.home, since:S().s.abs, until:S().s.abs+60, arriveAt:Number.MAX_SAFE_INTEGER, applied:true};
    r.decSeq = -2; r.state = p.decision.label; stop(r);
    if (a) {
      p.loc.arrived = false;
      route(r,a);
    }
  }
  function finish(a,p,q) {
    const s = S(), f = profile(p), [_,need,gain,skill] = activities[a.kind];
    if (a.kind === 'Cook') {
      if (s.cash(p.id)<6) return toast('Groceries cost $6');
      s.transfer(p.id,'outside',6,'groceries');
    }
    if (a.kind==='Celebrate') {
      p.happiness=Math.min(100,p.happiness+15);
      s.record('community.holiday',{who:[p.id],plot:a.plot,text:p.name+' celebrated the '+season()+' festival in the park.',imp:2});
    }
    if (a.kind==='Garden' && climate()==='Rain') f.hygiene=Math.max(0,f.hygiene-12);
    if (need) {
      const obj = extras.includes(need) ? f : p.needs;
      obj[need] = Math.min(100,obj[need]+gain);
    }
    if (skill) {
      const xp = f.skills[skill] = (f.skills[skill] || 0)+1;
      if (xp%3 === 0) toast(skill+' reached level '+(1+xp/3));
      if (['Paint','Garden','Repair','Work'].includes(a.kind)) {
        const amount = 5+Math.floor(xp/3)*3+(f.fun>85?3:0);
        s.transfer('outside',p.id,amount,skill+' earnings');
        if (a.kind==='Work' && xp%3===0) {
          s.career(p,'Earned a level '+(1+xp/3)+' work bonus');
          if (p.job && p.job.role!=='Owner' && p.job.employer?.startsWith('B') && [3,9].includes(xp)) {
            p.job.role=(xp===3?'Senior ':'Lead ')+p.job.role.replace(/^Senior /,'');
            p.occupation=p.job.role;s.career(p,'Promoted to '+p.job.role);
          }
        }
      }
    }
    if (a.kind==='Cook') p.needs.hunger=Math.min(100,p.needs.hunger+Math.floor(f.skills.Cooking/3)*5);
    if (a.kind==='Exercise') p.stress=Math.max(0,p.stress-10-Math.floor(f.skills.Fitness/3));
    if (a.kind==='Care' || a.kind==='Play') {
      f.lastCare=s.day;
      s.memo(p,{text:a.kind==='Play'?'Played with '+f.pet:'Spent the afternoon with family',plot:p.home,sig:.45,src:'self'});
    }
    if (!q) return;
    if (a.kind==='Flirt' && p.partner && p.partner!==q.id) {
      const partner=s.person(p.partner);
      partner.happiness=Math.max(0,partner.happiness-12);
      profile(partner).emotion={label:'Jealous',until:s.s.abs+240};
      s.rel(partner.id,p.id).af=Math.max(0,s.rel(partner.id,p.id).af-.18);
      s.memo(partner,{text:'Felt jealous of '+q.name,who:[p.id,q.id],plot:a.plot,sig:.7,src:'witnessed'});
    }
    const rel = s.rel(p.id,q.id);
    if (a.kind==='Separate') {
      if (p.partner===q.id) { f.emotion={label:'Sad',until:s.s.abs+360}; s.breakUp(p,q,a.plot); delete f.spouse; delete profile(q).spouse; }
      return;
    }
    s.interact(p,q,a.plot,true);
    for (const [x,y] of [[p,q],[q,p]]) {
      const b = s.rel(x.id,y.id); b.f = Math.min(1,b.f+.09);
      if (a.kind==='Flirt' || a.kind==='Date') b.af = Math.min(1,b.af+.22);
    }
    if (a.kind==='Date' && p.partner!==q.id) {
      if (p.partner || q.partner || rel.f<.25) {
        f.emotion={label:'Embarrassed',until:s.s.abs+120};
        p.stress=Math.min(100,p.stress+6);
        return toast('Build a friendship with a single resident first');
      }
      s.startDating(p,q,a.plot);
    }
    if (a.kind==='Propose') {
      if (p.partner!==q.id || rel.af<.55) return toast('Spend more time dating first');
      f.spouse=q.id; profile(q).spouse=p.id;
      f.emotion=profile(q).emotion={label:'Happy',until:s.s.abs+720};
      s.record('social.wedding',{who:[p.id,q.id],plot:a.plot,text:p.name+' and '+q.name+' got married!',imp:5});
      toast('Just married!');
    }
  }
  function tick(dt) {
    const d = data(); if (!d?.enabled) return;
    S().liveControl = true;
    const r = actor(), p = person(r), f = profile(p), a = d.queue[0];
    for (const k of extras) f[k] = Math.max(0,f[k]-dt*(k==='bladder'?.055:.026));
    if (f.spouse && p.partner!==f.spouse) delete f.spouse;
    if (!a) {
      if (d.auto && Math.min(f.hygiene,f.fun,f.bladder)<20) {
        add(f.bladder<20?'Toilet':f.hygiene<20?'Shower':'Read');return;
      }
      if (d.auto) { if (p.decision?.manual) release(); }
      else if (!p.decision?.manual) manual(r);
      return;
    }
    const friend = residents.find(x => x.pid===a.other);
    const group = friend ? [r,friend] : [r];
    if (current!==a) {
      release(r); current=a;
      if (a.kind==='Work' && (!S().isOpen(S().s.businesses[p.job?.employer]) || S().s.businesses[p.job.employer].plot!==a.plot)) {
        toast('Your workplace is closed'); d.queue.shift(); current=null; refresh(); return;
      }
      for (const x of group) manual(x,a);
    }
    if (group.some(x => x.path.length)) return;
    if (['Play','Care'].includes(a.kind) && a.left==null && !tab) { tab='Home';renderMenu(); }
    if (a.cell!=null && a.level!=null && a.plot===p.home && a.left==null) {
      floor=a.level; room.invalidate();
      if (!tab) {tab='Home';renderMenu();}
    }
    if (a.cell!=null && a.plot===p.home) { f.cell=a.cell; f.floor=a.level; }
    for (const x of group) {
      const z = person(x);
      if (!z.decision?.manual) { current=null; return; }
      z.loc = a.kind==='Walk' ? {plot:null,arrived:false} : {plot:a.plot,arrived:true};
      if (a.kind==='Work') Object.assign(z.decision,{kind:'work',biz:p.job.employer});
      if (a.kind==='Sleep') z.decision.kind='sleep';
    }
    if (friend) {
      for (const [x,y] of [[r,friend],[friend,r]]) {
        x.talkUntil=S().s.abs+1; x.talkWith=y; x.talkKind='chat';
        x.faceYaw=Math.atan2(y.pos.x-x.pos.x,y.pos.z-x.pos.z);
      }
    }
    a.left = (a.left ?? activities[a.kind][0])-dt;
    if (a.left>0) return;
    finish(a,p,friend && person(friend)); d.queue.shift(); room.invalidate();
    const indoors = r.inside>=0;
    release(d.auto && !d.queue.length ? null : r);
    if (!d.auto && !d.queue.length) manual(r);
    if (indoors && !d.queue.length && !d.auto && !tab) {
      if (a.plot===p.home) tab='Home';
      else if (a.kind==='Visit') {destination=a.plot;tab='Inside';}
    }
    refresh();
  }
  function show(name) {
    tab = tab===name ? '' : name; tool=''; target=null; renderMenu();
  }
  const businessRoom={tiles:{0:'Plant',1:'Desk',2:'Desk',3:'Plant',5:'Sofa',7:'Sofa',12:'Rug',15:'Easel'},rot:{},color:1};
  function home(plot) {
    const floors = data().rooms[plot] ??= {};
    return floors[floor] ??= {tiles:floor ? {} : {0:'Bed',2:'Shower',3:'Toilet',5:'Plant',7:'Stove',12:'Sofa',15:'Easel'},rot:{},color:0};
  }
  function furnish(i) {
    const p=person(actor()), plot=p.home, h=home(plot), item=h.tiles[i];
    if (!tool) {
      if (item && catalog[item]?.action) add(catalog[item].action,plot,null,{cell:i,level:floor});
      else toast('Choose Build to place furniture');
      return;
    }
    if (data().queue.some(a=>a.level===floor && a.cell===i && a.plot===plot)) return toast('Cancel the activity before editing this tile');
    if (tool==='Move') {
      if (target==null) { if (item) { target=i; toast('Choose an empty square'); } return; }
      if (item) return toast('Choose an empty square');
      h.tiles[i]=h.tiles[target]; h.rot[i]=h.rot[target]||0; delete h.tiles[target]; delete h.rot[target]; target=null;
    } else if (tool==='Rotate') { if (item) h.rot[i]=((h.rot[i]||0)+1)%4; }
    else if (tool==='Sell') {
      if (item) { S().transfer('outside',p.id,Math.floor(catalog[item].price/2),'furniture sale'); delete h.tiles[i]; delete h.rot[i]; }
    } else {
      if (item) return toast('Choose an empty square');
      const cost = catalog[tool].price;
      if (S().cash(p.id)<cost) return toast('Not enough money');
      S().transfer(p.id,'outside',cost,'home improvement'); h.tiles[i]=tool;
    }
    room.invalidate(); refresh();
  }
  function renderMenu() {
    menu.replaceChildren(); menu.hidden=!tab;
    if (!tab) return;
    const s=S(), r=actor(), p=person(r), f=profile(p);
    const opt=(label,fn)=>menu.append(button(label,fn));
    const say=t=>menu.append(line(t));
    if (tab==='Household') {
      for (const x of residents) opt(person(x).name+' · '+s.plotName(person(x).home),()=>switchTo(x));
      opt('Create resident',()=>show('Create'));
      opt('Open journal',()=>inspect(r));
    } else if (tab==='Create') {
      const name=document.createElement('input'); name.placeholder='First name'; name.maxLength=24; menu.append(name);
      function select(label,opts) {
        const sel=document.createElement('select'); sel.setAttribute('aria-label',label);
        for (const [id,title] of opts) sel.add(new Option(title,id));
        menu.append(sel); return sel;
      }
      const model=select('Outfit',[['Emma','Apron'],['Ethan','Hoodie']]);
      const address=select('Household',[...new Set(residents.map(x=>person(x).home))].map(id=>[id,s.plotName(id)]));
      const trait=select('Strongest trait',Object.keys(p.traits).map(k=>[k,'High '+k]));
      const ambition=select('Ambition',Object.entries(ambitions).reverse().map(([k,v])=>[k,v.label]));
      const job=select('Employment',[['','Job seeker'],...Object.values(s.s.businesses).filter(b=>b.hiring && s.isOperating(b)).map(b=>[b.id,b.name])]);
      opt('Move in',()=>{
        const newcomer=s.moveIn({name:name.value.trim(),home:address.value,model:model.value,trait:trait.value,ambition:ambition.value,employer:job.value});
        if(!newcomer) return toast('Choose a unique name using letters');
        syncPopulation();switchTo(residents.at(-1));show('Style');
      });
    } else if (tab==='Social') {
      for (const x of residents) if (x!==r) opt(person(x).name,()=>social(x));
    } else if (tab==='Meet') {
      const q=person(destination), b=s.rel(p.id,q.id);
      say(q.name+' · '+(f.spouse===q.id?'Married':p.partner===q.id?'Dating':b.status)+' · Friendship '+Math.round(b.f*100)+' · Affection '+Math.round(b.af*100));
      opt('Control '+q.name,()=>switchTo(destination));
      for (const k of s.related(p,q)?['Chat']:['Chat','Flirt','Date',...(p.partner===q.id?[...(f.spouse?[]:['Propose']), 'Separate']:[])])
        opt(k==='Separate' && f.spouse?'Divorce':k,()=>add(k,'P006',q.id));
    } else if (tab==='Place') {
      const id=destination;
      say(s.plotName(id)); opt('Visit',()=>add('Visit',id));
      if (id===p.home) opt('Home',()=>show('Home'));
      if (id===s.s.businesses[p.job?.employer]?.plot) opt('Work',()=>add('Work',id));
      opt('Exercise',()=>add('Exercise',id));
    } else if (tab==='Inside') {
      say(s.plotName(destination)+' · Tap a furnishing to use it');
      opt('Town view',()=>show('Inside'));
      opt('Leave building',()=>add('Leave',destination));
    } else if (tab==='Home' || tab==='Build') {
      const h=home(p.home);
      opt('Floor '+(floor+1)+' ⇅',()=>{floor=1-floor;target=null;renderMenu();});
      opt(tab==='Home'?'Build':'Use items',()=>show(tab==='Home'?'Build':'Home'));
      opt('Town view',()=>{tab=tool='';room.hide();renderMenu();});
      if (r.inside>=0) opt('Step outside',()=>add('Leave',p.home));
      if (tab==='Build') {
        if(!h.extended) opt('Expand $180',()=>{
          if(s.cash(p.id)<180) return toast('Not enough money');
          s.transfer(p.id,'outside',180,'room extension');h.extended=true;room.invalidate();refresh();
        });
        opt('New palette',()=>{h.color=(h.color+1)%3;room.invalidate();});
        for (const k of ['Move','Rotate','Sell',...Object.keys(catalog)])
          opt((tool===k?'✓ ':'')+k+(catalog[k]?' $'+catalog[k].price:''),()=>{tool=k;target=null;renderMenu();});
        say(tool?'Tap a square to '+tool.toLowerCase():'Select an item, then tap the floor');
      } else {
        say('Tap furniture or choose an activity');
        for (const k of ['Cook','Sleep','Shower','Toilet','Read','Paint','Repair','Exercise','Garden']) opt(k,()=>add(k,k==='Garden'?'P010':p.home));
      }
    } else if (tab==='Life') {
      say(p.occupation+' · Age '+p.age+' · '+(p.partner?s.nameOf(p.partner)+(f.spouse?' (spouse)':' (partner)'):'Single'));
      if (holiday()) opt('Celebrate in the park',()=>add('Celebrate','P006'));
      const job=s.s.businesses[p.job?.employer];
      if (job) opt('Work at '+job.name,()=>add('Work',job.plot));
      if (!p.job) for (const b of Object.values(s.s.businesses).filter(b=>b.hiring && s.isOperating(b)))
        opt('Apply at '+b.name,()=>{toast(s.applyForJob(p,b.id)?'Hired at '+b.name:'Application declined');renderMenu();});
      for (const k of ['Cooking','Gardening','Charisma','Fitness','Painting','Handiness','Business']) say(k+' '+(1+Math.floor((f.skills[k]||0)/3)));
      opt('Appearance',()=>show('Style'));
      opt('Family',()=>show('Family'));
    } else if (tab==='Family') {
      const children=Object.values(data().profiles).flatMap(v=>v.kids).filter(c=>c.parents.includes(p.id));
      if(p.parents?.length) say('Parents · '+p.parents.map(id=>s.nameOf(id)).join(' & '));
      for (const c of children) {
        const age=c.id?s.person(c.id).age:Math.floor((s.day-c.born)/56);
        say(c.name+' · Age '+age+' · '+c.parents.map(id=>s.nameOf(id)).join(' & '));
        if (!c.id) {
          say('Family trust · $'+(c.fund?s.cash(c.fund):0));
          opt('Save $50 for '+c.name,()=>{
            if(!s.fundChild(p,c)) return toast('You need $50 to deposit');
            refresh();
          });
        }
        if (c.id) opt('Play as '+c.name,()=>switchTo(residents.find(x=>x.pid===c.id)));
        else if (age>=18) opt('Move in '+c.name+' with a 15% gift from each parent',()=>{
          const child=s.welcomeChild(p,c);
          if(!child) return toast('This name is already taken');
          syncPopulation();switchTo(residents.at(-1));
        });
      }
      if (children.length) opt('Family time',()=>add('Care'));
      if (f.pet) opt('Play with '+f.pet,()=>add('Play'));
      for (const k of ['Child','Teen','Cat','Dog']) {
        if (['Cat','Dog'].includes(k) && f.pet) continue;
        opt('Adopt '+k,()=>{
          const name=prompt('Choose a name')?.trim().slice(0,24); if (!name) return;
          if (k==='Child'||k==='Teen') {
            if(!/^[\p{L}][\p{L} '-]{0,23}$/u.test(name) || s.byName(name) || Object.values(data().profiles).some(v=>v.kids.some(c=>c.name===name))) return toast('Choose a unique name using letters');
            f.kids.push({name,born:s.day-(k==='Teen'?17:0)*56,parents:[p.id,...(f.spouse?[f.spouse]:[])]}); }
          else f.pet=name+' ('+k+')';
          renderMenu();
        });
      }
    } else if (tab==='Style') {
      const look=f.look??={};
      for (const [k,values] of Object.entries({top:[0xe66a54,0x478891,0xffc657,0x9574cd],skin:[0xf6d4b8,0xb7794f,0x683e2b],style:['short','long','bob','bun','ponytail'],hairColor:[0x29221f,0xc98c52,0x984834,0xcacaca],scale:[.9,1,1.1]}))
        opt('Change '+k,()=>{look[k]=values[(values.indexOf(look[k])+1)%values.length];dress(r,look);room.invalidate();refresh();});
      opt('Reset look',()=>{delete f.look;dress(r);room.invalidate();refresh();});
    }
  }
  function social(x) { destination=x;tab='Meet';renderMenu(); }
  function refresh() {
    const d=data(), on=!!d?.enabled;
    document.body.classList.toggle('living',on); panel.hidden=!on;
    $('liveBtn').textContent=on?'Exit':'Live';
    if (!on) return;
    const p=person(actor()), f=profile(p);
    $('liveActions').replaceChildren(button(p.name,()=>show('Household')), ...['Home','Social','Life'].map(k=>button(k,()=>show(k))),
      button(d.auto?'Auto':'Manual',()=>{d.auto=!d.auto;tick(0);refresh();},'Toggle autonomy'),
      button(tracking?'◎':'○',()=>{tracking=!tracking;if(tracking)focus(actor());refresh();},'Follow resident'));
    const badge = document.createElement('span'), base=looks[actor().model], custom=f.look||{};
    const hex=n=>'#'+Number(n).toString(16).padStart(6,'0');
    badge.className='portrait'; badge.setAttribute('aria-hidden','true');
    badge.style.setProperty('--hair',hex(custom.hairColor??base.hair[1]));
    badge.style.setProperty('--skin',hex(custom.skin??base.skin));
    badge.style.setProperty('--shirt',hex(custom.top??base.top));
    $('liveActions').firstChild.prepend(badge);
    $('liveQueue').replaceChildren(...d.queue.map((a,i)=>button(a.kind+' ×',()=>{
      if (!i) { release(d.auto ? null : actor()); room.invalidate(); } d.queue.splice(i,1);tick(0);refresh();
    },'Cancel '+a.kind)));
    renderMenu(); status();
  }
  function status() {
    if (!data()?.enabled) return;
    const r=actor(),p=person(r),f=profile(p),a=data().queue[0];
    const needs={...p.needs,...Object.fromEntries(extras.map(k=>[k,f[k]]))};
    const low=Object.keys(needs).sort((x,y)=>needs[x]-needs[y])[0];
    const mood=f.emotion?.until>S().s.abs ? f.emotion.label :
      p.needs.social<20?'Lonely':needs[low]<25?'Low '+low:p.stress>80?'Angry':p.stress>60?'Stressed':
      p.happiness<40?'Sad':f.fun>85?'Inspired':p.partner?'In love':p.happiness>70?'Happy':'Content';
    const sky=season()+' '+(holiday()?'festival':climate());
    $('liveStatus').textContent=mood+' · $'+Math.floor(S().cash(p.id))+' · '+sky+' · '+(a?(r.path.length?(a.kind==='Walk'?'Walking':'Walking to '+S().plotName(a.plot)):a.kind+' '+Math.ceil(a.left??activities[a.kind][0])+'m'):r.state);
    $('liveNeeds').replaceChildren(...Object.entries(needs).map(([k,v])=>{
      const n=line((k==='hunger'?'food':k)+' '+Math.round(v));
      n.style.setProperty('--level',Math.round(v)+'%'); n.style.setProperty('--fill',v<25?'#ff977e':'#8de4bd');return n;
    }));
  }
  return {reset,tick,status,weather, get active(){return !!data()?.enabled;}, get actor(){return this.active && actor();},
    get follow(){return tracking && this.actor;}, pan(){tracking=false;},
    pick(r,id,point,x,y) {
      if (room.visible) {
        const i=room.pick(x,y);
        if (i!=null && tab==='Inside') {
          const kind=catalog[businessRoom.tiles[i]]?.action;
          if(kind) add(kind,destination);
        } else if (i!=null) furnish(i);
        return;
      }
      if (r) return r===actor()?show('Household'):social(r);
      if (id) {destination=id;tab='Place';renderMenu();return;}
      if (point && Math.max(Math.abs(point.x),Math.abs(point.z))<31) add('Walk',person(actor()).loc.plot || person(actor()).home,null,{x:point.x,z:point.z});
      else toast('Choose a spot in town');
    },
    draw(renderer) {
      if (!this.active || !['Home','Build','Inside'].includes(tab)) {room.hide();return false;}
      const r=actor(),p=person(r);
      const inside=tab==='Inside', h=inside?businessRoom:home(p.home);
      const f=profile(p);
      room.draw(renderer,h,r.inside===S().s.plots[inside?destination:p.home].site?r:null,
        inside?null:(f.floor===floor?f:{...f,cell:null}),current?.kind,S().s.abs);
      return true;
    }
  };
}
