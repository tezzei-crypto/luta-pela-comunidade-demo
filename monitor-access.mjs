import {randomUUID} from 'node:crypto';
import {fail} from './portal-domain.mjs';
import {localDay} from './professional-tools.mjs';

// A roster entry or matching email alone is never a grant. Only the general
// administrator may explicitly link a separate, restricted member account.
export function monitorAccounts({db,get,run,requireRole,audit}){
 db.exec(`CREATE TABLE IF NOT EXISTS monitor_access(
  monitor_id TEXT PRIMARY KEY REFERENCES monitors(id),
  user_id TEXT UNIQUE NOT NULL REFERENCES members(user_id),
  since_day TEXT NOT NULL)`);
 const account=id=>get(`SELECT a.user_id,m.email,m.active,m.role FROM monitor_access a
  JOIN members m USING(user_id) WHERE a.monitor_id=?`,id);
 function saveAccess(actor,id,row,p){
  const previous=account(id);
  if(!previous&&p.portal_access===undefined)return;
  requireRole(actor,['admin']);
  if(p.portal_access!==undefined&&typeof p.portal_access!=='boolean')fail('Confira o acesso do monitor.');
  if(previous&&(previous.role!=='monitor'||previous.email!==row.email))fail('O email de um monitor com conta não pode ser substituído.',409);
  const enabled=p.active&&(p.portal_access??!!previous?.active);
  if(p.portal_access&&!p.active)fail('Ative o monitor antes de liberar o acesso.');
  if(!previous&&!enabled)return;
  if(!row.email||row.email.includes(',')||/[<>;]/.test(row.email))fail('Informe um email individual para liberar o acesso.');
  const user=previous?.user_id||randomUUID();
  if(!previous){
   if(get('SELECT 1 FROM members WHERE lower(email)=?',row.email))fail('Já existe uma conta com esse email. Nenhum acesso foi alterado.',409);
   run("INSERT INTO members(user_id,email,role,active) VALUES(?,?,'monitor',1)",user,row.email);
   run('INSERT INTO monitor_access(monitor_id,user_id,since_day) VALUES(?,?,?)',id,user,localDay());
  }else{
   run('UPDATE members SET active=? WHERE user_id=?',Number(enabled),user);
   if(enabled&&!previous.active)run('UPDATE monitor_access SET since_day=? WHERE monitor_id=?',localDay(),id);
  }
  // Invalidate old codes and sessions on any change of assignment.
  run('DELETE FROM challenges WHERE email=?',row.email);
  run('DELETE FROM sessions WHERE user_id=?',user);
  audit(actor,'monitor.access:'+(enabled?'enabled:':'disabled:')+id);
 }
 return {account,saveAccess};
}
const grants=`SELECT u.unit,a.since_day FROM monitor_access a
 JOIN members m ON m.user_id=a.user_id AND m.active=1 AND m.role='monitor'
 JOIN monitors p ON p.id=a.monitor_id AND p.active=1 AND p.email=m.email
 JOIN monitor_units u ON u.monitor_id=p.id WHERE m.user_id=?`;
export const monitorUnits=(all,actor)=>all(grants+' ORDER BY u.unit',actor).map(r=>r.unit);
export function monitorStart(get,actor,unit){
 const access=get(grants+' AND u.unit=?',actor,unit);
 if(!access)fail('Este núcleo não está autorizado para o monitor.',403);
 return access.since_day;
}
export function monitorLesson(get,actor,lesson){
 const start=monitorStart(get,actor,lesson.unit);
 if(!lesson.group_id||!lesson.day||lesson.day<start||lesson.day>localDay()||
    !get('SELECT 1 FROM class_groups WHERE id=? AND unit=? AND active=1',lesson.group_id,lesson.unit))
  fail('Aula fora da autorização do monitor.',403);
}
