import {createHash} from 'node:crypto';
import {dueWhatsappRollcalls} from './rollcall-tools.mjs';

const units={amavale:'Amavale','vale-do-carangola':'Vale do Carangola',valparaiso:'Valparaíso'};
const digest=(...values)=>createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0,24);
const phone=value=>{
 const digits=String(value||'').replace(/\D/g,'');
 const full=digits.length===11?'55'+digits:digits;
 return /^55[1-9]\d9\d{8}$/.test(full)?'+'+full:'';
};
const validDay=day=>/^20\d\d-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().startsWith(day);
export const template='ltpc_chamada_pendente_equipe';

// Separate opt-in and history for roll calls only. A monitor may receive a reminder
// without having a login. No grant here confers any access to the portal.
export function rollcallInbox({db,get,all,run,tx,audit,env,rollcalls}){
 db.exec(`CREATE TABLE IF NOT EXISTS ycloud_rollcall_config(
    id INTEGER PRIMARY KEY CHECK(id=1),sender TEXT NOT NULL,grants TEXT NOT NULL,updated_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS ycloud_rollcall_history(
    ref TEXT PRIMARY KEY,issue_id TEXT NOT NULL,person TEXT NOT NULL,destination TEXT NOT NULL,
    state TEXT NOT NULL,claimed_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
    UNIQUE(issue_id,person),UNIQUE(issue_id,destination));`);
 const config=()=>get('SELECT * FROM ycloud_rollcall_config WHERE id=1');
 const settings=()=>get('SELECT * FROM whatsapp_settings WHERE id=1');
 const routed=()=>!!config();
 function staff(){
  const teachers=all(`SELECT 'teacher' role,u.unit,t.user_id id,m.user_id,t.phone,t.name,
   m.active,m.role account,t.status,t.test_access,o.phone opted_phone,o.accepted
   FROM teacher_profiles t JOIN teacher_units u USING(user_id) JOIN members m USING(user_id)
   LEFT JOIN whatsapp_optins o USING(user_id) WHERE m.role='teacher' AND m.active=1`);
  const monitors=all(`SELECT 'monitor' role,u.unit,p.id,m.user_id,p.phone,p.name,m.role account,
   a.since_day,o.phone opted_phone,o.accepted
   FROM monitors p JOIN monitor_units u ON u.monitor_id=p.id
   LEFT JOIN monitor_access a ON a.monitor_id=p.id
   LEFT JOIN members m ON lower(m.email)=lower(p.email) AND p.email<>''
   LEFT JOIN whatsapp_optins o ON o.user_id=m.user_id
   WHERE p.active=1 AND (m.user_id IS NULL OR (m.active=1 AND m.role IN ('monitor','teacher')))
   AND (a.user_id IS NULL OR (m.user_id=a.user_id AND m.role='monitor'))`);
  return [...teachers,...monitors].flatMap(m=>{
   const to=phone(m.phone);
   if(!Object.hasOwn(units,m.unit)||!to||m.accepted===0||m.accepted===1&&phone(m.opted_phone)!==to)return [];
   // Bind the approval to this person, unit, assignment, account and number.
   const ref=digest(m.role,m.unit,m.id,m.user_id,m.name,to);
   return [{...m,to,ref,person:m.user_id||'monitor:'+m.id}];
  });
 }
 const ready=(s,c)=>!!(c&&s?.enabled&&phone(s.phone)&&c.sender===s.phone&&s.phone===env.WHATSAPP_SENDER_PHONE);
 function configure(selection){
  return tx(()=>{
   const s=settings();
   if(!ready(s,{sender:s?.phone})||!selection.length)throw Error('Confira remetente e autorizações.');
   const current=staff(),grants={};
   for(const arg of selection){
    const [ref,start,...other]=arg.split(':');
    if(other.length||!current.some(m=>m.ref===ref)||!validDay(start)||Object.hasOwn(grants,ref))throw Error('Autorização ou data inválida.');
    grants[ref]=start;
   }
   const data=JSON.stringify(grants);
   if(config()?.grants===data&&config().sender===s.phone)return 'unchanged';
   run('INSERT OR REPLACE INTO ycloud_rollcall_config VALUES(1,?,?,?)',s.phone,data,Date.now());
   audit('system','whatsapp.rollcall.ycloud.direct_consent:'+selection.length);
   return 'configured';
  });
 }
 function queue(clock){
  const c=config();
  if(!ready(settings(),c))return [];
  const grants=JSON.parse(c.grants),allowed=staff().filter(m=>Object.hasOwn(grants,m.ref));
  rollcalls.rollcallReconcile(clock);
  const start=get("SELECT value FROM attendance_monitor_settings WHERE key='teacher_start_day'").value;
  const items=[];
  for(const i of dueWhatsappRollcalls(get,all,clock)){
   const assigned=JSON.parse(i.teachers),seen=new Set();
   for(const m of allowed){
    if(m.unit!==i.unit||i.day<grants[m.ref]||i.day<(m.since_day||''))continue;
    if(m.role==='teacher'&&(i.day<start||!assigned.some(t=>t.user_id===m.user_id)))continue;
    if(seen.has(m.to))continue;
    const destination=digest(m.to);
    if(get("SELECT 1 FROM whatsapp_notices WHERE kind='rollcall' AND issue_id=? AND (user_id=? OR phone=?)",i.id,m.person,m.to)||
       get('SELECT 1 FROM ycloud_rollcall_history WHERE issue_id=? AND (person=? OR destination=?)',i.id,m.person,destination))continue;
    const params=[units[i.unit],i.label,i.day.split('-').reverse().join('/')+' das '+i.start_time+' às '+i.end_time+' (Brasília)'];
    const ref=digest(c.sender,i.id,m.ref,params);
    items.push({ref,issue:i.id,person:m.person,destination,to:m.to,params});
    seen.add(m.to);
   }
  }
  return items;
 }
 function finish(ref,state){
  return tx(()=>{
   const old=get('SELECT state FROM ycloud_rollcall_history WHERE ref=?',ref)?.state;
   const next={claimed:['sent','delivered','read','review','failed'],review:['sent','delivered','read','failed'],sent:['delivered','read','failed'],delivered:['read']};
   if(!old||!next[old]?.includes(state))throw Error('Resultado inválido ou já registrado.');
   run('UPDATE ycloud_rollcall_history SET state=?,updated_at=? WHERE ref=?',state,Date.now(),ref);
   audit('system','whatsapp.rollcall.ycloud.'+state+':'+ref);
   return state;
  });
 }
 return {
  routed,configure,finish,
  roster:()=>staff().map(({ref,unit,role,name,to,accepted})=>({ref,unit,role,name,to,existing:accepted===1})),
  status(){
   const c=config(),grants=JSON.parse(c?.grants||'{}'),eligible=staff().filter(m=>Object.hasOwn(grants,m.ref));
   return {routed:routed(),enabled:ready(settings(),c),template,configured:Object.keys(grants).length,
    matched:eligible.length,units:eligible.map(m=>[m.unit,m.role,grants[m.ref]]),
    history:all('SELECT state,count(*) total FROM ycloud_rollcall_history GROUP BY state')};
  },
  list:(clock=new Date())=>tx(()=>queue(clock).map(({ref})=>ref)),
  show:(ref,clock=new Date())=>tx(()=>{
   const item=queue(clock).find(x=>x.ref===ref);
   return item?{ref,sender:config().sender,to:item.to,template,params:item.params}:null;
  }),
  claim:(ref,clock=new Date())=>tx(()=>{
   const item=queue(clock).find(x=>x.ref===ref);
   if(!item)return 'blocked';
   run("INSERT INTO ycloud_rollcall_history VALUES(?,?,?,?,'claimed',?,?)",ref,item.issue,item.person,item.destination,+clock,+clock);
   audit('system','whatsapp.rollcall.ycloud.claimed:'+ref);
   return 'reserved';
  })
 };
}
