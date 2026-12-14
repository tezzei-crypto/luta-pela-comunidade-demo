import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {randomUUID,randomBytes,createHash} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';import sharp from 'sharp';
import {createSqliteStore} from './portal-sqlite.mjs';import {handlePortal} from './portal-handler.mjs';import {fixtureTeacher} from './school-fixtures.mjs';import {localDay} from './professional-tools.mjs';import {classReview} from './class-review.mjs';import {unitScope} from './unit-scope.mjs';
async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lpc-class-review-')),env={PORTAL_DATA_DIR:dir,PORTAL_SECRET:'isolated-test-only-'.repeat(4),BOOTSTRAP_ADMIN_EMAIL:'admin@example.test',PUBLIC_ORIGIN:'https://example.test'},store=createSqliteStore(env),db=new DatabaseSync(path.join(dir,'portal.sqlite'));
 t.after(()=>{db.close();store.close();assert.ok(dir.startsWith(path.join(os.tmpdir(),'lpc-class-review-')));fs.rmSync(dir,{recursive:true,force:true})});
 const admin=(await store.members())[0].user_id,teacher=(await fixtureTeacher(store,admin)).user_id;
 const sec=(await store.saveStaffAccount(admin,null,{name:'Secretaria Fictícia',email:'sec@example.test',phone:'24999999999',role:'secretary',secretary_level:'local',units:['amavale'],active:true,version:0})).user_id;
 const elsewhere=(await store.saveStaffAccount(admin,null,{name:'Outra Secretaria',email:'elsewhere@example.test',phone:'24999999999',role:'secretary',secretary_level:'local',units:['valparaiso'],active:true,version:0})).user_id;
 const guardian=(await store.provision('guardian@example.test','guardian')).user_id;
 await store.import(admin,[{id:'UND1_000001',name:'Aluna Fictícia',birth_date:'2018-01-01',status:'approved',version:0}]);
 const group=await store.saveGroup(admin,null,{unit:'amavale',label:'Turma Fictícia',students:['UND1_000001'],teachers:[teacher],weekdays:[0,1,2,3,4,5,6],start_time:'10:00',end_time:'11:00',active:true,version:0});
 const day=localDay(),c=await store.createClass(admin,{group_id:group.id,day}),image=await sharp({create:{width:20,height:20,channels:3,background:'#246'}}).png().toBuffer();
 const upload=async()=>{const e=await store.classEvidence(admin,c.id);return store.addClassPhoto(teacher,c.id,image,{version:e.check.version,request_id:randomUUID(),caption:'Imagem fictícia',mime:'image/png'})};
 const approve=async()=>{const e=await store.classEvidence(admin,c.id);return store.reviewClassPhoto(admin,c.id,{version:e.check.version,photo_id:e.photos[0].id,attendance_fingerprint:e.check.attendance_fingerprint,decision:'approved',note:''})};
 const complete=async()=>{await store.markAttendance(admin,c.id,[{id:'UND1_000001',status:'present',version:0}]);await upload();await approve()};
 const payload=async(overrides={})=>{const q=await store.classReviewTask(admin,c.id);return {id:randomUUID(),version:q.version,fingerprint:q.fingerprint,decision:'completed',note:'Conferência fictícia',photo_checked:true,attendance_checked:true,summary_checked:true,...overrides}};
 const request=async(actor,route,method='GET',data)=>{const tok=randomBytes(32).toString('base64url');db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(tok).digest('hex'),actor,Date.now()+3600000);return handlePortal(new Request(env.PUBLIC_ORIGIN+'/api/portal'+route,{method,headers:{Origin:env.PUBLIC_ORIGIN,Authorization:'Bearer '+tok,'Content-Type':'application/json'},...(data!==undefined?{body:JSON.stringify(data)}:{})}),env,store)};
 const mailFactory=({now,transport,configured=true}={})=>{
  const get=(q,...p)=>db.prepare(q).get(...p),all=(q,...p)=>db.prepare(q).all(...p),run=(q,...p)=>db.prepare(q).run(...p),requireRole=(id,roles)=>{const m=get('SELECT * FROM members WHERE user_id=? AND active=1',id);if(!m||!roles.includes(m.role))throw Error('denied');return m},scope=unitScope({db,get,all,requireRole});
  return classReview({db,get,all,run,tx:fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}},requireRole,scope,audit:()=>{},evidence:{classEvidenceFingerprint:store.classEvidenceFingerprint},env:configured?{RESEND_API_KEY:'fixture-only',MAIL_FROM:'sender@example.test'}:{},clock:now,transport});
 };
 return {store,db,env,admin,sec,elsewhere,teacher,guardian,c,day,upload,approve,complete,payload,request,mailFactory};
}

