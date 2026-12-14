import {fixtureTeacher,fixtureGroup} from './school-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {createSqliteStore} from './portal-sqlite.mjs';
import {handlePortal} from './portal-handler.mjs';
import {localDay} from './professional-tools.mjs';
import {absenceEpisodes} from './attendance-insights.mjs';
import {excelWorkbook} from './excel-export.mjs';

async function fixture(t,options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lpc-attendance-')),mail=[],env={PORTAL_DATA_DIR:dir,PORTAL_SECRET:'test-only-'.repeat(5),BOOTSTRAP_ADMIN_EMAIL:'admin@example.test',RESEND_API_KEY:'fake',MAIL_FROM:'sender@example.test',PUBLIC_ORIGIN:'https://test.example'};
 const transport=async(u,o)=>{mail.push({url:u,...JSON.parse(o.body),key:o.headers['Idempotency-Key']});return options.transport?options.transport(u,o):Response.json({id:randomUUID()})};let store=createSqliteStore(env,{transport});
 t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true})});const owner=(await store.members())[0];const initialPolicy=await store.rollcallSettings(owner.user_id);if(!options.keepDefaultPolicy)await store.saveRollcallSettings(owner.user_id,{...initialPolicy,grace_minutes:60});const admin=(await store.members())[0],sec=await store.provision('secretary@example.test','secretary'),guardian=await store.provision('guardian@example.test','guardian');await store.saveStaffAccount(admin.user_id,sec.user_id,{name:'Secretaria Fictícia',email:sec.email,phone:'24999999999',role:'secretary',active:true,version:0,units:['amavale','valparaiso','vale-do-carangola']});
 const pupils=[{id:'UND1_000001',name:'Aluno Alfa Fictício',birth_date:'2018-01-01',status:'approved',version:0},{id:'UND1_000002',name:'Aluno Beta Fictício',birth_date:'2017-02-02',status:'approved',version:0},{id:'UND2_000001',name:'Outro Núcleo Fictício',birth_date:'2018-03-03',status:'approved',version:0}];await store.import(admin.user_id,pupils);
 const teacher=await store.saveTeacher(admin.user_id,null,{name:'Professor Fictício',email:'teacher@example.test',phone:'24999999999',status:'pending',test_access:true,units:['amavale'],version:0});
 const data={unit:'amavale',label:'Turma A',weekdays:[0,1,2,3,4,5,6],start_time:'15:00',end_time:'16:00',active:true,students:pupils.slice(0,2).map(s=>s.id),teachers:[teacher.user_id],version:0};
 const otherTeacher=await fixtureTeacher(store,admin.user_id,['amavale'],'other-teacher@example.test');
 const group=await store.saveGroup(admin.user_id,null,data),other=await store.saveGroup(admin.user_id,null,{...data,label:'Turma B',teachers:[otherTeacher.user_id],start_time:'17:00',end_time:'18:00'});
 const dates=Array.from({length:8},(_,i)=>new Date(+new Date(localDay()+'T12:00:00Z')-(8-i)*86400000).toISOString().slice(0,10));
 const lesson=async(i,status,g=group)=>{const c=await store.createClass(admin.user_id,{group_id:g.id,day:dates[i]});if(status)await store.markAttendance(admin.user_id,c.id,[{id:pupils[0].id,status,version:0}]);return c};
 const login=async email=>{await store.requestCode(email);return (await store.verifyCode(email,mail.at(-1).text.match(/\b\d{8}\b/)[0])).access_token};
 const request=(token,url,method='GET',data)=>handlePortal(new Request(env.PUBLIC_ORIGIN+'/api/portal'+url,{method,headers:{Origin:env.PUBLIC_ORIGIN,Authorization:'Bearer '+token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})}),env,store);
 const care=async(role,unit='amavale')=>{const email=role+'-'+unit+'@example.test',p={name:'Profissional Fictício',email,role,phone:'24999999999',rg:'TESTE',cpf:'52998224725',council_number:'TESTE',council_region:'RJ',review_until:'2099-01-01',status:'pending',version:0,units:[unit]};let user=await store.saveProfessional(admin.user_id,null,p);for(const kind of ['photo','council'])await store.addProfessionalDocument(admin.user_id,user.user_id,{id:randomUUID(),kind,object_path:'fake/'+randomUUID(),mime:'image/png',size:20,original_name:'fake'});user=await store.professional(admin.user_id,user.user_id);return store.saveProfessional(admin.user_id,user.user_id,{...p,status:'verified',checked:true,version:user.version})};
 return {get store(){return store},transport,env,dir,admin,sec,guardian,teacher,otherTeacher,group,other,pupils,dates,lesson,mail,login,request,care,data,reopen(){store.close();store=createSqliteStore(env,{transport})}};
}

async function closureFixture(t){
 t.mock.timers.enable({apis:['Date'],now:+new Date('2026-12-04T12:00:00-03:00')});
 const f=await fixture(t),db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));
 db.prepare("UPDATE attendance_monitor_settings SET value='2026-12-03'").run();
 db.prepare("UPDATE class_groups SET created_day='2026-12-03'").run();
 const issue=(await f.store.rollcallIssues(f.admin.user_id)).find(i=>i.group_id===f.group.id&&i.day==='2026-12-03');
 db.close();return {...f,base:f,issue,p:{held:true,reason:'Aula realizada; lista de participantes não foi recuperada pela administração.',expected_updated_at:issue.updated_at}};
}

test('Encerramento sem lista: autoria, repetição e reinício preservam frequência e param apenas a cobrança encerrada',async t=>{
 const f=await closureFixture(t),db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));
 const durable=()=>JSON.stringify(['attendance','attendance_changes','classes','class_students','class_photos','students','student_graduation'].map(table=>db.prepare('SELECT * FROM '+table).all())),before=durable();
 const result=await f.base.store.closeRollcallWithoutRoster(f.admin.user_id,f.issue.id,f.p);assert.equal(result.repeated,false);assert.equal(result.closure.closed_by,f.admin.user_id);
 assert.equal((await f.base.store.closeRollcallWithoutRoster(f.admin.user_id,f.issue.id,f.p)).repeated,true);
 f.base.reopen();const after=await f.base.store.rollcallIssues(f.admin.user_id),closed=after.find(i=>i.id===f.issue.id);
 assert.equal(closed.status,'closed_without_roster');assert.equal(closed.marked,0);assert.equal(closed.class_id,null);assert.equal(closed.closure.reason,f.p.reason);assert.equal(durable(),before);
 assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action=?").get('rollcall.closed_without_roster:'+f.issue.id).n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM rollcall_notices WHERE issue_id=? AND status IN ('pending','retry','sending')").get(f.issue.id).n,0);
 assert.ok(!f.base.store.rollcallWhatsappTargets().some(r=>r.issue_id===f.issue.id));assert.ok(after.some(i=>i.id!==f.issue.id&&i.status==='open'));
 // Recovery of the real list reopens even after the normal 30-day reconciliation window.
 t.mock.timers.tick(40*86400000);const c=await f.base.store.createClass(f.admin.user_id,{group_id:f.group.id,day:f.issue.day});
 assert.equal((await f.base.store.rollcallIssues(f.admin.user_id)).find(i=>i.id===f.issue.id).status,'open');
 await f.base.store.markAttendance(f.admin.user_id,c.id,f.pupils.slice(0,2).map(s=>({id:s.id,status:'present',version:0})));
 assert.equal((await f.base.store.rollcallIssues(f.admin.user_id)).find(i=>i.id===f.issue.id).status,'resolved');assert.equal(db.prepare('SELECT count(*) n FROM rollcall_closures').get().n,1);db.close();
});

