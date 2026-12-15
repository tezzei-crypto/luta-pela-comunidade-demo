import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createSqliteStore} from './portal-sqlite.mjs';
import {localDay} from './professional-tools.mjs';

const at=(day,time)=>new Date(day+'T'+time+':00-03:00');
async function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'inbox-')),sent=[];
 const env={PORTAL_DATA_DIR:root,PORTAL_SECRET:'only-for-test-'.repeat(4),BOOTSTRAP_ADMIN_EMAIL:'owner@example.test',
  WHATSAPP_ACCESS_TOKEN:'mock',WHATSAPP_TEMPLATE:'approved',WHATSAPP_LANGUAGE:'pt_BR',WHATSAPP_PHONE_NUMBER_ID:'123456',WHATSAPP_API_VERSION:'v99.0'};
 let inbox;
 const stores=[],open=()=>{
  const s=createSqliteStore(env,{onRollcallInbox:worker=>{inbox=worker},transport:async url=>{sent.push(url);return Response.json({})}});
  stores.push(s);return s;
 };
 const store=open(),db=new DatabaseSync(path.join(root,'portal.sqlite'));
 t.after(()=>{stores.forEach(s=>s.close());db.close();fs.rmSync(root,{recursive:true,force:true})});
 const day=localDay(),admin=(await store.members())[0].user_id,clock=at(day,'18:00');
 const s=await store.whatsappSettings(admin);
 env.WHATSAPP_SENDER_PHONE=s.phone;
 await store.saveWhatsappSettings(admin,{phone:s.phone,version:s.version,enabled:true});
 await store.saveRollcallSettings(admin,{...await store.rollcallSettings(admin),grace_minutes:60});
 const teacher=await store.saveTeacher(admin,null,{name:'Docente Exemplo',email:'teacher@example.test',phone:'24988880001',status:'pending',test_access:true,units:['amavale'],version:0});
 await store.saveWhatsappRecipient(admin,{user_id:teacher.user_id,phone:'+5524988880001',accepted:true,version:0});
 const add=(i,unit,access)=>store.saveMonitor(admin,null,{name:'Monitor Exemplo '+i,email:'monitor'+i+'@example.test',phone:'2498888000'+i,active:true,notes:'',version:0,units:[unit],portal_access:access});
 await add(2,'amavale',true);await add(3,'amavale',false);await add(4,'vale-do-carangola',false);
 await store.import(admin,[{id:'UND1_000001',name:'Estudante Fictício',birth_date:'2017-01-01',status:'approved',version:0}]);
 const group=await store.saveGroup(admin,null,{unit:'amavale',label:'Turma Infantil',students:['UND1_000001'],teachers:[teacher.user_id],weekdays:[0,1,2,3,4,5,6],start_time:'15:00',end_time:'16:00',active:true,version:0});
 const select=(start=day)=>inbox.configure(inbox.roster().map(m=>m.ref+':'+start));
 return {inbox,store,db,clock,day,admin,teacher,group,select,sent,env,another:()=>{open();return inbox}};
}
test('Inbox só com escopo explícito, respeita prazos, recesso, pausa e não expõe alunos',async t=>{
 const f=await fixture(t),w=f.inbox;
 assert.equal(w.routed(),false);
 assert.deepEqual(w.list(f.clock),[]);
 assert.throws(()=>w.configure(['x:'+f.day]));
 f.select('2099-01-01');assert.deepEqual(w.list(f.clock),[]);
 f.select();assert.equal(w.status().matched,4);
 assert.equal(w.list(at(f.day,'16:59')).length,0);
 assert.equal(w.list(at(f.day,'20:00')).length,0);
 const rows=w.list(f.clock).map(k=>w.show(k,f.clock));
 assert.deepEqual(rows.map(x=>x.to).sort(),['+5524988880001','+5524988880002','+5524988880003']);
 assert.deepEqual(rows[0].params.slice(0,2),['Amavale','Turma Infantil']);
 assert.doesNotMatch(JSON.stringify(rows),/Estudante|UND1|example.test/i);
 assert.equal(f.store.roster,undefined);assert.equal(f.store.claim,undefined);
 f.env.WHATSAPP_SENDER_PHONE='+5524999999999';assert.deepEqual(w.list(f.clock),[]);
});
test('Inbox bloqueia Graph para chamadas, colisões, reexecução e reenvio incerto',async t=>{
 const f=await fixture(t);f.select();
 t.mock.timers.enable({apis:['Date'],now:+f.clock});
 await f.store.deliverWhatsappNotices();assert.deepEqual(f.sent,[]);
 const [a,b,c]=f.inbox.list();assert.ok(c);
 const second=f.another();
 assert.equal(f.inbox.claim(a),'reserved');assert.equal(second.claim(a),'blocked');
 assert.equal(second.show(a),null);assert.equal(second.finish(a,'review'),'review');
 assert.throws(()=>second.finish(a,'claimed'));assert.equal(f.another().list().length,2);
 second.claim(b);second.finish(b,'sent');second.finish(b,'delivered');second.finish(b,'read');
 assert.throws(()=>second.finish(b,'sent'));assert.deepEqual(second.list(),[c]);
 assert.equal(second.claim(c),'reserved');assert.deepEqual(f.another().list(),[]);
});
test('Inbox revalida autorização, número, vínculo, cancelamento e presença antes da reserva',async t=>{
 const f=await fixture(t);f.select();
 const w=f.inbox,refs=w.list(f.clock);
 await f.store.saveWhatsappRecipient(f.admin,{user_id:f.teacher.user_id,phone:'+5524988880001',accepted:false,version:1});
 assert.equal(w.list(f.clock).length,2);
 f.db.exec("UPDATE monitors SET phone='24988889999' WHERE email='monitor2@example.test'");
 assert.equal(w.list(f.clock).length,1);
 const c=await f.store.createClass(f.admin,{day:f.day,group_id:f.group.id});
 f.db.prepare('UPDATE classes SET cancelled=1 WHERE id=?').run(c.id);
 assert.deepEqual(w.list(f.clock),[]);
 f.db.prepare('UPDATE classes SET cancelled=0 WHERE id=?').run(c.id);
 assert.equal(w.list(f.clock).length,1);
 await f.store.markAttendance(f.admin,c.id,[{id:'UND1_000001',status:'present',version:0}]);
 for(const ref of refs)assert.equal(w.claim(ref,f.clock),'blocked');
 assert.equal(f.sent.length,0);
});
test('Inbox preserva tentativa antiga e exclui monitor sem vínculo e docente desassociado',async t=>{
 const f=await fixture(t);f.select();const w=f.inbox;assert.equal(w.list(f.clock).length,3);
 f.db.exec("INSERT INTO whatsapp_notices(kind,issue_id,user_id,phone,status,updated_at) SELECT 'rollcall',id,'old','+5524988880003','failed',1 FROM rollcall_issues");
 assert.equal(w.list(f.clock).length,2);
 f.db.exec("DELETE FROM monitor_units WHERE unit='amavale'; DELETE FROM group_teachers");
 assert.deepEqual(w.list(f.clock),[]);assert.equal(f.db.prepare('SELECT status FROM whatsapp_notices').get().status,'failed');
});
