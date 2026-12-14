import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawn} from 'node:child_process';import {once} from 'node:events';import {parse} from 'parse5';
async function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lpc-public-flow-')),child=spawn(process.execPath,['server.mjs'],{cwd:import.meta.dirname,windowsHide:true,env:{...process.env,PORTAL_DATA_DIR:dir,PORTAL_SECRET:'public-test-only-'.repeat(3),BOOTSTRAP_ADMIN_EMAIL:'admin@example.test',RESEND_API_KEY:'',MAIL_FROM:'',PUBLIC_ORIGIN:'',RENDER_EXTERNAL_URL:'',ADDITIONAL_PUBLIC_ORIGINS:'',BOOTSTRAP_STUDENTS_FILE:'',BOOTSTRAP_CONTACTS_FILE:'',BOOTSTRAP_AMAVALE_GROUPS:'false',RENDER:'false',PORT:'0',HOST:'127.0.0.1'},stdio:['ignore','pipe','pipe']});t.after(async()=>{if(child.exitCode===null&&!child.signalCode){const stopped=once(child,'exit');child.kill();await stopped}assert.ok(dir.startsWith(path.join(os.tmpdir(),'lpc-public-flow-')));fs.rmSync(dir,{recursive:true,force:true})});return new Promise((resolve,reject)=>{let out='';child.stdout.on('data',c=>{out+=c;const m=/http:\/\/127\.0\.0\.1:\d+/.exec(out);if(m)resolve(m[0])});child.once('error',reject);child.once('exit',code=>reject(Error('server exit '+code)));setTimeout(()=>reject(Error('server timeout')),10000).unref()})}
const nodes=doc=>{const out=[];function visit(n){out.push(n);for(const c of n.childNodes||[])visit(c)}visit(doc);return out};const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value;
test('Painel publicado serve a versão e todos os recursos privados sem cache antigo',async t=>{const origin=await fixture(t);for(const route of ['/administracao/','/professor/']){const r=await fetch(origin+route);assert.equal(r.headers.get('cache-control'),'no-store');const all=nodes(parse(await r.text())),release=attr(all.find(n=>n.tagName==='html'),'data-portal-release');assert.match(release,/^[a-f0-9]{12}$/);const assets=all.map(n=>attr(n,'src')||attr(n,'href')).filter(u=>u?.startsWith('/portal/')&&/\.(js|css)(\?|$)/.test(u));assert.ok(assets.length>5);for(const asset of assets){assert.equal(new URL(asset,origin).searchParams.get('v'),release);assert.equal((await fetch(origin+asset,{method:'HEAD'})).status,200)}}const publicHtml=await(await fetch(origin+'/')).text();assert.doesNotMatch(publicHtml,/data-portal-release/)});
test('Site público: diretórios sem barra preservam destino, consulta e conteúdo de Amavale; transparência abre a seção',async t=>{const origin=await fixture(t);for(const route of ['/unidades/amavale','/inscricao','/administracao']){const r=await fetch(origin+route+'?nucleo=amavale',{redirect:'manual'});assert.equal(r.status,308);assert.equal(r.headers.get('location'),route+'/?nucleo=amavale');assert.equal((await fetch(origin+route+'?nucleo=amavale')).status,200)}const r=await fetch(origin+'/transparencia/',{redirect:'manual'});assert.equal(r.status,302);assert.equal(r.headers.get('location'),'/#transparencia');const html=await (await fetch(origin+'/unidades/amavale')).text();assert.match(html,/data-site-rendered="\/unidades\/amavale\/"/);assert.match(html,/A vida no núcleo Amavale/);assert.match(html,/Estrada Almirante Paulo Meira/)});
test('Site público: páginas, arquivos e fotos funcionam sem expor rotas privadas',async t=>{const origin=await fixture(t),routes=['/','/unidades/amavale/','/unidades/valparaiso/','/unidades/vale-do-carangola/','/inscricao/','/patrocinar/','/contato/','/agendamento/','/treinamento/','/administracao/','/professor/','/psicologia/','/assistencia-social/'],assets=new Set();for(const route of routes){const r=await fetch(origin+route);assert.equal(r.status,200,route);assert.match(r.headers.get('content-type'),/text\/html/);const doc=parse(await r.text());for(const n of nodes(doc)){if(['script','img','link'].includes(n.tagName)){const u=attr(n,'src')||attr(n,'href');if(u?.startsWith('/'))assets.add(u)}}}for(const asset of assets){const r=await fetch(origin+asset,{method:'HEAD'});assert.equal(r.status,200,asset)}for(const route of ['/api/portal/quick-intakes?unit=amavale','/api/portal/class-reviews','/api/portal/site-editor/pages','/api/portal/students']){assert.equal((await fetch(origin+route)).status,401,route)}for(const image of ['/amavale-infantil.jpeg','/amavale-adolescentes.jpeg','/amavale-pratica.jpeg','/amavale-aula.jpeg']){const r=await fetch(origin+image);assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/image\/jpeg/);assert.ok((await r.arrayBuffer()).byteLength>1000)}assert.deepEqual(await (await fetch(origin+'/api/health')).json(),{ok:true})});