test('Encerramento sem lista: API exige administrador, motivo, confirmação e versão atual; chamada com frequência não pode ser dispensada',async t=>{
 const f=await closureFixture(t),route='/rollcall-issues/'+f.issue.id+'/close-without-roster';
 for(const m of [f.teacher,f.sec,f.guardian])assert.equal((await f.request(await f.login(m.email),route,'POST',f.p)).status,403);
 const token=await f.login(f.admin.email);
 for(const data of [{...f.p,held:false},{...f.p,reason:'curto'}])assert.equal((await f.request(token,route,'POST',data)).status,400);
 assert.equal((await f.request(token,route,'POST',{...f.p,expected_updated_at:'stale'})).status,409);
 const c=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day:f.issue.day});
 await f.store.markAttendance(f.admin.user_id,c.id,[{id:f.pupils[0].id,status:'present',version:0}]);
 assert.equal((await f.request(token,route,'POST',f.p)).status,409);
 assert.equal((await f.store.attendance(f.admin.user_id,c.id)).students.filter(s=>s.status!=='unmarked').length,1);
 const other=(await f.store.rollcallIssues(f.admin.user_id)).find(i=>i.group_id===f.other.id&&i.day===f.issue.day),otherRoute='/rollcall-issues/'+other.id+'/close-without-roster',data={...f.p,expected_updated_at:other.updated_at};
 assert.equal((await f.request(token,otherRoute,'POST',data)).status,200);assert.equal((await f.request(token,otherRoute,'POST',data)).status,200);
 assert.equal((await f.request(token,otherRoute,'POST',{...data,reason:'Outro motivo não corresponde ao registro existente.'})).status,409);
});
test('Encerramento sem lista preserva chamada vazia e confirmação de aula; marcação posterior retoma a pendência',async t=>{
 const f=await closureFixture(t),c=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day:f.issue.day});
 await f.store.classDelivery(f.admin.user_id,c.id,{held:true,version:0});
 const db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));
 try{
  const durable=()=>JSON.stringify(['attendance','attendance_changes','classes','class_students','class_delivery','class_photos'].map(table=>db.prepare('SELECT * FROM '+table).all())),before=durable();
  const i=(await f.store.rollcallIssues(f.admin.user_id)).find(i=>i.id===f.issue.id);assert.equal(i.can_close_without_roster,true);
  await f.store.closeRollcallWithoutRoster(f.admin.user_id,i.id,{...f.p,expected_updated_at:i.updated_at});
  assert.equal((await f.store.rollcallIssues(f.admin.user_id)).find(i=>i.id===f.issue.id).status,'closed_without_roster');assert.equal(durable(),before);
  const task=await f.store.classReviewTask(f.admin.user_id,c.id);
  assert.equal(task.status,'closed_without_roster');
  const queue=await f.store.classReviewQueue(f.admin.user_id);
  assert.equal(queue.summary.closed_without_roster,1);
  assert.equal(queue.summary.pending,queue.tasks.filter(t=>!['cancelled','closed_without_roster','completed'].includes(t.status)).length);
  await assert.rejects(f.store.saveClassReview(f.admin.user_id,c.id,{id:randomUUID(),decision:'completed',note:'',version:task.version,fingerprint:task.fingerprint,photo_checked:true,attendance_checked:true,summary_checked:true}),{status:409});
  f.base.reopen();t.mock.timers.tick(40*86400000);
  assert.equal((await f.base.store.rollcallIssues(f.admin.user_id)).find(i=>i.id===f.issue.id).status,'closed_without_roster');
  await f.base.store.markAttendance(f.admin.user_id,c.id,[{id:f.pupils[0].id,status:'present',version:0}]);
  assert.equal((await f.base.store.rollcallIssues(f.admin.user_id)).find(i=>i.id===f.issue.id).status,'open');
  assert.equal((await f.base.store.classReviewTask(f.admin.user_id,c.id)).status,'waiting');
  await f.base.store.markAttendance(f.admin.user_id,c.id,[{id:f.pupils[0].id,status:'unmarked',version:1}]);
  const reopened=(await f.base.store.rollcallIssues(f.admin.user_id)).find(i=>i.id===f.issue.id);assert.equal(reopened.status,'open');assert.equal(reopened.can_close_without_roster,false);
 }finally{db.close()}
});

test('WhatsApp de chamada inclui monitor ativo do núcleo com conta da equipe, sem duplicar professor nem ampliar acesso',async t=>{
 const f=await fixture(t),clock=new Date(localDay()+'T19:30:00-03:00');
 const data={name:'Monitor Fictício',email:f.otherTeacher.email,phone:'24999999999',notes:'',active:true,version:0,units:['amavale']};
 const monitor=await f.store.saveMonitor(f.admin.user_id,null,data);
 const ids=()=>f.store.rollcallWhatsappTargets(clock).filter(x=>x.user_id===f.otherTeacher.user_id);
 assert.equal(ids().length,2);assert.equal(new Set(ids().map(x=>x.issue_id)).size,2);
 const c=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day:localDay()});
 await assert.rejects(f.store.markAttendance(f.otherTeacher.user_id,c.id,[{id:f.pupils[0].id,status:'present',version:0}]),{status:403});
 await f.store.saveMonitor(f.admin.user_id,monitor.id,{...data,units:['valparaiso'],version:1});assert.equal(ids().length,1);
 await f.store.saveMonitor(f.admin.user_id,monitor.id,{...data,active:false,version:2});assert.equal(ids().length,1);
 await f.store.saveMonitor(f.admin.user_id,null,{...data,email:f.guardian.email});assert.ok(!f.store.rollcallWhatsappTargets(clock).some(x=>x.user_id===f.guardian.user_id));
 await f.store.saveMonitor(f.admin.user_id,null,{...data,email:'without-account@example.test'});assert.equal(ids().length,1);
 assert.equal(f.store.rollcallWhatsappTargets(new Date(localDay()+'T20:30:00-03:00')).length,0);
});

test('WhatsApp de monitor exige consentimento existente e preserva deduplicação em reinício',async t=>{
 t.mock.timers.enable({apis:['Date'],now:+new Date(localDay()+'T19:30:00-03:00')});
 const f=await fixture(t,{transport:async()=>Response.json({messages:[{id:'synthetic-provider-id'}]})});
 await f.store.saveMonitor(f.admin.user_id,null,{name:'Monitor Fictício',email:f.otherTeacher.email,phone:'24999999999',notes:'',active:true,version:0,units:['amavale']});
 const s=await f.store.whatsappSettings(f.admin.user_id);
 Object.assign(f.env,{WHATSAPP_ACCESS_TOKEN:'synthetic-token',WHATSAPP_PHONE_NUMBER_ID:'123456',WHATSAPP_API_VERSION:'v99.0',WHATSAPP_TEMPLATE:'approved_test',WHATSAPP_LANGUAGE:'pt_BR',WHATSAPP_SENDER_PHONE:s.phone});
 await f.store.saveWhatsappSettings(f.admin.user_id,{phone:s.phone,enabled:true,version:s.version});
 await f.store.deliverWhatsappNotices();assert.equal(f.mail.length,0);
 await f.store.saveWhatsappRecipient(f.admin.user_id,{user_id:f.otherTeacher.user_id,phone:'+5524999999999',accepted:true,version:0});
 await f.store.deliverWhatsappNotices();assert.equal(f.mail.length,2);
 assert.ok(f.mail.every(x=>x.type==='template'&&x.template.components===undefined));
 f.reopen();await f.store.deliverWhatsappNotices();assert.equal(f.mail.length,2);
 const rows=(await f.store.whatsappSettings(f.admin.user_id)).deliveries;assert.equal(rows.length,2);assert.ok(rows.every(x=>x.status==='accepted'));
});
for(const status of ['inactive','pending'])test('Lista histórica: cadastro '+status+' continua visível e pode concluir a chamada sem reativar matrícula',async t=>{
 const f=await fixture(t),day=localDay(),clock=new Date(day+'T23:00:00-03:00');
 const c=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day});
 await f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[1].id,status:'present',version:0}]);
 await f.store.update(f.admin.user_id,{...f.pupils[0],version:1,status});
 const issue=()=>f.store.rollcallIssues(f.admin.user_id,{},clock).then(xs=>xs.find(x=>x.class_id===c.id));
 const before=await issue(),list=await f.store.attendance(f.teacher.user_id,c.id);
 assert.equal(before.expected,2);assert.equal(before.marked,1);assert.equal(list.students.length,before.expected);
 assert.equal(list.students.find(s=>s.id===f.pupils[0].id).status,'unmarked');
 assert.equal(list.students.find(s=>s.id===f.pupils[0].id).enrollment_status,status);
 const change=[{id:f.pupils[0].id,status:'absent',version:0}];
 for(const actor of [f.sec.user_id,f.otherTeacher.user_id,f.guardian.user_id])await assert.rejects(f.store.markAttendance(actor,c.id,change),{status:403});
 await f.store.markAttendance(f.teacher.user_id,c.id,change);
 assert.equal((await issue()).status,'resolved');assert.equal((await issue()).marked,2);
 assert.equal((await f.store.student(f.pupils[0].id)).status,status);
 assert.equal((await f.store.attendanceHistory(f.admin.user_id,c.id)).changes[0].actor,f.teacher.user_id);
 await assert.rejects(f.store.markAttendance(f.teacher.user_id,c.id,change),{status:409});
 const unchanged=await f.store.attendance(f.teacher.user_id,c.id);await f.store.markAttendance(f.teacher.user_id,c.id,[{...change[0],version:1}]);
 assert.deepEqual((await f.store.attendance(f.teacher.user_id,c.id)).students,unchanged.students);
 f.reopen();assert.equal((await issue()).status,'resolved');assert.equal((await f.store.attendance(f.teacher.user_id,c.id)).students.length,2);
});

