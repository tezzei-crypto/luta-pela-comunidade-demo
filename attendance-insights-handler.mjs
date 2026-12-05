import {fail} from './portal-domain.mjs';
import {excelWorkbook} from './excel-export.mjs';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(data,status=200)=>Response.json(data,{status,headers});
const names={present:'Presente',absent:'Faltou',justified:'Justificada',unmarked:'Não marcado'};
const units={amavale:'Amavale',valparaiso:'Valparaíso','vale-do-carangola':'Vale do Carangola'};
const cols=o=>Object.entries(o).map(([key,label])=>({key,label,width:['name','class','recorded_by'].includes(key)?36:22}));
export async function handleAttendanceInsights({req,route,method,url,store,actor}){
 if(!route.startsWith('/attendance-report')&&!route.startsWith('/attendance-alert')&&!route.startsWith('/rollcall')&&!route.startsWith('/whatsapp-notices'))return;
 const p=Object.fromEntries(url.searchParams),body=async()=>{try{const p=await req.json();if(!p||typeof p!=='object'||Array.isArray(p))throw Error();return p}catch{fail('Dados inválidos.')}};
 if(route==='/attendance-alerts/attention'&&method==='GET')return json(await store.absenceAttention(actor));
 if(route==='/whatsapp-notices'&&method==='GET')return json({settings:await store.whatsappSettings(actor)});
 if(route==='/whatsapp-notices'&&method==='PATCH')return json({settings:await store.saveWhatsappSettings(actor,await body()),message:'Configuração do WhatsApp salva. Trocar o número pausa os envios até a conexão ser conferida.'});
 if(route==='/whatsapp-notices/recipient'&&method==='PATCH')return json({settings:await store.saveWhatsappRecipient(actor,await body()),message:'Preferência do destinatário salva.'});
 if(route==='/attendance-alerts/settings'&&method==='GET')return json({settings:await store.absencePolicy(actor)});
 if(route==='/attendance-alerts/settings/preview'&&method==='POST')return json(await store.previewAbsencePolicy(actor,await body()));
 if(route==='/attendance-alerts/settings'&&method==='PATCH')return json({settings:await store.saveAbsencePolicy(actor,await body()),message:'Regra e saldo de faltas atualizados. Presenças, graduação e chamadas pendentes preservadas.'});
 if(route==='/attendance-report/options'&&method==='GET')return json(await store.attendanceReportOptions(actor));
 if(route==='/attendance-report'&&method==='GET')return json(await store.attendanceReport(actor,p));
 if(route==='/attendance-report.xlsx'&&method==='GET'){
  const r=await store.attendanceReport(actor,p),book=excelWorkbook([
   {name:'Resumo por aluno',columns:cols({unit:'Unidade',class:'Turma',student_id:'ID do aluno',name:'Aluno',present:'Presenças',absent:'Faltas sem justificativa',justified:'Faltas justificadas',unmarked:'Sem marcação',frequency:'Frequência (%)',completion:'Preenchimento (%)',total:'Aulas na lista'}),rows:r.summary.map(x=>({...x,unit:units[x.unit],frequency:x.frequency??'Sem dados',completion:x.completion??'Sem aulas'}))},
   {name:'Lançamentos',columns:cols({day:'Data da aula',time:'Horário',unit:'Unidade',label:'Turma',student_id:'ID do aluno',name:'Aluno',status:'Situação',cancelled:'Aula cancelada',recorded_by:'Registrado por',updated_at:'Gravação (UTC)'}),rows:r.records.map(x=>({...x,unit:units[x.unit],status:names[x.status],cancelled:x.cancelled?'Sim':'Não'}))},
   {name:'Critérios',columns:cols({item:'Item',value:'Descrição'}),rows:[{item:'Início oficial',value:r.official_start_date||'Todo o histórico'},{item:'Testes',value:'Aulas anteriores ao início oficial não integram os totais nem os alertas; os registros originais são preservados.'},{item:'Reinício do saldo de faltas',value:r.absence_count_from||'Sem reinício separado'},{item:'Histórico de faltas',value:'Este relatório mantém as marcações históricas do período. O reinício afeta somente o saldo atual e as sequências de alertas.'},{item:'Período',value:r.from+' a '+r.to},{item:'Unidade',value:r.unit?units[r.unit]:'Todas as unidades autorizadas'},{item:'Turma',value:r.group_id||'Todas as turmas'},{item:'Exportado em UTC',value:r.generated_at},{item:'Frequência',value:'Presenças / (presenças + faltas + justificadas). Sem marcação não entra no denominador.'},{item:'Cobertura',value:'Somente aulas abertas e suas listas históricas. Aulas canceladas ficam fora dos totais. Registro antigo sem turma contém apenas as marcações salvas.'},{item:'Alerta',value:r.absence_threshold+' faltas sem justificativa consecutivas na mesma turma. Presença, justificativa ou marcação desconhecida interrompem a sequência.'}]}
  ]);return new Response(book,{headers:{...headers,'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="relatorio-presenca.xlsx"'}});
 }
 if(route==='/attendance-alerts'&&method==='GET')return json({alerts:await store.attendanceAlerts(actor,p),recipients:await store.attendanceRecipients(actor,p),threshold:(await store.absencePolicy(actor)).threshold});
 const match=route.match(/^\/attendance-alerts\/([0-9a-f-]{36})$/i);
 if(match&&method==='GET')return json({alert:await store.attendanceAlert(actor,match[1])});
 if(match&&method==='POST'){
  await store.attendanceFollowup(actor,match[1],await body());
  return json({alert:await store.attendanceAlert(actor,match[1]),message:'Acompanhamento registrado. Nenhuma mensagem foi enviada à família.'});
 }
 if(route==='/rollcall-issues'&&method==='GET')return json({issues:await store.rollcallIssues(actor,p),settings:await store.rollcallSettings(actor)});
 const closure=route.match(/^\/rollcall-issues\/([a-f0-9-]{36})\/close-without-roster$/i);
 if(closure&&method==='POST')return json({...await store.closeRollcallWithoutRoster(actor,closure[1],await body()),message:'Pendência encerrada administrativamente sem lista. Nenhuma presença ou falta foi criada.'});
 if(route==='/rollcall-settings'&&method==='POST')return json({settings:await store.saveRollcallSettings(actor,await body()),message:'Regras dos lembretes de chamada salvas.'});
}
