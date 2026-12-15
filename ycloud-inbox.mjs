// Operations via authenticated server shell only. Never use as an HTTP handler.
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {createSqliteStore} from './portal-sqlite.mjs';

const [action,...args]=process.argv.slice(2);
if(!existsSync(join(process.env.PORTAL_DATA_DIR||'','portal.sqlite')))throw Error('Portal indisponível.');
let worker;
const store=createSqliteStore(process.env,{onRollcallInbox:w=>{worker=w},transport:async()=>{throw Error('Sem transporte externo neste processo.')}});
const emit=(...args)=>console.log('INBOX',...args);
try{
 switch(action){
  case 'status': {
   const {routed,enabled,template,configured,matched,units,history}=worker.status();
   emit('route',routed,'enabled',enabled,'matched',matched,'of',configured,template);
   for(const row of units)emit(...row);
   for(const row of history)emit(row.state,row.total);
   break;
  }
  case 'set': emit(worker.configure(args));break;
  case 'list': {
   if(!worker.status().enabled){emit('paused');break}
   const refs=worker.list();
   emit('due',refs.length);
   for(const ref of refs)emit('ref',ref);
   break;
  }
  case 'show': {
   const item=worker.show(args[0]);
   if(!item){emit('blocked');break}
   emit(item.ref,item.template);
   emit('from',item.sender,'to',item.to);
   item.params.forEach((v,i)=>emit(i+1,JSON.stringify(v)));
   break;
  }
  case 'claim': emit(worker.claim(args[0]),args[0]);break;
  case 'finish': emit(worker.finish(args[0],args[1]),args[0]);break;
  default:throw Error('Comando inválido.');
 }
}finally{store.close()}