test('Lista histórica: aluno aprovado depois de abrir a aula não entra retroativamente nem recebe marcação',async t=>{
 const f=await fixture(t),day=localDay();await f.store.update(f.admin.user_id,{...f.pupils[0],version:1,status:'inactive'});
 const c=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day});
 await f.store.update(f.admin.user_id,{...f.pupils[0],version:2,status:'approved'});
 const list=await f.store.attendance(f.teacher.user_id,c.id);assert.deepEqual(list.students.map(s=>s.id),[f.pupils[1].id]);
 await assert.rejects(f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[0].id,status:'present',version:0}]),{status:403});
 await assert.rejects(f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[2].id,status:'present',version:0}]),{status:403});
});

test('Início oficial: zera testes sem apagar chamadas, interrompe alertas e recomeça na data escolhida',async t=>{
 const f=await fixture(t);for(let i=0;i<3;i++)await f.lesson(i,'absent');
 assert.equal((await f.store.absenceAttention(f.admin.user_id)).alerts.length,1);
 const before=(await f.store.studentProgression(f.admin.user_id,f.pupils[0].id));assert.equal(before.totals.absent,3);
 const settings=await f.store.rollcallSettings(f.admin.user_id),day=localDay();
 for(const actor of [f.sec.user_id,f.teacher.user_id,f.guardian.user_id])await assert.rejects(f.store.saveRollcallSettings(actor,{...settings,official_start_date:day,period_reason:'Fim dos testes'}),{status:403});
 await assert.rejects(f.store.saveRollcallSettings(f.admin.user_id,{...settings,official_start_date:'2026-02-30',period_reason:'Fim dos testes'}),{status:400});
 await assert.rejects(f.store.saveRollcallSettings(f.admin.user_id,{...settings,official_start_date:day,period_reason:''}),{status:400});
 await f.store.saveRollcallSettings(f.admin.user_id,{...settings,official_start_date:day,period_reason:'Fim dos testes; início da frequência oficial'});
 const after=await f.store.studentProgression(f.admin.user_id,f.pupils[0].id);
 assert.equal(after.totals.absent,0);assert.equal(after.attendance.length,3);assert.ok(after.attendance.every(r=>r.testing&&r.status==='absent'));
 assert.equal((await f.store.absenceAttention(f.admin.user_id)).alerts.length,0);
 const report=await f.store.attendanceReport(f.admin.user_id,{from:f.dates[0],to:day});assert.equal(report.totals.absent,0);assert.equal(report.totals.classes,0);assert.equal(report.official_start_date,day);
 assert.equal((await f.store.attendanceExport(f.admin.user_id,'amavale',f.dates[0],day)).length,0);
 assert.equal((await f.store.classReviewQueue(f.admin.user_id)).tasks.length,0);
 await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,0);
 const c=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day});
 await f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[0].id,status:'absent',version:0}]);
 assert.equal((await f.store.studentProgression(f.admin.user_id,f.pupils[0].id)).totals.absent,1);
 assert.equal((await f.store.absenceAttention(f.admin.user_id)).alerts.length,0);
 await assert.rejects(f.store.saveRollcallSettings(f.admin.user_id,{...settings,official_start_date:'',period_reason:'Tentativa com versão antiga'}),{status:409});
 f.reopen();assert.equal((await f.store.rollcallSettings(f.admin.user_id)).official_start_date,day);
 const history=(await f.store.studentProgression(f.admin.user_id,f.pupils[0].id)).attendance;
 assert.equal(history.filter(r=>r.testing).length,3);assert.equal(history.filter(r=>!r.testing).length,1);
});

test('Reinício somente de faltas preserva presenças, graduação, pendências, histórico e contatos em todos os núcleos',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-01T15:00:00Z')});
 const f=await fixture(t),day=localDay();await f.lesson(0,'present');for(let i=1;i<6;i++)await f.lesson(i,'absent');await f.lesson(6,null,f.other);
 const group2=await fixtureGroup(f.store,f.admin.user_id,'valparaiso',[f.pupils[2].id]);
 const c2=await f.store.createClass(f.admin.user_id,{group_id:group2.id,day:f.dates[2]});await f.store.markAttendance(f.admin.user_id,c2.id,[{id:f.pupils[2].id,status:'absent',version:0}]);
 await f.store.saveStudentGraduation(f.admin.user_id,f.pupils[0].id,{belt:'Branca',degrees:0,last_graduation_date:'2026-11-01',version:0,reason:'Cadastro fictício de graduação',checked:true});
 const a=(await f.store.attendanceAlerts(f.admin.user_id))[0];await f.store.attendanceFollowup(f.sec.user_id,a.id,{version:a.version,workflow:'contacted',channel:'whatsapp',outcome:'reached',note:'Contato fictício preservado'});
 const profile=()=>f.store.studentProgression(f.admin.user_id,f.pupils[0].id),before=await profile();
 const clock=new Date('2026-12-01T19:00:00-03:00'),issues=await f.store.rollcallIssues(f.admin.user_id,{},clock),rules=await f.store.rollcallSettings(f.admin.user_id),queue=await f.store.classReviewQueue(f.admin.user_id);
 const readDb=fn=>{const db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));try{return fn(db)}finally{db.close()}};
 const durable=()=>readDb(db=>Object.fromEntries(['attendance','attendance_changes','classes','class_students','student_graduation','graduation_history','attendance_followups'].map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()])));const original=durable();
 const settings=await f.store.absencePolicy(f.admin.user_id),input={threshold:settings.threshold,version:settings.version,count_from:day};
 const preview=await f.store.previewAbsencePolicy(f.admin.user_id,input);assert.deepEqual(preview.impact,{active_before:1,active_after:0});assert.equal((await profile()).absence_balance.total,5);assert.deepEqual(durable(),original);
 const save={...input,preview_token:preview.preview_token,reason:'Novo ciclo somente das faltas; preservar frequência histórica'};
 await f.store.saveAbsencePolicy(f.admin.user_id,save);
 const after=await profile();assert.deepEqual(after.absence_balance,{from_date:day,total:0});
 for(const key of ['totals','cycle','remaining_for_degree','remaining_for_exam','profile','attendance','history'])assert.deepEqual(after[key],before[key],key);
 assert.equal((await f.store.studentProgression(f.admin.user_id,f.pupils[2].id)).absence_balance.total,0);
 assert.deepEqual(await f.store.rollcallIssues(f.admin.user_id,{},clock),issues);assert.deepEqual(await f.store.rollcallSettings(f.admin.user_id),rules);assert.deepEqual(await f.store.classReviewQueue(f.admin.user_id),queue);assert.deepEqual(durable(),original);
 assert.equal((await f.store.absenceAttention(f.admin.user_id)).alerts.length,0);assert.equal(f.store.absenceWhatsappTargets().length,0);assert.equal((await f.store.attendanceAlert(f.admin.user_id,a.id)).signal,'reset');assert.equal((await f.store.attendanceAlert(f.admin.user_id,a.id)).history[0].channel,'whatsapp');
 assert.equal(readDb(db=>db.prepare("SELECT count(*) AS n FROM attendance_notices WHERE status IN ('pending','retry')").get().n),0);assert.equal(f.mail.length,0);
 const report=await f.store.attendanceReport(f.admin.user_id,{from:f.dates[0],to:day});assert.equal(report.totals.absent,6);assert.equal(report.totals.present,1);assert.equal(report.absence_count_from,day);
 await assert.rejects(f.store.saveAbsencePolicy(f.admin.user_id,save),{status:409});f.reopen();assert.equal((await profile()).absence_balance.total,0);assert.equal((await f.store.absencePolicy(f.admin.user_id)).history[0].after_count_from,day);
 const today=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day});await f.store.markAttendance(f.teacher.user_id,today.id,[{id:f.pupils[0].id,status:'absent',version:0}]);assert.equal((await profile()).absence_balance.total,1);assert.equal((await f.store.absenceAttention(f.admin.user_id)).alerts.length,0);
 for(let offset=1;offset<=2;offset++){t.mock.timers.setTime(Date.parse('2026-12-01T15:00:00Z')+offset*86400000);const c=await f.store.createClass(f.admin.user_id,{group_id:f.group.id,day:localDay()});await f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[0].id,status:'absent',version:0}])}
 const fresh=(await f.store.absenceAttention(f.admin.user_id)).alerts;assert.equal(fresh.length,1);assert.equal(fresh[0].streak,3);assert.notEqual(fresh[0].id,a.id);assert.ok(fresh[0].evidence.every(r=>r.day>=day));assert.equal(f.mail.length,0);
});

