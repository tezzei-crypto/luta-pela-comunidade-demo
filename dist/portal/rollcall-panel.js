import {watchAttention,createAttentionNotice} from './attention.js';
export function startRollcallPanel({api,el,field,action,notice,active,showPanel,openCall}){
 let area,content,settingsForm,settingsBaseline='',rendered='',latest;
 const banner=createAttentionNotice({id:'rollcall-banner',el,action});
 const units={amavale:'Amavale',valparaiso:'Valparaíso','vale-do-carangola':'Vale do Carangola'};
 const labels={open:'Pendente',resolved:'Concluída',cancelled:'Cancelada',closed_without_roster:'Encerrada sem lista'};
 const snapshot=form=>JSON.stringify([...form.elements].filter(e=>e.name).map(e=>[e.name,e.type==='checkbox'?e.checked:e.value]));
 function button(text,fn){const b=el('button',text,{type:'button',class:'secondary'});b.addEventListener('click',action(fn));return b}
 function settingsEditor(s){
  const details=el('details');details.append(el('summary','Configurar avisos de chamada'));
  const form=el('form');settingsForm=form;
  field(form,'Início oficial da frequência','official_start_date',s.official_start_date||'',{type:'date'});field(form,'Motivo da mudança do início oficial','period_reason','');form.append(el('p','Aulas anteriores ficam no histórico como testes, fora dos totais de frequência, graduação e avisos. Alterar a data exige um motivo e fica registrado. Deixe a data vazia para considerar todo o histórico.'));
  const flags=[['enabled','Monitoramento ativo'],['teacher_email','Avisar professores vinculados por email'],['manager_email','Avisar administração e secretaria por email']];
  for(const [name,label]of flags){const box=el('label',undefined,{class:'check-label'}),input=el('input',undefined,{type:'checkbox',name});input.checked=s[name];box.append(input,document.createTextNode(label));form.append(box)}
  for(const [name,label,min,max]of [['grace_hours','Prazo após o fim da aula para avisar (horas)',0,48],['repeat_hours','Intervalo entre lembretes (horas)',1,168],['max_notices','Máximo de emails por pessoa e aula',1,5],['quiet_start','Pausar emails a partir de (hora de Brasília)',0,23],['quiet_end','Retomar emails às (hora de Brasília)',0,23]]){
   const input=field(form,label,name,name==='grace_hours'?s.grace_minutes/60:s[name],{type:'number'});input.min=min;input.max=max;input.step=name==='grace_hours'?0.25:1;input.required=true;
  }
  form.append(el('p','Horas iguais desativam a pausa noturna. O limite é por destinatário e aula, incluindo avisos já enviados. Alterações valem para as pendências existentes. Nenhum lembrete transforma alunos sem marcação em faltosos.'),el('button','Salvar regras dos lembretes'));
  form.addEventListener('submit',action(async()=>{
   const data={version:s.version,official_start_date:form.elements.official_start_date.value,period_reason:form.elements.period_reason.value};for(const [k]of flags)data[k]=form.elements[k].checked;
   data.grace_minutes=Math.round(Number(form.elements.grace_hours.value)*60);
   for(const k of ['repeat_hours','max_notices','quiet_start','quiet_end'])data[k]=Number(form.elements[k].value);
   const saved=await api('/rollcall-settings',{method:'POST',data});notice(saved.message);settingsBaseline=snapshot(form);await refresh(true);
  }));details.append(form);settingsBaseline=snapshot(form);return details;
 }
 function render(data){
  const {issues,settings:s}=data,open=issues.filter(i=>i.status==='open'&&!i.within_grace);
  const previousUnit=content.querySelector('[name=unit]')?.value||'',previousStatus=content.querySelector('[name=status]')?.value||'open';
  content.replaceChildren();if(s.official_start_date)content.append(el('p','Início oficial: '+s.official_start_date.split('-').reverse().join('/')+'. Aulas anteriores são testes e não geram pendências de frequência.',{class:'form-success'}));
  content.append(el('p',`${open.length} com prazo vencido · ${issues.filter(i=>i.status==='open'&&i.within_grace).length} dentro do prazo`,{role:'status','aria-live':'polite'}),el('p','',{id:'rollcall-last-checked',class:'muted'}));
  content.append(el('p',s.enabled?`O painel consulta as chamadas a cada 20 segundos. Emails são verificados a cada ${s.check_interval_minutes} minutos e só podem sair ${s.grace_minutes/60} hora(s) após o término. Até ${s.max_notices} email(s) por destinatário e aula, com intervalo de ${s.repeat_hours} horas.`:'Monitoramento pausado pela administração. As pendências anteriores continuam disponíveis para conferência.',{class:s.enabled?'form-success':'form-error'}));
  if(s.quiet_start!==s.quiet_end)content.append(el('p',`Emails pausados das ${String(s.quiet_start).padStart(2,'0')}h às ${String(s.quiet_end).padStart(2,'0')}h, horário de Brasília. O painel continua disponível.`));
  if(!s.mail_configured)content.append(el('p','Envio de email indisponível: o servidor ainda precisa de configuração. As pendências permanecem visíveis neste painel.',{class:'form-error',role:'status'}));
  if(!s.teacher_email)content.append(el('p','Emails aos professores desativados. A lista no painel permanece disponível.'));
  const availableUnits=active()?.role==='secretary'?Object.fromEntries(Object.entries(units).filter(([u])=>active().units?.includes(u))):units;
  const filters=el('form');const uf=field(filters,'Núcleo','unit','',{options:{'':'Todos os núcleos permitidos',...availableUnits}}),sf=field(filters,'Situação','status','open',{options:{open:'Chamadas a concluir',resolved:'Concluídas',closed_without_roster:'Encerradas sem lista',cancelled:'Canceladas','':'Todas'}});filters.addEventListener('submit',e=>e.preventDefault());content.append(filters);
  const list=el('div');content.append(list);
  const draw=()=>{
   list.replaceChildren();const visible=issues.filter(i=>(!uf.value||i.unit===uf.value)&&(!sf.value||i.status===sf.value));
   if(!visible.length)list.append(el('p','Nenhuma chamada nesta seleção. A verificação considera turmas ativas, dias da semana, alunos matriculados e aulas canceladas.'));
   for(const i of visible){
    const card=el('article',undefined,{class:'report-record'});
    card.append(el('h3',`${i.status==='open'&&i.within_grace?'Dentro do prazo':labels[i.status]} · ${i.label}`),el('p',`${i.day.split('-').reverse().join('/')} · ${i.start_time}–${i.end_time} · ${units[i.unit]||i.unit}`),el('p',`${i.marked} de ${i.expected} alunos com marcação · ${Math.max(0,i.expected-i.marked)} por preencher`),el('p','Professor(es): '+(i.teachers.map(t=>t.name).join(', ')||'Nenhum professor habilitado vinculado')),el('p',i.status==='open'?i.reason:i.status==='resolved'?'Pendência encerrada: todas as marcações foram feitas ou não há alunos a conferir.':'Aula cancelada ou turma desativada.'));
    if(i.status==='open')card.append(el('p','Prazo para concluir: '+new Date(i.notify_after).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' (Brasília).'+(i.within_grace?' Nenhum novo aviso será enviado antes desse prazo.':'')));
    if(i.status==='closed_without_roster'){
     card.querySelectorAll('p')[1].textContent='Frequência individual não informada. Nenhuma presença, falta ou participação para graduação foi atribuída.';
     card.querySelectorAll('p')[3].textContent='Aula realizada, encerrada administrativamente sem lista de participantes.';
    }
    if(i.closure)card.append(el('p','Motivo do encerramento: '+i.closure.reason),el('p','Registro administrativo em '+new Date(i.closure.closed_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' (Brasília). A autoria permanece no histórico.'),el('p','Se a lista for recuperada, abra a chamada e registre as marcações para retomar a conferência normal.'));
    card.append(button(i.status==='closed_without_roster'?'Abrir chamada com lista recuperada':i.status==='open'&&i.can_write!==false?'Preencher chamada':'Consultar chamada',()=>openCall(i)));
    if(s.can_edit&&i.can_close_without_roster){
     const details=el('details'),form=el('form',undefined,{class:'rollcall-closure-form'});details.append(el('summary','Encerrar administrativamente sem lista'));
     form.append(el('p','Somente para aula passada que aconteceu, mas cuja lista não foi recuperada. Encerra a cobrança sem registrar presença, falta ou crédito de graduação. Se a aula não aconteceu, registre o cancelamento na chamada.'));
     const reason=field(form,'Motivo do encerramento sem lista','reason','');reason.required=true;reason.minLength=20;reason.maxLength=1000;
     const label=el('label',undefined,{class:'check-label'}),held=el('input',undefined,{type:'checkbox',name:'held',required:''});label.append(held,document.createTextNode('Confirmo que a aula aconteceu e que não disponho da lista de participantes.'));form.append(label,el('button','Salvar encerramento sem lista'));
     form.addEventListener('submit',action(async()=>{const saved=await api('/rollcall-issues/'+i.id+'/close-without-roster',{method:'POST',data:{reason:reason.value,held:held.checked,expected_updated_at:i.updated_at}});form.reset();notice(saved.message);await refresh(true);}));details.append(form);card.append(details);
    }
    if(!i.teachers.length&&s.can_edit)card.append(button('Conferir professores da turma',()=>showPanel('groups-area')));
    const delivery=el('details');delivery.append(el('summary','Avisos e acompanhamento'));
    if(!i.notifications.length)delivery.append(el('p','Sem destinatário de email nesta ocorrência. Confira os vínculos e as regras de envio.'));
    for(const n of i.notifications){
     const state={pending:'Aguardando envio',retry:'Nova tentativa programada',sending:'Envio em andamento',accepted:'Aceito pelo provedor de email',cancelled:'Novos avisos interrompidos',review:'Conferência do envio necessária'}[n.status]||n.status;
     delivery.append(el('p',`${n.email} · ${state} · ${n.send_count} aviso(s) aceito(s)${n.last_sent?' · último em '+new Date(n.last_sent).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):''}${n.last_error?' · '+n.last_error:''}`));
    }
    delivery.append(el('small','Aceito pelo provedor não confirma leitura nem chegada à caixa de entrada. Ao completar a chamada, os próximos lembretes param. Um email já em processamento pode ainda chegar.'));card.append(delivery);list.append(card);
   }
  };if([...uf.options].some(o=>o.value===previousUnit))uf.value=previousUnit;sf.value=previousStatus;uf.addEventListener('change',draw);sf.addEventListener('change',draw);draw();
  content.append(button('Atualizar chamadas pendentes',()=>refresh(true)));
  if(s.can_edit)content.append(settingsEditor(s));
 }
 function updateBanner(data,stale=false){
  const pending=(data?.issues||[]).filter(i=>i.status==='open').sort((a,b)=>Number(a.within_grace)-Number(b.within_grace)||a.notify_after.localeCompare(b.notify_after)),late=pending.filter(i=>!i.within_grace),first=pending[0];
  banner.update({count:pending.length,stale,level:late.length?'urgent':'warning',title:stale?'Não foi possível atualizar as chamadas':pending.length?`${pending.length} chamada(s) precisam ser concluídas`:'Não há chamadas pendentes; encerramentos sem lista ficam no histórico',
   detail:stale?'O último resultado pode estar desatualizado. Suas marcações foram preservadas; vamos tentar novamente.':`${late.length} com prazo vencido · ${pending.length-late.length} dentro do prazo. Conclua as marcações de todos os alunos e salve.`,
   items:pending.slice(0,2).map(i=>`${i.label} · ${units[i.unit]} · ${i.day.split('-').reverse().join('/')} · ${i.marked}/${i.expected} marcações · ${i.within_grace?'Dentro do prazo':'Prazo vencido'}`),
   primary:stale?'Tentar atualizar':first?(first.can_write===false?'Consultar pendência':'Concluir chamada'):null,open:stale?()=>refresh(true):first?()=>openCall(first):null,secondary:pending.length?'Ver todas as chamadas':null,openAll:()=>showPanel('rollcall-area')});
 }
 const watcher=watchAttention({active,roles:['admin','secretary','teacher'],load:()=>api('/rollcall-issues'),events:['portal:attendance-saved'],onData:data=>{
   latest=data;updateBanner(data);
   if(!area?.isConnected){area=el('section',undefined,{id:'rollcall-area'});area.append(el('h2','Chamadas pendentes'),el('p','Acompanhe aulas sem chamada ou com alunos ainda sem marcação. Abra a chamada, revise e salve. Se a aula não ocorreu, registre o cancelamento com motivo dentro da chamada.'));content=el('div');area.append(content);document.getElementById('team-area').before(area)}
   // The notice still refreshes while settings are being edited.
   if(settingsForm?.isConnected&&(snapshot(settingsForm)!==settingsBaseline||settingsForm.contains(document.activeElement))){checked();return;}
   if([...content.querySelectorAll('.rollcall-closure-form')].some(f=>f.elements.reason.value.trim()||f.elements.held.checked)){checked();return;}
   const key=JSON.stringify(data);if(key!==rendered){render(data);rendered=key}checked();
  },onError:()=>updateBanner(latest,true),onLogout:()=>{area?.remove();banner.remove();area=content=settingsForm=null;settingsBaseline=rendered='';latest=null}});
 function checked(){const label=document.getElementById('rollcall-last-checked');if(label)label.textContent='Última consulta concluída às '+new Date().toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'})+' (Brasília).'}
 function refresh(){return watcher.refresh(true)}
}
