import {createHash} from 'node:crypto';
import {fail} from './portal-domain.mjs';
import {localDay} from './professional-tools.mjs';

export function absencePolicy({db,get,all,run,tx,requireRole,audit,impact,onChange}) {
 db.exec(`CREATE TABLE IF NOT EXISTS absence_policy(id INTEGER PRIMARY KEY CHECK(id=1),threshold INTEGER NOT NULL CHECK(threshold BETWEEN 1 AND 30),version INTEGER NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS absence_policy_history(id INTEGER PRIMARY KEY,version INTEGER NOT NULL,actor TEXT NOT NULL REFERENCES members(user_id),reason TEXT NOT NULL,before_threshold INTEGER NOT NULL,after_threshold INTEGER NOT NULL,created_at TEXT NOT NULL);`);
 // An independent boundary resets absence balances, never the official attendance period.
 for(const [table,columns] of [['absence_policy',['count_from']],['absence_policy_history',['before_count_from','after_count_from']]])for(const column of columns)if(!all('PRAGMA table_info('+table+')').some(c=>c.name===column))db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+" TEXT NOT NULL DEFAULT ''");
 run('INSERT OR IGNORE INTO absence_policy(id,threshold,version,updated_at) VALUES(1,3,1,?)',new Date().toISOString());
 const read=()=>get('SELECT threshold,count_from,version,updated_at FROM absence_policy WHERE id=1');
 const prepare=(actor,p)=>{
  requireRole(actor,['admin']);const old=read();if(!p||!Number.isSafeInteger(p.threshold)||p.threshold<1||p.threshold>30)fail('Informe de 1 a 30 faltas consecutivas.');if(p.version!==old.version)fail('A regra mudou. Reabra a configuração antes de salvar.',409);
  const from=p.count_from===undefined?old.count_from:p.count_from;
  if(typeof from!=='string'||from&&(!/^20\d{2}-\d{2}-\d{2}$/.test(from)||!Number.isFinite(Date.parse(from+'T12:00:00Z'))||new Date(from+'T12:00:00Z').toISOString().slice(0,10)!==from||from>localDay()))fail('Informe uma data válida para reiniciar as faltas, até hoje.');
  return {old,from};
 };
 const digest=(actor,old,threshold,from)=>createHash('sha256').update(JSON.stringify([actor,old.version,threshold,from])).digest('hex');
 return {
  readAbsencePolicy:read,
  async absencePolicy(actor){const m=requireRole(actor,['admin','secretary','psychologist','social_worker']);return {...read(),can_edit:m.role==='admin',history:m.role==='admin'?all('SELECT h.*,m.email AS actor_email FROM absence_policy_history h JOIN members m ON m.user_id=h.actor ORDER BY h.id DESC LIMIT 30'):[]}},
  async previewAbsencePolicy(actor,p){const {old,from}=prepare(actor,p);return {before:old.threshold,after:p.threshold,before_count_from:old.count_from,after_count_from:from,preview_token:digest(actor,old,p.threshold,from),impact:impact(p.threshold,from),message:'A data reinicia somente o saldo de faltas e as sequências de alerta, em todos os núcleos. Presenças, graduação, chamadas pendentes e histórico permanecem. Relatórios por período continuam mostrando as faltas registradas. Contatos e avisos já enviados são preservados. Aulas canceladas ficam fora; presença, justificativa ou marcação desconhecida interrompem a sequência. Novos alertas poderão gerar avisos à equipe.'}},
  async saveAbsencePolicy(actor,p){return tx(()=>{const {old,from}=prepare(actor,p);if(p.preview_token!==digest(actor,old,p.threshold,from))fail('Confira a prévia antes de salvar.');if(typeof p.reason!=='string'||p.reason.trim().length<5||p.reason.length>500||/[\x00-\x1f]/.test(p.reason))fail('Informe o motivo da alteração, de 5 a 500 caracteres.');if(old.threshold===p.threshold&&old.count_from===from)return read();const now=new Date().toISOString();run('UPDATE absence_policy SET threshold=?,count_from=?,version=version+1,updated_at=? WHERE id=1',p.threshold,from,now);run('INSERT INTO absence_policy_history(version,actor,reason,before_threshold,after_threshold,before_count_from,after_count_from,created_at) VALUES(?,?,?,?,?,?,?,?)',old.version+1,actor,p.reason.trim(),old.threshold,p.threshold,old.count_from,from,now);audit(actor,'absence.policy.updated:v'+(old.version+1));onChange();return read()})}
 };
}