test('Reinício de faltas exige admin, data válida, motivo, prévia da mesma data e versão atual',async t=>{
 const f=await fixture(t),settings=await f.store.absencePolicy(f.admin.user_id),data={threshold:3,version:settings.version,count_from:localDay()};
 for(const count_from of ['2026-02-30','2099-01-01','01/12/2026',null,1])await assert.rejects(f.store.previewAbsencePolicy(f.admin.user_id,{...data,count_from}),{status:400});
 for(const member of [f.sec,f.teacher,f.guardian]){await assert.rejects(f.store.previewAbsencePolicy(member.user_id,data),{status:403});const token=await f.login(member.email);assert.equal((await f.request(token,'/attendance-alerts/settings','PATCH',data)).status,403)}
 const preview=await f.store.previewAbsencePolicy(f.admin.user_id,data),save={...data,preview_token:preview.preview_token,reason:'Reinício fictício'};
 await assert.rejects(f.store.saveAbsencePolicy(f.admin.user_id,{...save,count_from:f.dates[0]}),{status:400});await assert.rejects(f.store.saveAbsencePolicy(f.admin.user_id,{...save,reason:''}),{status:400});
 await f.store.saveAbsencePolicy(f.admin.user_id,save);const current=await f.store.absencePolicy(f.admin.user_id);assert.equal(current.count_from,data.count_from);
 const legacy={threshold:5,version:current.version},p=await f.store.previewAbsencePolicy(f.admin.user_id,legacy);await f.store.saveAbsencePolicy(f.admin.user_id,{...legacy,preview_token:p.preview_token,reason:'Mudança de limite sem alterar início'});assert.equal((await f.store.absencePolicy(f.admin.user_id)).count_from,data.count_from);
});

test('Preferência de email: admin silenciado não recebe faltas nem chamadas; mantém acesso e os demais destinatários',async t=>{
 const f=await fixture(t),muted=await f.store.saveStaffAccount(f.admin.user_id,null,{name:'Admin Silenciado',email:'muted@example.test',phone:'+852 6402 0000',role:'admin',active:true,email_enabled:false,version:0});
 assert.equal(muted.email_enabled,false);assert.equal((await f.store.member(muted.user_id)).active,true);
 const token=await f.login(muted.email);assert.ok(token);assert.equal(f.mail.at(-1).to[0],muted.email);f.mail.length=0;
 for(let i=0;i<3;i++)await f.lesson(i,'absent');await f.store.deliverAttendanceNotices();
 assert.ok(f.mail.length>0);assert.ok(f.mail.every(m=>!m.to.includes(muted.email)));
 const p=await f.store.rollcallSettings(f.admin.user_id);await f.store.saveRollcallSettings(f.admin.user_id,{...p,quiet_start:0,quiet_end:0,grace_minutes:0});
 await f.store.deliverRollcallNotices(new Date(localDay()+'T23:00:00-03:00'));
 assert.ok(f.mail.every(m=>!m.to.includes(muted.email)));assert.ok(f.mail.some(m=>m.to.includes(f.admin.email)));
 await assert.rejects(f.store.saveStaffAccount(f.sec.user_id,muted.user_id,{...muted,email_enabled:true}),{status:403});
 const edited=await f.store.saveStaffAccount(f.admin.user_id,muted.user_id,{...muted,name:'Admin ainda silenciado',email_enabled:undefined});assert.equal(edited.email_enabled,false);
 f.reopen();assert.equal((await f.store.staffAccounts(f.admin.user_id)).find(a=>a.user_id===muted.user_id).email_enabled,false);
});