test('exceção administrativa sem foto exige chamada passada completa, motivo e confirmações e reabre com evidência',async t=>{
 const f=await fixture(t);
 const exception=()=>f.payload({decision:'closed_without_photo',photo_checked:false,missing_photo_confirmed:true,note:'A gestão confirmou que não há foto disponível para esta aula.'});
 const back=new Date(Date.parse(f.day+'T12:00:00Z')-86400000).toISOString().slice(0,10);
 const save=(p,actor=f.admin)=>f.store.saveClassReview(actor,f.c.id,p);
 f.db.prepare('UPDATE classes SET day=? WHERE id=?').run(back,f.c.id);
 await assert.rejects(save(await exception()),{status:400});
 f.db.prepare('UPDATE classes SET day=? WHERE id=?').run(f.day,f.c.id);
 await f.store.markAttendance(f.admin,f.c.id,[{id:'UND1_000001',status:'present',version:0}]);
 await assert.rejects(save(await exception()),{status:400});
 f.db.prepare('UPDATE classes SET day=? WHERE id=?').run(back,f.c.id);
 const p=await exception();
 for(const actor of [f.sec,f.teacher,f.guardian])await assert.rejects(save(p,actor),{status:403});
 for(const update of [{photo_checked:true},{summary_checked:false},{attendance_checked:false},{missing_photo_confirmed:false},{note:'breve'}])await assert.rejects(save({...p,...update}),{status:400});
 await assert.rejects(save(await f.payload()),{status:400});
 const {task}=await save(p);
 assert.equal(task.status,'closed_without_photo');assert.equal(task.summary.photo_id,null);
 assert.equal(task.summary.counts.present,1);assert.equal(task.summary.photo_status,'empty');
 assert.equal(task.history.length,1);assert.ok((await save(p)).repeated);
 const {summary}=await f.store.classReviewQueue(f.admin);
 assert.equal(summary.closed_without_photo,1);assert.equal(summary.pending,0);assert.equal(summary.completed,0);
 await assert.rejects(save(await exception()),{status:409});
 await f.upload();
 assert.equal((await f.store.classReviewTask(f.admin,f.c.id)).status,'changed');
 assert.equal((await f.store.classReviewQueue(f.admin)).summary.pending,1);
 await assert.rejects(save(await exception()),{status:400});
});
test('Conferência: tarefa automática preserva foto aprovada, exige chamada completa e três confirmações',async t=>{
 const f=await fixture(t);let q=(await f.store.classReviewQueue(f.sec)).tasks[0];assert.equal(q.status,'waiting');assert.equal(q.summary.counts.unmarked,1);
 await f.upload();await f.approve();await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,await f.payload()),{status:400});assert.equal((await f.store.classEvidence(f.admin,f.c.id)).check.status,'approved');
 await f.store.markAttendance(f.admin,f.c.id,[{id:'UND1_000001',status:'present',version:0}]);assert.equal((await f.store.classEvidence(f.admin,f.c.id)).check.status,'changed');await f.approve();q=await f.store.classReviewTask(f.sec,f.c.id);assert.equal(q.status,'ready');assert.equal(q.version,0);
 for(const key of ['photo_checked','attendance_checked','summary_checked'])await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,await f.payload({[key]:false})),{status:400});
 const saved=await f.store.saveClassReview(f.sec,f.c.id,await f.payload());assert.equal(saved.task.status,'completed');assert.equal(saved.task.history[0].actor,f.sec);assert.equal(saved.task.last_review.reviewed_by,'Secretaria Fictícia');assert.equal(saved.task.history[0].snapshot.counts.total_present,1);assert.equal((await f.store.classEvidence(f.admin,f.c.id)).check.status,'approved');assert.equal((await f.store.classReviewQueue(f.admin)).summary.pending,0);
});
test('Conferência: repetir resposta perdida não duplica; concorrência e protocolo adulterado rejeitados',async t=>{
 const f=await fixture(t);await f.complete();const p=await f.payload();await f.store.saveClassReview(f.sec,f.c.id,p);assert.equal((await f.store.saveClassReview(f.sec,f.c.id,p)).repeated,true);assert.equal((await f.store.classReviewTask(f.sec,f.c.id)).history.length,1);
 await assert.rejects(f.store.saveClassReview(f.admin,f.c.id,p),{status:409});await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,{...p,note:'Outro conteúdo'}),{status:409});await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,{...p,id:randomUUID()}),{status:409});
});
test('Conferência: alteração de visitante, chamada, foto ou cancelamento reabre sem apagar histórico',async t=>{
 const f=await fixture(t);await f.complete();await f.store.saveClassReview(f.sec,f.c.id,await f.payload());const old=await f.payload();const intake={id:randomUUID(),class_id:f.c.id,name:'Visitante Fictício',age:12,guardian_name:'',phone:''};await f.store.quickCreate(f.teacher,intake);
 let q=await f.store.classReviewTask(f.admin,f.c.id);assert.equal(q.status,'changed');assert.equal(q.summary.counts.total_present,2);assert.equal(q.last_review.snapshot.counts.total_present,1);await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,old),{status:409});await f.store.saveClassReview(f.sec,f.c.id,await f.payload());
 await f.store.markVisitor(f.teacher,f.c.id,{intake_id:intake.id,present:false,version:1});assert.equal((await f.store.classReviewTask(f.sec,f.c.id)).status,'changed');await f.store.saveClassReview(f.sec,f.c.id,await f.payload());
 await f.upload();q=await f.store.classReviewTask(f.sec,f.c.id);assert.equal(q.status,'changed');assert.ok(q.reasons.includes('Conferir a foto'));await f.approve();await f.store.saveClassReview(f.sec,f.c.id,await f.payload());
 await f.store.markAttendance(f.admin,f.c.id,[{id:'UND1_000001',status:'justified',version:1}]);q=await f.store.classReviewTask(f.sec,f.c.id);assert.equal(q.status,'changed');assert.equal(q.summary.counts.justified,1);await f.store.cancelClass(f.admin,f.c.id,{cancelled:true,reason:'Teste de cancelamento'});assert.equal((await f.store.classReviewQueue(f.sec)).summary.pending,0);assert.equal((await f.store.classReviewTask(f.sec,f.c.id)).status,'cancelled');await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,await f.payload()),{status:409});assert.equal((await f.store.classReviewTask(f.sec,f.c.id)).history.length,4);
});
test('Conferência: correções exigem motivo, não alteram presenças e erro SQL faz rollback',async t=>{
 const f=await fixture(t);await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,await f.payload({decision:'needs_changes',note:'abc'})),{status:400});await f.store.saveClassReview(f.sec,f.c.id,await f.payload({decision:'needs_changes',note:'Aguardar foto e chamada'}));assert.equal((await f.store.classReviewTask(f.sec,f.c.id)).status,'needs_changes');assert.equal((await f.store.attendance(f.admin,f.c.id)).students[0].status,'unmarked');
 f.db.exec("CREATE TRIGGER review_failure BEFORE INSERT ON class_review_history BEGIN SELECT RAISE(ABORT,'isolated'); END");await assert.rejects(f.store.saveClassReview(f.sec,f.c.id,await f.payload({decision:'needs_changes'})));assert.equal((await f.store.classReviewTask(f.sec,f.c.id)).version,1);
});
test('Conferência HTTP: núcleos e perfis, JSON inválido, futuro, intervalo e cache privado',async t=>{
 const f=await fixture(t);for(const actor of [f.teacher,f.guardian]){assert.equal((await f.request(actor,'/class-reviews')).status,403);assert.equal((await f.request(actor,'/class-reviews/'+f.c.id)).status,403);}
 assert.equal((await f.request(f.elsewhere,'/class-reviews/'+f.c.id)).status,403);assert.equal((await f.request(f.elsewhere,'/class-reviews?unit=amavale')).status,403);assert.equal((await (await f.request(f.elsewhere,'/class-reviews')).json()).tasks.length,0);
 const r=await f.request(f.sec,'/class-reviews/'+f.c.id);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal((await f.request(f.sec,'/class-reviews/'+f.c.id,'POST',null)).status,400);
 for(const q of ['from=2026-02-30','from=2020-01-01','to=2099-01-01'])assert.equal((await f.request(f.sec,'/class-reviews?'+q)).status,400);
 await f.complete();assert.equal((await f.request(f.sec,'/class-reviews/'+f.c.id,'POST',await f.payload())).status,200);assert.equal((await f.request(f.sec,'/classes/'+f.c.id+'/attendance','POST',{rows:[]})).status,403,'local review must not expand attendance authority');
 f.db.prepare('UPDATE members SET active=0 WHERE user_id=?').run(f.sec);assert.equal((await f.request(f.sec,'/class-reviews')).status,401);
});
test('Emails: secretaria do núcleo, resumo diário após 8h, sem nomes/fotos e sem duplicar após reinício',async t=>{
 const f=await fixture(t),calls=[];let now=new Date(f.day+'T10:59:00Z');const deps={now:()=>now,transport:async(u,o)=>{calls.push(o);return Response.json({id:'synthetic-accepted'})}};let service=f.mailFactory(deps);await service.deliverClassReviewNotices();assert.equal(calls.length,0);now=new Date(+now+60000);await service.deliverClassReviewNotices();assert.equal(calls.length,1);const payload=JSON.parse(calls[0].body);assert.deepEqual(payload.to,['sec@example.test']);assert.doesNotMatch(payload.text,/Aluna Fictícia|249999|class-photos|fixture-only/);assert.match(payload.text,/#class-review-area/);service=f.mailFactory(deps);await service.deliverClassReviewNotices();assert.equal(calls.length,1);
 await f.complete();await f.store.saveClassReview(f.sec,f.c.id,await f.payload());now=new Date(+now+86400000);await service.deliverClassReviewNotices();assert.equal(calls.length,1);
});
test('Emails: timeout conserva payload e chave; revogação cancela; falha permanente e 23h não duplicam',async t=>{
 const f=await fixture(t),calls=[];let now=new Date(f.day+'T11:00:00Z'),mode='timeout';const deps={now:()=>now,transport:async(u,o)=>{calls.push(o);if(mode==='timeout')throw Error('private error');return mode==='success'?Response.json({id:'fake'}):Response.json({error:'invalid'},{status:422})}};let service=f.mailFactory(deps);await service.deliverClassReviewNotices();await service.deliverClassReviewNotices();assert.equal(calls.length,1);now=new Date(+now+300000);mode='success';service=f.mailFactory(deps);await service.deliverClassReviewNotices();assert.equal(calls[0].body,calls[1].body);assert.equal(calls[0].headers['Idempotency-Key'],calls[1].headers['Idempotency-Key']);
 now=new Date(+now+86400000);mode='timeout';await service.deliverClassReviewNotices();f.db.prepare('DELETE FROM administrative_units WHERE user_id=?').run(f.sec);now=new Date(+now+300000);await service.deliverClassReviewNotices();assert.equal(calls.length,3);assert.equal(f.db.prepare("SELECT COUNT(*) n FROM class_review_mail WHERE state='cancelled'").get().n,1);
 f.db.prepare('INSERT INTO administrative_units VALUES(?,?)').run(f.sec,'amavale');now=new Date(+now+86400000);mode='invalid';await service.deliverClassReviewNotices();assert.equal(f.db.prepare("SELECT COUNT(*) n FROM class_review_mail WHERE state='failed'").get().n,1);await service.deliverClassReviewNotices();assert.equal(calls.length,4);
 now=new Date(+now+86400000);mode='timeout';await service.deliverClassReviewNotices();now=new Date(+now+23*3600000);await service.deliverClassReviewNotices();assert.equal(f.db.prepare("SELECT COUNT(*) n FROM class_review_mail WHERE state='uncertain'").get().n,1);assert.equal(calls.length,5);
});
test('Conferência: restaurações/reabertura preservam registro e criação usa migração aditiva',async t=>{
 const f=await fixture(t);await f.complete();await f.store.saveClassReview(f.sec,f.c.id,await f.payload());const before=await f.store.systemRevision(f.admin);await f.store.saveClassReview(f.admin,f.c.id,await f.payload({decision:'needs_changes',note:'Revisar o lançamento'}));assert.notEqual((await f.store.systemRevision(f.admin)).revision,before.revision);const other=createSqliteStore(f.env);try{const task=await other.classReviewTask(f.sec,f.c.id);assert.equal(task.history.length,2);assert.equal(task.status,'needs_changes');assert.equal((await other.attendance(f.admin,f.c.id)).students[0].status,'present');assert.equal((await other.classEvidence(f.admin,f.c.id)).check.status,'approved')}finally{other.close()}
});
test('Resumo: visitante vinculado usa uma identidade sem contar duas vezes na mesma aula',async t=>{
 const f=await fixture(t);await f.complete();for(const name of ['Visitante A','Visitante B'])await f.store.quickCreate(f.teacher,{id:randomUUID(),class_id:f.c.id,name,age:10,phone:'',guardian_name:''});f.db.prepare("UPDATE quick_intakes SET student_id='UND1_000001',status='linked'").run();let q=await f.store.classReviewTask(f.sec,f.c.id);assert.equal(q.summary.counts.total_present,1);assert.equal(q.summary.counts.visitors,0);await f.store.markAttendance(f.admin,f.c.id,[{id:'UND1_000001',status:'absent',version:1}]);q=await f.store.classReviewTask(f.sec,f.c.id);assert.equal(q.summary.counts.total_present,1);assert.equal(q.summary.counts.visitors,1);
});