test('Notícias: navegação pública, matéria, compartilhamento e arquivo de imagem',async t=>{
 const origin=await fixture(t);
 const story='/noticias/amavale-estadual-jiu-jitsu/';
 for(const route of ['/','/unidades/amavale/','/inscricao/','/noticias/','/noticias/',story]){
  const res=await fetch(origin+route);
  assert.equal(res.status,200,route);
  const html=await res.text(),doc=nodes(parse(html));
  const nav=doc.find(n=>attr(n,'id')==='main-navigation');
  const links=nodes(nav).filter(n=>n.tagName==='a'&&attr(n,'href')==='/noticias/');
  assert.equal(links.length,1,route);
  assert.equal(attr(links[0],'aria-current'),route===story?'true':route==='/noticias/'?'page':undefined);
  if(route==='/noticias/')assert.ok(doc.some(n=>attr(n,'href')===story));
  if(!route.startsWith('/noticias/'))continue;
  assert.equal(doc.filter(n=>n.tagName==='h1').length,1);
  assert.match(html,/7º lugar geral/);
  assert.match(html,/professor Fernando/i);
  const art=doc.filter(n=>attr(n,'class')==='news-art').map(n=>attr(n,'src'));
  assert.ok(art.includes('/noticias/amavale-estadual.jpg'));
  assert.equal(art.length,route===story?1:5);
  assert.doesNotMatch(html,/WhatsApp Image|codex-clipboard|data:image\/jpeg/);
  if(route===story){
   assert.match(html,/property="og:type" content="article"/);
   assert.match(html,/property="og:image" content="https:\/\/www\.lutapelacomunidade\.com\.br\/noticias\/amavale-estadual\.jpg"/);
   assert.match(html,/href="\/unidades\/amavale\/"/);
  }
 }
 const landing=await (await fetch(origin+'/noticias/')).text();
 for(const [slug,expected] of [
  ['vagas-vale-do-carangola',/Projeto Pequena Tribo/],
  ['jiu-jitsu-valparaiso',/ainda vai confirmar os dias/],
  ['ferias-e-volta-ao-tatame',/16 de dezembro de 2026 a 4 de janeiro de 2027/],
  ['balanco-tatame-2026',/472 presenças/]
 ]){
  const path='/noticias/'+slug+'/',picture='/noticias/'+slug+'.jpg';
  assert.ok(landing.includes('href="'+path+'"'));
  const item=await fetch(origin+path);assert.equal(item.status,200,path);
  const html=await item.text();
  assert.match(html,expected);
  assert.equal(nodes(parse(html)).filter(n=>n.tagName==='h1').length,1);
  assert.match(html,/property="og:type" content="article"/);
  assert.ok(html.includes('property="og:image" content="https://www.lutapelacomunidade.com.br'+picture+'"'));
  assert.doesNotMatch(html,/codex-clipboard|WhatsApp Image|data:image\/jpeg|@gmail/);
  if(slug.startsWith('vagas')||slug.startsWith('jiu-'))assert.ok(html.includes('href="/inscricao/"'));
  if(slug.startsWith('vagas'))assert.match(html,/10h30 às 11h30/);
  const asset=await fetch(origin+picture);assert.equal(asset.status,200);
  assert.equal(asset.headers.get('content-type'),'image/jpeg');
 }
 assert.equal((await fetch(origin+'/noticias/turma-carangola.jpg')).status,200);
 const image=await fetch(origin+'/noticias/amavale-estadual.jpg');
 assert.equal(image.headers.get('content-type'),'image/jpeg');
 assert.ok((await image.arrayBuffer()).byteLength>10000);
 assert.equal((await fetch(origin+'/noticias/noticias.css')).status,200);
 assert.equal((await fetch(origin+'/noticias/inexistente/')).status,404);
 assert.equal((await fetch(origin+'/api/portal/site-editor/pages')).status,401);
 assert.doesNotMatch(await (await fetch(origin+'/administracao/')).text(),/href="\/noticias\/"/);
});