test('Sequências: justificativa e desconhecido interrompem; cancelamento não vira falta',()=>{
 const rows=(statuses)=>statuses.map((status,i)=>({status,day:String(i),class_id:String(i)}));assert.equal(absenceEpisodes(rows(['absent','absent'])).length,0);assert.equal(absenceEpisodes(rows(['absent','absent','absent','absent']))[0].rows.length,4);
 for(const middle of ['present','justified','unmarked'])assert.equal(absenceEpisodes(rows(['absent','absent',middle,'absent'])).length,0);
 const r=rows(['absent','unmarked','absent','absent']);r[1].cancelled=1;assert.equal(absenceEpisodes(r)[0].rows.length,3);
});
test('Três faltas geram um alerta; a quarta atualiza o mesmo e correções preservam histórico',async t=>{
 const f=await fixture(t);const first=await f.lesson(0,'absent');await f.lesson(1,'absent');assert.equal((await f.store.attendanceAlerts(f.admin.user_id)).length,0);await f.lesson(2,'absent');let a=(await f.store.attendanceAlerts(f.admin.user_id))[0];assert.equal(a.streak,3);await f.lesson(3,'absent');let rows=await f.store.attendanceAlerts(f.admin.user_id);assert.equal(rows.length,1);assert.equal(rows[0].id,a.id);assert.equal(rows[0].streak,4);
 await f.store.attendanceFollowup(f.sec.user_id,a.id,{version:rows[0].version,workflow:'attempted',channel:'phone',outcome:'no_reply',note:'Tentativa fictícia sem resposta',next_contact:localDay()});
 await f.store.markAttendance(f.admin.user_id,first.id,[{id:f.pupils[0].id,status:'justified',version:1}]);rows=await f.store.attendanceAlerts(f.admin.user_id);assert.equal(rows.find(r=>r.id===a.id).signal,'corrected');assert.equal((await f.store.attendanceAlert(f.admin.user_id,a.id)).history.length,1);assert.equal(rows.filter(r=>r.signal==='active').length,1);
});
test('Turmas isoladas, sem marcação, justificativa, retorno e inatividade não geram falsos alertas',async t=>{
 const f=await fixture(t);await f.lesson(0,'absent');await f.lesson(1,'absent',f.other);await f.lesson(2,'absent');assert.equal((await f.store.attendanceAlerts(f.admin.user_id)).length,0);await f.lesson(3);await f.lesson(4,'absent');assert.equal((await f.store.attendanceAlerts(f.admin.user_id)).length,0);await f.lesson(5,'absent');await f.lesson(6,'absent');assert.equal((await f.store.attendanceAlerts(f.admin.user_id))[0].signal,'active');await f.lesson(7,'present');assert.equal((await f.store.attendanceAlerts(f.admin.user_id))[0].signal,'returned');
});
test('Relatório distingue ausência de dados, filtra núcleo/turma e exclui cancelamentos',async t=>{
 const f=await fixture(t);const c=await f.lesson(0,'present');await f.lesson(1,'absent');await f.lesson(2,'justified');await f.lesson(3);await f.lesson(4,'absent',f.other);
 let r=await f.store.attendanceReport(f.admin.user_id,{from:f.dates[0],to:f.dates[7],unit:'amavale',group_id:f.group.id});assert.deepEqual([r.totals.present,r.totals.absent,r.totals.justified,r.totals.unmarked],[1,1,1,5]);assert.equal(r.summary.find(s=>s.student_id===f.pupils[0].id).frequency,33.3);assert.equal(r.summary.find(s=>s.student_id===f.pupils[1].id).frequency,null);
 await f.store.cancelClass(f.teacher.user_id,c.id,{cancelled:true,reason:'Aula fictícia cancelada'});r=await f.store.attendanceReport(f.admin.user_id,{from:f.dates[0],to:f.dates[7],unit:'amavale',group_id:f.group.id});assert.equal(r.totals.present,0);assert.equal(r.totals.classes,3);await assert.rejects(f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[0].id,status:'absent',version:1}]),{status:400});
 await assert.rejects(f.store.attendanceReport(f.admin.user_id,{from:f.dates[0],to:'2099-01-01'}),{status:400});
});
test('Professor só abre, consulta e lança chamadas de turmas vinculadas',async t=>{
 const f=await fixture(t);assert.equal((await f.store.groups(f.teacher.user_id,'amavale')).length,1);const denied=await f.lesson(0,'present',f.other);await assert.rejects(f.store.createClass(f.teacher.user_id,{group_id:f.other.id,day:f.dates[0]}),{status:403});await assert.rejects(f.store.attendance(f.teacher.user_id,denied.id),{status:403});await assert.rejects(f.store.markAttendance(f.teacher.user_id,denied.id,[{id:f.pupils[0].id,status:'absent',version:1}]),{status:403});await assert.rejects(f.store.cancelClass(f.teacher.user_id,denied.id,{cancelled:true,reason:'Sem vínculo'}),{status:403});assert.equal((await f.store.attendanceExport(f.teacher.user_id,'amavale',f.dates[0],f.dates[7])).length,0);
});

test('CSV de frequência exclui aulas canceladas e volta a incluí-las após reabertura',async t=>{
 const f=await fixture(t),c=await f.lesson(0,'present');
 assert.equal((await f.store.attendanceExport(f.admin.user_id,'amavale',f.dates[0],f.dates[7])).length,1);
 await f.store.cancelClass(f.teacher.user_id,c.id,{cancelled:true,reason:'Aula cancelada para teste'});
 assert.equal((await f.store.attendanceExport(f.admin.user_id,'amavale',f.dates[0],f.dates[7])).length,0);
 await f.store.cancelClass(f.teacher.user_id,c.id,{cancelled:false,reason:'Aula reaberta após conferência'});
 assert.equal((await f.store.attendanceExport(f.admin.user_id,'amavale',f.dates[0],f.dates[7])).length,1);
});

test('Turma nova não inventa chamadas anteriores ao cadastro; aulas históricas abertas continuam verificáveis',async t=>{
 const f=await fixture(t),db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));
 try{
  db.prepare("UPDATE attendance_monitor_settings SET value=? WHERE key='start_day'").run(f.dates[0]);
  f.store.checkRollcalls(new Date(localDay()+'T23:59:00-03:00'));
  assert.equal(db.prepare('SELECT count(*) n FROM rollcall_issues WHERE day<?').get(localDay()).n,0);
  await f.lesson(0);
  f.store.checkRollcalls(new Date(localDay()+'T23:59:00-03:00'));
  assert.equal(db.prepare('SELECT count(*) n FROM rollcall_issues WHERE day=? AND group_id=?').get(f.dates[0],f.group.id).n,1);
 }finally{db.close()}
});

test('Migração de turma preserva vínculos, versões e o monitoramento de turmas antigas',async t=>{
 const f=await fixture(t),db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));
 // Simulate the legacy schema, which predates both created_day and synchronization.
 db.exec('DROP TRIGGER IF EXISTS sync_class_groups_update; ALTER TABLE class_groups DROP COLUMN created_day');db.close();f.reopen();
 const before=await f.store.group(f.admin.user_id,f.group.id);
 assert.equal(before.created_day,'');assert.deepEqual(before.teachers,[f.teacher.user_id]);assert.equal(before.students.filter(s=>s.enrolled).length,2);
 const updated=await f.store.saveGroup(f.admin.user_id,f.group.id,{...f.data,version:before.version,created_day:'2099-01-01'});
 assert.equal(updated.created_day,'');assert.equal(updated.version,before.version+1);
 f.reopen();assert.equal((await f.store.group(f.admin.user_id,f.group.id)).created_day,'');
});
test('Relatórios e contatos: responsáveis e professores bloqueados; profissionais limitados ao núcleo',async t=>{
 const f=await fixture(t),care=await f.care('psychologist'),other=await f.care('social_worker','valparaiso');for(let i=0;i<3;i++)await f.lesson(i,'absent');const a=(await f.store.attendanceAlerts(f.admin.user_id))[0];
 for(const user of [f.teacher,f.guardian]){const token=await f.login(user.email);for(const url of ['/attendance-report/options','/attendance-alerts','/attendance-alerts/'+a.id,'/attendance-report.xlsx?from='+f.dates[0]+'&to='+f.dates[7]])assert.equal((await f.request(token,url)).status,403)}
 const token=await f.login(care.email);assert.equal((await f.request(token,'/attendance-alerts/'+a.id)).status,200);assert.equal((await f.request(token,'/attendance-report?unit=valparaiso&from='+f.dates[0]+'&to='+f.dates[7])).status,403);assert.equal((await f.request(token,'/rollcall-issues')).status,403);assert.equal((await f.store.attendanceAlerts(other.user_id)).length,0);await assert.rejects(f.store.attendanceAlert(other.user_id,a.id),{status:403});
});
test('Avisos duráveis para cinco perfis, sem alunos no email e sem repetição na quarta falta',async t=>{
 const f=await fixture(t);await f.care('psychologist');await f.care('social_worker');await f.care('psychologist','valparaiso');for(let i=0;i<3;i++)await f.lesson(i,'absent');f.reopen();await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,5);assert.ok(f.mail.every(m=>m.to.length===1&&!m.text.includes('Aluno Alfa')));assert.equal(new Set(f.mail.map(m=>m.key)).size,5);await f.lesson(3,'absent');await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,5);const a=(await f.store.attendanceAlerts(f.admin.user_id))[0];assert.equal((await f.store.attendanceAlert(f.admin.user_id,a.id)).notifications.filter(n=>n.status==='accepted').length,5);
});
test('Revogação de acesso e correção da falta cancelam avisos ainda não enviados',async t=>{
 const f=await fixture(t);const p=await f.care('psychologist');const classes=[];for(let i=0;i<3;i++)classes.push(await f.lesson(i,'absent'));await f.store.setMember(f.admin.user_id,p.user_id,'psychologist',false);await f.store.markAttendance(f.admin.user_id,classes[1].id,[{id:f.pupils[0].id,status:'justified',version:1}]);await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,0);
});
test('Acompanhamento auditado, persistente e protegido contra sobrescrita concorrente',async t=>{
 const f=await fixture(t);for(let i=0;i<3;i++)await f.lesson(i,'absent');const a=(await f.store.attendanceAlerts(f.admin.user_id))[0],p={version:a.version,workflow:'attempted',channel:'phone',outcome:'no_reply',note:'Contato fictício sem resposta',next_contact:localDay()};await f.store.attendanceFollowup(f.sec.user_id,a.id,p);await assert.rejects(f.store.attendanceFollowup(f.admin.user_id,a.id,p),{status:409});f.reopen();const saved=await f.store.attendanceAlert(f.admin.user_id,a.id);assert.equal(saved.owner_email,f.sec.email);assert.equal(saved.history.length,1);assert.equal(saved.history[0].note,p.note);assert.equal(saved.workflow,'attempted');
});

