import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {JSDOM} from 'jsdom';
const source=file=>fs.readFileSync(new URL('./dist/portal/'+file,import.meta.url),'utf8');
const tick=()=>new Promise(r=>setTimeout(r,25));
function fixture(t,{role='secretary',missing=false}={}){
 const dom=new JSDOM('<main><div id="workspace-nav-shell"></div><div id="workspace"><section id="team-area"></section></div><div id="notice"></div><select id="class-unit"><option value="amavale">Amavale</option></select></main>',{url:'https://example.test/administracao/',runScripts:'outside-only'}),w=dom.window,ctx=dom.getInternalVMContext(),calls=[],errors=[],model={fail:false};t.after(()=>{w.close();assert.deepEqual(errors,[])});dom.virtualConsole.on('jsdomError',e=>errors.push(e.message));w.HTMLElement.prototype.scrollIntoView=function(){};w.URL.createObjectURL=()=> 'blob:fixture';w.URL.revokeObjectURL=()=>{};
 const data={lesson:{id:'synthetic-class',label:'Turma Fictícia',day:'2026-10-13',time:'15:00',unit:'amavale',cancelled:false},version:0,fingerprint:'synthetic-fingerprint',status:missing?'waiting':'ready',reasons:missing?['Completar 1 marcação(ões) da chamada']:[],summary:{held:true,counts:{roster:1,present:missing?0:1,absent:0,justified:0,unmarked:missing?1:0,visitors:1,total_present:missing?1:2}},students:[{id:'UND1_000001',name:'Aluna Fictícia',status:missing?'unmarked':'present'}],visitors:[{id:'visitor',name:'Visitante Fictício',present:1}],history:[],last_review:null};
 const clone=x=>JSON.parse(JSON.stringify(x));w.api=async(url,o)=>{calls.push({url,...o});if(o&&model.fail)throw Error('Sem conexão; os dados continuam no formulário.');if(url.startsWith('/class-reviews?'))return {tasks:[clone(data)],summary:{pending:['closed_without_roster','closed_without_photo','completed'].includes(data.status)?0:1,closed_without_photo:data.status==='closed_without_photo'?1:0,closed_without_roster:data.status==='closed_without_roster'?1:0,completed:data.status==='completed'?1:0,cancelled:0},notifications:{configured:true,recipients:['sec@example.test']}};if(url==='/class-reviews/synthetic-class'){if(o){data.status=o.data.decision;data.version++;data.last_review={reviewed_by:'Secretaria Fictícia',reviewed_at:new Date().toISOString(),note:o.data.note};return {task:clone(data)}}return clone(data)};if(url.endsWith('/photos'))return {lesson:data.lesson,check:{status:'approved',version:2,attendance_fingerprint:'fixture'},can_review:true,photos:data.summary.photo_id===null?[]:[{id:'photo',caption:'Foto fictícia',created_at:new Date().toISOString()}],history:[]};if(url.endsWith('/photos/photo'))return new w.Blob(['fixture']);throw Error('Unknown '+url)};
 vm.runInContext(`const $=id=>document.getElementById(id);let me={role:${JSON.stringify(role)},user_id:'secretary'};const phoneLinksReady=Promise.resolve({attachPhoneField(){}});const notice=(text)=>document.getElementById('notice').textContent=text;const classUnits={amavale:'Amavale'};const attendanceNames={present:'Presente',absent:'Faltou',justified:'Justificada',unmarked:'Não marcado'};const scopeUnitNames=()=>classUnits;const todayBR=()=> '2026-10-13';const showPanel=id=>document.body.dataset.panel=id;const loadAttendanceGroups=async()=>{};const classDetail=async()=>{};`,ctx);
 const p=source('portal.js');vm.runInContext(p.slice(p.indexOf('function el('),p.indexOf('function notice(')),ctx);vm.runInContext('let fieldSequence=0;'+p.slice(p.indexOf('function field('),p.indexOf('async function detail(')),ctx);vm.runInContext(source('action.js')+'\nconst action=createPortalAction({notice,el});',ctx);vm.runInContext(source('class-evidence.js').replace('export async','async'),ctx);w.fixtureEvidence=vm.runInContext('mountClassEvidence',ctx);vm.runInContext(source('class-review.js').replace("await import('./class-evidence.js')",'({mountClassEvidence:fixtureEvidence})'),ctx);
 return {w,d:w.document,calls,data,model,run:s=>vm.runInContext(s,ctx),async start(){w.document.dispatchEvent(new w.Event('portal:loaded'));await tick()}};
}
test('Interface: três etapas, foto já aprovada, visitantes separados e fechamento retira alerta',async t=>{
 const f=fixture(t);await f.start();assert.equal(f.d.querySelector('#class-review-banner').hidden,false);await f.run("openClassReview('synthetic-class')");const box=f.d.querySelector('#review-detail');assert.match(box.textContent,/1 · Conferir a foto/);assert.match(box.textContent,/2 · Conferir chamada e visitantes/);assert.match(box.textContent,/3 · Conferir resumo e salvar/);assert.match(box.textContent,/1 visitante/);assert.match(box.textContent,/Foto conferida/);assert.equal(box.querySelectorAll('.class-review-form input[type=checkbox]').length,3);
 const form=box.querySelector('.class-review-form');for(const check of form.querySelectorAll('[type=checkbox]'))check.checked=true;form.elements.note.value='Informações conferidas';form.dispatchEvent(new f.w.Event('submit',{bubbles:true,cancelable:true}));await tick();const post=f.calls.find(c=>c.method==='POST');assert.equal(post.data.photo_checked,true);assert.equal(post.data.attendance_checked,true);assert.equal(post.data.summary_checked,true);assert.equal(post.data.fingerprint,'synthetic-fingerprint');assert.equal(f.d.querySelector('#class-review-banner').hidden,true);assert.match(box.textContent,/Conferência completa salva/);assert.equal(f.d.querySelectorAll('#review-list button').length,0);
});
test('Interface: informação incompleta impede concluir, permite pedir correção e mantém texto após falha',async t=>{
 const f=fixture(t,{missing:true});await f.start();await f.run("openClassReview('synthetic-class')");const form=f.d.querySelector('.class-review-form');assert.equal(form.querySelector('button').disabled,true);form.elements.decision.value='needs_changes';form.elements.decision.dispatchEvent(new f.w.Event('change'));assert.equal(form.querySelector('button').disabled,false);assert.equal(form.elements.note.required,true);assert.equal(form.elements.note.minLength,5);assert.equal(form.elements.photo_checked.required,false);
 f.model.fail=true;form.elements.note.value='Confirmar informação com o professor';form.dispatchEvent(new f.w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(form.elements.note.value,'Confirmar informação com o professor');assert.match(form.querySelector('[role=alert]').textContent,/Sem conexão/);assert.equal(form.querySelector('button').disabled,false);const id=f.calls.find(c=>c.method==='POST').data.id;
 f.model.fail=false;form.dispatchEvent(new f.w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(f.calls.filter(c=>c.method==='POST')[1].data.id,id,'retry must preserve request UUID');assert.equal(f.data.status,'needs_changes');
});
test('Interface: professor não recebe conferência da secretaria; tarefa encerrada tem histórico e nenhuma submissão',async t=>{
 const f=fixture(t,{role:'teacher'});await f.start();assert.equal(f.d.querySelector('#class-review-area'),null);assert.equal(f.calls.length,0);
 const g=fixture(t);g.data.status='completed';g.data.last_review={reviewed_by:'Secretaria Fictícia',reviewed_at:new Date().toISOString(),note:'Conferência salva'};await g.start();await g.run("openClassReview('synthetic-class')");assert.match(g.d.querySelector('#review-detail').textContent,/Secretaria Fictícia/);assert.equal(g.d.querySelector('.class-review-form'),null);
});
test('Interface: resposta antiga não substitui tarefa escolhida depois; logout limpa dados',async t=>{
 const f=fixture(t);await f.start();const normal=f.w.api;let release;const gate=new Promise(r=>release=r);f.w.api=async(url,o)=>{if(url==='/class-reviews/old'){await gate;return {...f.data,lesson:{...f.data.lesson,label:'Aula antiga'}}}return normal(url,o)};const old=f.run("openClassReview('old')");await f.run("openClassReview('synthetic-class')");release();await old;assert.doesNotMatch(f.d.querySelector('#review-detail').textContent,/Aula antiga/);f.d.dispatchEvent(new f.w.Event('portal:logout'));assert.equal(f.d.querySelector('#class-review-area'),null);assert.equal(f.d.querySelector('#class-review-banner'),null);
});
test('Interface: falha ao carregar foto impede concluir e permite registrar a correção necessária',async t=>{
 const f=fixture(t);await f.start();const normal=f.w.api;f.w.api=(url,o)=>url.endsWith('/photos/photo')?Promise.reject(Error('Foto indisponível')):normal(url,o);await f.run("openClassReview('synthetic-class')");const form=f.d.querySelector('.class-review-form');assert.equal(form.querySelector('button').disabled,true);assert.match(f.d.querySelector('#review-detail').textContent,/Foto indisponível/);form.elements.decision.value='needs_changes';form.elements.decision.dispatchEvent(new f.w.Event('change'));assert.equal(form.querySelector('button').disabled,false);
});
test('Interface: abrir foto no histórico não reinicia a tarefa nem descarta a visualização',async t=>{
 const f=fixture(t);await f.start();await f.run("openClassReview('synthetic-class')");const photoDetails=[...f.d.querySelectorAll('details')].find(e=>e.querySelector('summary')?.textContent.startsWith('Histórico de fotos'));photoDetails.open=true;const button=photoDetails.querySelector('button');button.click();await tick();assert.equal(f.calls.filter(c=>c.url==='/class-reviews/synthetic-class').length,1);assert.equal(photoDetails.isConnected,true);assert.equal(photoDetails.querySelector('button'),null);assert.ok(photoDetails.querySelector('img'));
});

test('Interface: atalho com ícone e texto abre as tarefas dos visitantes daquela turma',async t=>{
 const f=fixture(t);f.data.visitors[0].intake_status='pending';f.d.body.insertAdjacentHTML('beforeend','<select id="quick-queue-unit"><option value="amavale">Amavale</option></select><select id="intake-filter"><option value="pending">Pendentes</option></select><input id="intake-search">');await f.run('let queueCalls=0;const loadQuickQueue=async()=>{queueCalls++}');await f.start();await f.run("openClassReview('synthetic-class')");const button=f.d.querySelector('.enrollment-shortcut');assert.match(button.textContent,/Completar matrícula dos 1 visitantes/);assert.equal(button.querySelector('svg').getAttribute('aria-hidden'),'true');button.click();await tick();assert.equal(f.d.body.dataset.panel,'quick-intakes-area');assert.equal(f.d.querySelector('#intake-search').value,'Turma Fictícia');assert.equal(await f.run('queueCalls'),1);
});

test('Conferências encerradas sem lista ficam no histórico e não oferecem aprovação',async t=>{
 const f=fixture(t,{missing:true});f.data.status='closed_without_roster';await f.start();
 assert.equal(f.d.querySelector('#class-review-banner').hidden,true);
 assert.equal(f.d.querySelectorAll('#review-list button').length,0);
 assert.match(f.d.querySelector('#review-overview').textContent,/1 encerrada.*sem lista/);
 await f.run("openClassReview('synthetic-class')");
 assert.equal(f.d.querySelector('.class-review-form'),null);
 assert.match(f.d.querySelector('#review-detail').textContent,/sem atribuição de presença ou falta/);
});

test('exceção sem foto na tela é exclusiva da administração e mantém a distinção do histórico',async t=>{
 for(const role of ['admin','secretary']){
  const f=fixture(t,{role});f.data.lesson.day='2026-10-10';f.data.summary.photo_id=null;f.data.status='waiting';f.data.reasons=['Aguardar foto do professor'];
  await f.start();await f.run("openClassReview('synthetic-class')");
  const form=f.d.querySelector('.class-review-form'),e=form.elements;
  if(role==='secretary'){assert.equal(e.missing_photo_confirmed,undefined);continue}
  e.decision.value='closed_without_photo';e.decision.dispatchEvent(new f.w.Event('change'));
  assert.equal(e.photo_checked.required,false);assert.equal(e.photo_checked.parentElement.hidden,true);
  assert.equal(e.note.minLength,20);assert.equal(form.checkValidity(),false);
  e.missing_photo_confirmed.checked=e.attendance_checked.checked=e.summary_checked.checked=true;
  e.note.value='Gestão confirmou que não existe foto disponível.';assert.equal(form.checkValidity(),true);
  form.dispatchEvent(new f.w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  const post=f.calls.find(c=>c.method==='POST');
  assert.equal(post.data.photo_checked,false);assert.equal(post.data.missing_photo_confirmed,true);
  assert.equal(f.d.querySelector('#class-review-banner').hidden,true);
  assert.equal(f.d.querySelector('#review-list button'),null);
  assert.match(f.d.querySelector('#review-detail').textContent,/sem aprovação de foto/);
  assert.match(f.d.querySelector('#review-overview').textContent,/1 encerrada/);
 }
});
