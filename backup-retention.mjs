import fs from 'node:fs';
import path from 'node:path';
import {digestFile} from './backup-core.mjs';
import {driveConfigured,driveReader} from './backup-drive.mjs';

const KEEP=6,MAX_CHECKS=16;
const regular=(file,size)=>{
 const s=fs.lstatSync(file,{throwIfNoEntry:false});
 return s?.isFile()&&s.nlink===1&&s.size===size?s:null;
};

// Only indexed encrypted packages in this service's backup directory are candidates.
// Never traverse the objects directory, maintenance snapshots or unindexed files.
export async function releaseDuplicates({env,transport,settings,all,get,audit,target,available}){
 if(!settings.drive_folder||!driveConfigured(env)||!path.isAbsolute(env.PORTAL_DATA_DIR))return;
 const root=path.resolve(env.PORTAL_DATA_DIR),dir=path.join(root,'recovery-backups');
 const safeDir=()=>fs.lstatSync(root).isDirectory()&&fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory();
 if(!safeDir()||await available()>=target)return;
 const rows=all('SELECT * FROM recovery_packages ORDER BY created_at DESC,id DESC');
 const local=rows.filter(p=>/^[a-f0-9-]{36}$/.test(p.id)&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(p.created_at)&&
  p.name==='backup-'+p.created_at.replace(/[-:.]/g,'')+'-'+p.id+'.lpcb'&&
  Number.isSafeInteger(p.size)&&p.size>0&&regular(path.join(dir,p.name),p.size));
 const candidates=local.slice(KEEP).filter(p=>p.state==='drive_verified'&&p.drive_id&&p.drive_verified_at&&
  !p.verified_at&&!p.error&&/^[a-f0-9]{64}$/.test(p.sha256)&&/^[a-f0-9]{32}$/.test(p.md5))
  .sort((a,b)=>b.size-a.size||a.created_at.localeCompare(b.created_at));
 if(!candidates.length)return;
 const verify=await driveReader({env,folderId:settings.drive_folder,transport});
 for(const p of candidates.slice(0,MAX_CHECKS)){
  if(await available()>=target||!safeDir())break;
  const file=path.join(dir,p.name),before=regular(file,p.size);
  if(!before||await digestFile(file)!==p.sha256||!await verify(p))continue;
  // No await between the final checks and unlink. A new report or policy wins.
  if(!safeDir()||get('SELECT version FROM recovery_settings WHERE id=1')?.version!==settings.version)break;
  const row=get('SELECT * FROM recovery_packages WHERE id=?',p.id),now=regular(file,p.size);
  if(!now||['dev','ino','mtimeMs','ctimeMs'].some(k=>now[k]!==before[k])||
   !row||row.verified_at||row.error||!row.drive_verified_at||
   ['state','name','drive_id','sha256','md5','size'].some(k=>row[k]!==p[k]))continue;
  fs.unlinkSync(file);
  audit('system','backup.local_released:'+p.id);
 }
}