for(const role of ['psychologist','social_worker'])test('Acompanhamento HTTP '+role+': resposta inclui contato salvo e leitura após reinício preserva todos os campos',async t=>{
 const f=await fixture(t);for(let i=0;i<3;i++)await f.lesson(i,'absent');const professional=await f.care(role),token=await f.login(professional.email),a=(await f.store.attendanceAlerts(professional.user_id))[0];
 const payload={version:a.version,workflow:'contacted',channel:'whatsapp',outcome:'reached',note:'Contato fictício. Família combinou retorno.\nRevisar na próxima semana.',next_contact:localDay()};
 const response=await f.request(token,'/attendance-alerts/'+a.id,'POST',payload);assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');const {alert:saved}=await response.json();
 const check=alert=>{assert.equal(alert.history.length,1);for(const key of ['workflow','channel','outcome','note','next_contact'])assert.equal(alert.history[0][key],payload[key]);assert.equal(alert.history[0].actor,professional.user_id);assert.equal(alert.version,a.version+1)};
 check(saved);assert.equal((await f.request(token,'/attendance-alerts/'+a.id,'POST',payload)).status,409);
 f.reopen();const read=await f.request(token,'/attendance-alerts/'+a.id);assert.equal(read.status,200);check((await read.json()).alert);
 const next={...payload,version:saved.version,note:'Novo contato fictício.',channel:'email'};assert.equal((await f.request(token,'/attendance-alerts/'+a.id,'POST',{...next,note:''})).status,400);assert.equal((await f.store.attendanceAlert(professional.user_id,a.id)).history.length,1);
 const other=await f.care(role,'valparaiso'),otherToken=await f.login(other.email);for(const unauthorized of [otherToken,await f.login(f.teacher.email),await f.login(f.guardian.email)]){assert.equal((await f.request(unauthorized,'/attendance-alerts/'+a.id)).status,403);assert.equal((await f.request(unauthorized,'/attendance-alerts/'+a.id,'POST',next)).status,403)}
});
test('Chamada pendente: prazo de uma hora, ocorrência única, email e resolução automática',async t=>{
 const f=await fixture(t),clock=new Date(localDay()+'T17:01:00-03:00');f.store.checkRollcalls(new Date(localDay()+'T15:59:00-03:00'));let db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));assert.equal(db.prepare('SELECT count(*) n FROM rollcall_issues').get().n,0);f.store.checkRollcalls(clock);let issues=db.prepare('SELECT * FROM rollcall_issues').all();assert.equal(issues.length,1);assert.equal(issues[0].expected,2);f.store.checkRollcalls(clock);assert.equal(db.prepare('SELECT count(*) n FROM rollcall_issues').get().n,1);
 const c=await f.store.createClass(f.teacher.user_id,{group_id:f.group.id,day:localDay()});await f.store.markAttendance(f.teacher.user_id,c.id,f.pupils.slice(0,2).map(s=>({id:s.id,status:'present',version:0})));f.store.checkRollcalls(clock);assert.equal(db.prepare('SELECT status FROM rollcall_issues WHERE id=?').get(issues[0].id).status,'resolved');db.close();
});
test('Excel válido em ZIP OOXML: texto literal, Unicode, células numéricas e sem fórmulas injetadas',()=>{
 const b=excelWorkbook([{name:'Presenças',columns:[{key:'name',label:'Aluno'},{key:'n',label:'Presenças'}],rows:[{name:'=HYPERLINK("malicioso") & ação',n:3}]}]);let offset=0;const files={};while(b.readUInt32LE(offset)===0x04034b50){const size=b.readUInt32LE(offset+18),nl=b.readUInt16LE(offset+26),xl=b.readUInt16LE(offset+28),name=b.subarray(offset+30,offset+30+nl).toString(),start=offset+30+nl+xl;files[name]=inflateRawSync(b.subarray(start,start+size)).toString();offset=start+size}assert.match(files['xl/worksheets/sheet1.xml'],/=HYPERLINK/);assert.match(files['xl/worksheets/sheet1.xml'],/&amp; ação/);assert.doesNotMatch(files['xl/worksheets/sheet1.xml'],/<f[ >]/);assert.match(files['xl/worksheets/sheet1.xml'],/<v>3<\/v>/);assert.ok(files['[Content_Types].xml']);
});

test('Migração não concede vínculo por inferência; mantém turmas antigas para revisão',async t=>{
 const f=await fixture(t),db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));db.exec('DROP TABLE group_teachers');db.close();f.reopen();
 assert.deepEqual((await f.store.group(f.admin.user_id,f.group.id)).teachers,[]);let g=await f.store.group(f.admin.user_id,f.group.id);await f.store.saveGroup(f.admin.user_id,g.id,{...f.data,teachers:[f.otherTeacher.user_id],version:g.version});f.reopen();assert.deepEqual((await f.store.group(f.admin.user_id,g.id)).teachers,[f.otherTeacher.user_id]);
});

test('Chamada atrasada avisa professor vinculado, secretaria e administradores, sem duplicar após reinício',async t=>{
 const f=await fixture(t);await f.care('psychologist');const db=new DatabaseSync(path.join(f.dir,'portal.sqlite')),yesterday=f.dates.at(-1);db.prepare("UPDATE attendance_monitor_settings SET value=? WHERE key='start_day'").run(yesterday);db.prepare('UPDATE class_groups SET created_day=?').run(yesterday);db.close();
 const clock=new Date(localDay()+'T19:01:00-03:00');await f.store.deliverRollcallNotices(clock);const first=f.mail.length;assert.ok(first>=4);assert.ok(f.mail.every(m=>[f.admin.email,f.sec.email,f.teacher.email,f.otherTeacher.email].includes(m.to[0])&&m.subject.includes('Chamada pendente')&&!m.text.includes('Aluno Alfa')));assert.equal(f.mail.filter(m=>m.to[0]===f.teacher.email).length,1);f.reopen();await f.store.deliverRollcallNotices(clock);assert.equal(f.mail.length,first);
});

test('Regras de chamada editáveis: limites, concorrência, persistência e permissões HTTP',async t=>{
 const f=await fixture(t),p=await f.store.rollcallSettings(f.admin.user_id);
 assert.equal(p.grace_minutes,60);assert.equal(p.can_edit,true);
 const teacherToken=await f.login(f.teacher.email),adminToken=await f.login(f.admin.email),guardianToken=await f.login(f.guardian.email);
 assert.equal((await f.request(teacherToken,'/rollcall-issues')).status,200);
 assert.equal((await f.request(guardianToken,'/rollcall-issues')).status,403);
 for(const token of [teacherToken,guardianToken])assert.equal((await f.request(token,'/rollcall-settings','POST',p)).status,403);
 assert.equal((await f.request(adminToken,'/rollcall-settings','POST',{...p,grace_minutes:-1})).status,400);
 assert.equal((await f.request(adminToken,'/rollcall-settings','POST',{...p,teacher_email:'true'})).status,400);
 const saved=await f.store.saveRollcallSettings(f.admin.user_id,{...p,grace_minutes:15,repeat_hours:48,max_notices:3});
 assert.equal(saved.version,p.version+1);await assert.rejects(f.store.saveRollcallSettings(f.admin.user_id,p),{status:409});f.reopen();assert.equal((await f.store.rollcallSettings(f.admin.user_id)).grace_minutes,15);
});

test('Prazo configurável, isolamento do professor e conclusão imediata sem inventar faltas',async t=>{
 const f=await fixture(t),db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));try{
 await f.store.saveRollcallSettings(f.admin.user_id,{...await f.store.rollcallSettings(f.admin.user_id),grace_minutes:0});
 // Policy reconciliation uses the real clock; isolate the boundary under test.
 db.exec('DELETE FROM rollcall_notices; DELETE FROM rollcall_issues');
 f.store.checkRollcalls(new Date(localDay()+'T15:59:00-03:00'));assert.equal(db.prepare('SELECT count(*) n FROM rollcall_issues').get().n,0);
 const clock=new Date(localDay()+'T19:01:00-03:00');f.store.checkRollcalls(clock);
 let own=await f.store.rollcallIssues(f.teacher.user_id,{},clock);assert.equal(own.length,1);assert.equal(own[0].group_id,f.group.id);assert.ok(own[0].notifications.every(n=>n.recipient_id===f.teacher.user_id));
 const c=await f.store.createClass(f.teacher.user_id,{group_id:f.group.id,day:localDay()});
 await f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[0].id,status:'present',version:0}]);assert.equal(db.prepare('SELECT status FROM rollcall_issues WHERE group_id=?').get(f.group.id).status,'open');
 assert.equal(db.prepare("SELECT count(*) n FROM attendance WHERE status='absent'").get().n,0);
 await f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[1].id,status:'justified',version:0}]);assert.equal(db.prepare('SELECT status FROM rollcall_issues WHERE group_id=?').get(f.group.id).status,'resolved');
 await f.store.deliverRollcallNotices(clock);assert.equal(f.mail.filter(m=>m.to[0]===f.teacher.email).length,0);
 }finally{db.close()}
});

test('Pausa noturna, repetição limitada, parada por conclusão e suspensão global',async t=>{
 const f=await fixture(t),db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));try{
 db.prepare('UPDATE class_groups SET weekdays=?').run(JSON.stringify([new Date(localDay()+'T12:00:00Z').getUTCDay()]));
 const night=new Date(localDay()+'T23:00:00-03:00'),morning=new Date(+night+9*3600000);
 await f.store.deliverRollcallNotices(night);assert.equal(f.mail.length,0);
 await f.store.deliverRollcallNotices(morning);assert.equal(f.mail.length,6);
 await f.store.deliverRollcallNotices(new Date(+morning+23*3600000));assert.equal(f.mail.length,6);
 await f.store.deliverRollcallNotices(new Date(+morning+24*3600000));assert.equal(f.mail.length,12);
 await f.store.deliverRollcallNotices(new Date(+morning+48*3600000));assert.equal(f.mail.length,12);assert.equal(new Set(f.mail.map(m=>m.key)).size,12);
 await f.store.saveRollcallSettings(f.admin.user_id,{...await f.store.rollcallSettings(f.admin.user_id),enabled:false,max_notices:5});
 await f.store.deliverRollcallNotices(new Date(+morning+72*3600000));assert.equal(f.mail.length,12);
 }finally{db.close()}
});

test('Cancelamento, revogação e retirada do vínculo impedem email ao professor',async t=>{
 const f=await fixture(t),clock=new Date(localDay()+'T19:00:00-03:00');f.store.checkRollcalls(clock);
 let g=await f.store.group(f.admin.user_id,f.group.id);await f.store.saveGroup(f.admin.user_id,g.id,{...f.data,teachers:[f.otherTeacher.user_id],version:g.version});
 assert.equal((await f.store.rollcallIssues(f.teacher.user_id,{},clock)).length,0);await f.store.deliverRollcallNotices(clock);assert.equal(f.mail.filter(m=>m.to[0]===f.teacher.email).length,0);
 g=await f.store.group(f.admin.user_id,f.group.id);await f.store.saveGroup(f.admin.user_id,g.id,{...f.data,version:g.version});
 const c=await f.store.createClass(f.teacher.user_id,{group_id:g.id,day:localDay()});await f.store.cancelClass(f.teacher.user_id,c.id,{cancelled:true,reason:'Aula não ocorreu por teste'});
 await f.store.deliverRollcallNotices(clock);assert.equal(f.mail.filter(m=>m.to[0]===f.teacher.email).length,0);
 await f.store.cancelClass(f.teacher.user_id,c.id,{cancelled:false,reason:'Correção do cancelamento de teste'});await f.store.setMember(f.admin.user_id,f.teacher.user_id,'teacher',false);
 await f.store.deliverRollcallNotices(clock);assert.equal(f.mail.filter(m=>m.to[0]===f.teacher.email).length,0);
});

test('Falha de rede tenta novamente com a mesma chave e após 23h exige conferência',async t=>{
 const f=await fixture(t,{transport:async()=>{throw Error('falha simulada')}}),clock=new Date(localDay()+'T19:00:00-03:00');
 await f.store.deliverRollcallNotices(clock);assert.equal(f.mail.length,6);const keys=f.mail.map(m=>m.key);
 await f.store.deliverRollcallNotices(new Date(+clock+60000));assert.equal(f.mail.length,6);
 await f.store.deliverRollcallNotices(new Date(+clock+300000));assert.equal(f.mail.length,12);assert.deepEqual(f.mail.slice(6).map(m=>m.key),keys);
 const db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));try{db.prepare('UPDATE class_groups SET weekdays=?').run('[]');await f.store.deliverRollcallNotices(new Date(+clock+23*3600000));assert.equal(db.prepare("SELECT count(*) n FROM rollcall_notices WHERE status='review'").get().n,6);assert.equal(f.mail.length,12)}finally{db.close()}
});

test('Dois processos, recuperação de lease e migração não duplicam aviso aceito',async t=>{
 const f=await fixture(t,{transport:async()=>{await new Promise(resolve=>setTimeout(resolve,10));return Response.json({id:randomUUID()})}}),clock=new Date(localDay()+'T19:00:00-03:00');
 const other=createSqliteStore(f.env,{transport:f.transport});try{await Promise.all([f.store.deliverRollcallNotices(clock),other.deliverRollcallNotices(clock)])}finally{other.close()}
 assert.equal(f.mail.length,6);assert.equal(new Set(f.mail.map(m=>m.key)).size,6);
 const db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));try{
  assert.equal(db.prepare('SELECT count(*) n FROM rollcall_notice_history').get().n,6);
  db.exec("UPDATE rollcall_notices SET send_count=0 WHERE status='accepted'");f.reopen();await f.store.deliverRollcallNotices(clock);assert.equal(f.mail.length,6);
  db.prepare("UPDATE rollcall_notices SET status='sending',send_count=0,last_sent=0,attempts=1,first_attempt=?,lease_until=?,claim_token='interrupted' WHERE recipient_id=?").run(+clock,+clock+120000,f.teacher.user_id);
  await f.store.deliverRollcallNotices(new Date(+clock+60000));assert.equal(f.mail.length,6);
  await f.store.deliverRollcallNotices(new Date(+clock+120000));assert.equal(f.mail.length,7);assert.ok(f.mail.slice(0,6).some(m=>m.key===f.mail[6].key));
 }finally{db.close()}
});

test('Servidor sem email mantém a pendência visível sem afirmar envio',async t=>{
 const f=await fixture(t);f.env.RESEND_API_KEY='';const clock=new Date(localDay()+'T19:00:00-03:00');await f.store.deliverRollcallNotices(clock);
 assert.equal(f.mail.length,0);assert.equal((await f.store.rollcallSettings(f.admin.user_id)).mail_configured,false);
 const rows=await f.store.rollcallIssues(f.teacher.user_id,{},clock);assert.equal(rows.length,1);assert.equal(rows[0].notifications[0].status,'pending');assert.equal(rows[0].notifications[0].send_count,0);
});

test('Prazo inicial de 12 horas atravessa a meia-noite e não envia lembrete antecipado',async t=>{
 const f=await fixture(t,{keepDefaultPolicy:true}),p=await f.store.rollcallSettings(f.admin.user_id);assert.equal(p.grace_minutes,720);
 const before=new Date(localDay()+'T23:59:00-03:00');await f.store.deliverRollcallNotices(before);assert.equal(f.mail.length,0);
 const early=await f.store.rollcallIssues(f.teacher.user_id,{},before);assert.equal(early.length,1);assert.equal(early[0].within_grace,true);assert.equal(early[0].notifications.length,0);
 const nextDay=new Date(+new Date(localDay()+'T12:00:00Z')+86400000).toISOString().slice(0,10);
 const boundary=new Date(nextDay+'T04:00:00-03:00');await f.store.deliverRollcallNotices(boundary);assert.equal(f.mail.length,0);
 assert.equal((await f.store.rollcallIssues(f.teacher.user_id,{},boundary)).length,1);
 await f.store.deliverRollcallNotices(new Date(nextDay+'T08:00:00-03:00'));assert.equal(f.mail.filter(m=>m.to[0]===f.teacher.email).length,1);
 // Increasing the grace period also postpones an already-created occurrence.
 await f.store.saveRollcallSettings(f.admin.user_id,{...p,grace_minutes:1440});
 const rows=await f.store.rollcallIssues(f.teacher.user_id,{},new Date(nextDay+'T08:01:00-03:00'));assert.equal(rows[0].within_grace,true);
});

test('Nova tentativa preserva o conteúdo enviado mesmo com progresso parcial da chamada',async t=>{
 let failed=true;const f=await fixture(t,{transport:async()=>{if(failed)throw Error('tempo esgotado');return Response.json({id:randomUUID()})}}),clock=new Date(localDay()+'T19:00:00-03:00');
 await f.store.deliverRollcallNotices(clock);const before=f.mail.find(m=>m.to[0]===f.teacher.email);
 const c=await f.store.createClass(f.teacher.user_id,{group_id:f.group.id,day:localDay()});await f.store.markAttendance(f.teacher.user_id,c.id,[{id:f.pupils[0].id,status:'present',version:0}]);
 failed=false;await f.store.deliverRollcallNotices(new Date(+clock+300000));const after=f.mail.filter(m=>m.to[0]===f.teacher.email).at(-1);
 assert.equal(after.key,before.key);assert.equal(after.text,before.text);
});


test('Aviso de faltas: professor limitado à turma, profissionais ao núcleo e secretaria geral aos três',async t=>{
 const f=await fixture(t),psy=await f.care('psychologist'),other=await f.care('social_worker','valparaiso');
 for(let i=0;i<3;i++){await f.lesson(i,'absent');await f.lesson(i,'absent',f.other)}
 for(const u of [f.admin,f.sec,psy])assert.equal((await f.store.absenceAttention(u.user_id)).alerts.length,2);
 const own=await f.store.absenceAttention(f.teacher.user_id);assert.equal(own.alerts.length,1);assert.equal(own.alerts[0].group_id,f.group.id);assert.equal('contact' in own.alerts[0],false);assert.equal('history' in own.alerts[0],false);
 assert.equal((await f.store.absenceAttention(other.user_id)).alerts.length,0);
 await assert.rejects(f.store.absenceAttention(f.guardian.user_id),{status:403});
 const token=await f.login(f.teacher.email);const response=await f.request(token,'/attendance-alerts/attention');assert.equal(response.status,200);assert.equal((await response.json()).alerts.length,1);
 await f.store.saveGroup(f.admin.user_id,f.group.id,{...f.data,teachers:[f.otherTeacher.user_id],version:(await f.store.group(f.admin.user_id,f.group.id)).version});
 assert.equal((await f.store.absenceAttention(f.teacher.user_id)).alerts.length,0);
 f.mail.length=0;await f.store.deliverAttendanceNotices();assert.equal(f.mail.filter(m=>m.to[0]===f.teacher.email).length,0);
});

test('Aviso visual de faltas encerra por correção, retorno ou providência encerrada; histórico permanece',async t=>{
 const f=await fixture(t);for(let i=0;i<3;i++)await f.lesson(i,'absent');let a=(await f.store.attendanceAlerts(f.admin.user_id))[0];
 assert.equal((await f.store.absenceAttention(f.sec.user_id)).alerts.length,1);
 await f.store.attendanceFollowup(f.sec.user_id,a.id,{version:a.version,workflow:'closed',channel:'internal',outcome:'other',note:'Conferência fictícia concluída'});
 assert.equal((await f.store.absenceAttention(f.teacher.user_id)).alerts.length,0);await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,0);
 assert.equal((await f.store.attendanceAlert(f.admin.user_id,a.id)).history.length,1);
 await f.lesson(3,'present');assert.equal((await f.store.attendanceAlerts(f.admin.user_id))[0].signal,'returned');
});

test('Email de faltas mantém o mesmo conteúdo em nova tentativa mesmo após mudança de limite',async t=>{
 const f=await fixture(t,{transport:async()=>{throw Error('timeout')}});for(let i=0;i<4;i++)await f.lesson(i,'absent');await f.store.deliverAttendanceNotices();const before=f.mail.find(m=>m.to[0]===f.teacher.email);assert.ok(before);
 const policy=await f.store.absencePolicy(f.admin.user_id),preview=await f.store.previewAbsencePolicy(f.admin.user_id,{threshold:4,version:policy.version});await f.store.saveAbsencePolicy(f.admin.user_id,{threshold:4,version:policy.version,preview_token:preview.preview_token,reason:'Mudança fictícia de critério'});
 const db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));db.exec('UPDATE attendance_notices SET next_attempt=0');db.close();await f.store.deliverAttendanceNotices();const after=f.mail.filter(m=>m.to[0]===f.teacher.email).at(-1);assert.equal(after.key,before.key);assert.equal(after.text,before.text);
});


test('Faltas: dois alunos geram um resumo por destinatário; reinício não repete nem inclui nomes',async t=>{
 const f=await fixture(t);for(let i=0;i<3;i++){const c=await f.lesson(i,'absent');await f.store.markAttendance(f.admin.user_id,c.id,[{id:f.pupils[1].id,status:'absent',version:0}]);}
 await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,3);assert.ok(f.mail.every(m=>m.text.includes('2 novo(s) alerta(s)')&&!m.text.includes('Aluno')));
 const db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));assert.equal(db.prepare("SELECT count(*) n FROM attendance_notices WHERE status='accepted'").get().n,6);db.close();
 f.reopen();await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,3);
});

test('Faltas: cota diária preserva os três resumos, atravessa reinício e entrega sem duplicar',async t=>{
 const base=Date.parse(localDay()+'T12:00:00Z');t.mock.timers.enable({apis:['Date'],now:base});let limited=true;
 const f=await fixture(t,{transport:async()=>limited?Response.json({name:'daily_quota_exceeded'},{status:429}):Response.json({id:randomUUID()})});
 for(let i=0;i<3;i++)await f.lesson(i,'absent');await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,1);
 let db=new DatabaseSync(path.join(f.dir,'portal.sqlite'));const pending=db.prepare('SELECT * FROM attendance_mail_batches').all();assert.equal(pending.length,3);assert.ok(pending.every(n=>n.state==='pending'&&n.attempts===0&&n.first_attempt===0));db.close();
 f.reopen();await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,1);limited=false;t.mock.timers.setTime(new Date(base).setUTCHours(24,0,6,0));await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,4);
 await f.store.deliverAttendanceNotices();assert.equal(f.mail.length,4);assert.equal(f.mail[0].key,f.mail[1].key);
});
