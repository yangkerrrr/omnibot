import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { configuredGuildId } from './guild-scope.js';
import { db } from './db.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const randomCode = () => randomBytes(5).toString('hex').toUpperCase();

export function createLauncherPairCode(ticketId: string, userId: string) {
  const ticket = db.prepare("SELECT id FROM tickets WHERE id=? AND creator_id=? AND guild_id=? AND status='open'").get(ticketId,userId,configuredGuildId());
  if (!ticket) throw new Error('Only the ticket creator can pair a launcher from an open ticket.');
  const code = randomCode();
  const now = Date.now();
  db.prepare('DELETE FROM launcher_pair_codes WHERE expires_at<=?').run(now);
  db.prepare('INSERT INTO launcher_pair_codes(code_hash,ticket_id,user_id,expires_at) VALUES (?,?,?,?)').run(hash(code),ticketId,userId,now+10*60*1000);
  return code;
}

function authenticated(req: Request, res: Response) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i,'');
  if (!token) { res.status(401).json({error:'Launcher session required.'}); return null; }
  const pair = db.prepare(`SELECT p.ticket_id,p.user_id,p.launcher_id FROM launcher_pairs p JOIN tickets t ON t.id=p.ticket_id
    WHERE p.token_hash=? AND t.guild_id=? AND t.status='open'`).get(hash(token),configuredGuildId()) as any;
  if (!pair) { res.status(401).json({error:'Launcher session is invalid or its support ticket is closed.'}); return null; }
  return pair;
}

export function registerLauncherSupportApi(app: Express) {
  app.post('/api/launcher/pair',(req,res)=>{
    const code=String(req.body?.code||'').replace(/\s/g,'').toUpperCase();
    const launcherId=String(req.body?.launcherId||'');
    if(!/^[A-F0-9]{10}$/.test(code)||!/^[A-F0-9-]{36}$/i.test(launcherId))return res.status(400).json({error:'Enter the 10-character ticket code from Discord.'});
    const row=db.prepare('SELECT ticket_id,user_id,expires_at FROM launcher_pair_codes WHERE code_hash=?').get(hash(code)) as any;
    if(!row||row.expires_at<Date.now())return res.status(400).json({error:'Pairing code is invalid or expired. Generate a new code from the open ticket.'});
    const ticket=db.prepare("SELECT id FROM tickets WHERE id=? AND creator_id=? AND guild_id=? AND status='open'").get(row.ticket_id,row.user_id,configuredGuildId());
    if(!ticket)return res.status(400).json({error:'The linked support ticket is no longer open.'});
    db.prepare('DELETE FROM launcher_pair_codes WHERE code_hash=?').run(hash(code));
    const token=randomBytes(32).toString('base64url');
    db.prepare(`INSERT INTO launcher_pairs(ticket_id,user_id,launcher_id,token_hash,created_at) VALUES (?,?,?,?,?)
      ON CONFLICT(ticket_id) DO UPDATE SET user_id=excluded.user_id,launcher_id=excluded.launcher_id,token_hash=excluded.token_hash,created_at=excluded.created_at`).run(row.ticket_id,row.user_id,launcherId,hash(token),Date.now());
    res.json({token,ticketId:row.ticket_id});
  });
  app.get('/api/launcher/poll',(req,res)=>{
    const pair=authenticated(req,res);if(!pair)return;
    db.prepare("UPDATE launcher_actions SET status='expired',result=? WHERE ticket_id=? AND user_id=? AND launcher_id=? AND status IN ('pending','approved') AND expires_at<=?").run(JSON.stringify({error:'Approval request expired.'}),pair.ticket_id,pair.user_id,pair.launcher_id,Date.now());
    const actions=db.prepare("SELECT id,ticket_id,kind,payload,created_at,expires_at FROM launcher_actions WHERE ticket_id=? AND user_id=? AND launcher_id=? AND status='pending' AND expires_at>? ORDER BY created_at LIMIT 10").all(pair.ticket_id,pair.user_id,pair.launcher_id,Date.now()) as any[];
    res.json({ticketId:pair.ticket_id,actions:actions.map(a=>({id:a.id,ticketId:a.ticket_id,kind:a.kind,...JSON.parse(a.payload),expiresAt:a.expires_at}))});
  });
  app.post('/api/launcher/actions/:id/approve',(req,res)=>{
    const pair=authenticated(req,res);if(!pair)return;
    const id=String(req.params.id),approve=req.body?.approve===true;
    const action=db.prepare("SELECT id,ticket_id,kind,payload,expires_at FROM launcher_actions WHERE id=? AND ticket_id=? AND user_id=? AND launcher_id=? AND status='pending' AND expires_at>?").get(id,pair.ticket_id,pair.user_id,pair.launcher_id,Date.now()) as any;
    if(!action)return res.status(404).json({error:'This launcher request has expired or is no longer active.'});
    if(!approve){db.prepare("UPDATE launcher_actions SET status='declined',result=? WHERE id=?").run(JSON.stringify({declined:true}),id);return res.json({declined:true});}
    db.prepare("UPDATE launcher_actions SET status='approved' WHERE id=?").run(id);
    res.json({action:{id:action.id,ticketId:action.ticket_id,kind:action.kind,...JSON.parse(action.payload)}});
  });
  app.post('/api/launcher/actions/:id/result',(req,res)=>{
    const pair=authenticated(req,res);if(!pair)return;
    const id=String(req.params.id);
    const action=db.prepare("SELECT id FROM launcher_actions WHERE id=? AND ticket_id=? AND user_id=? AND launcher_id=? AND status='approved' AND expires_at>?").get(id,pair.ticket_id,pair.user_id,pair.launcher_id,Date.now());
    if(!action)return res.status(404).json({error:'This launcher request has expired or is no longer active.'});
    const status=String(req.body?.status||'');
    if(!['completed','failed'].includes(status))return res.status(400).json({error:'Unsupported action result.'});
    const serialized=JSON.stringify(req.body?.result??{status});
    if(serialized.length>45000)return res.status(413).json({error:'Launcher result is too large.'});
    const updated=db.prepare("UPDATE launcher_actions SET status=?,result=? WHERE id=? AND status='approved'").run(status,serialized,id);
    if(updated.changes===0)return res.status(409).json({error:'Action was not approved or was already handled.'});
    res.json({ok:true});
  });
  app.delete('/api/launcher/pair',(req,res)=>{
    const pair=authenticated(req,res);if(!pair)return;
    db.prepare('DELETE FROM launcher_pairs WHERE ticket_id=? AND launcher_id=?').run(pair.ticket_id,pair.launcher_id);
    db.prepare("UPDATE launcher_actions SET status='expired',result=? WHERE ticket_id=? AND status='pending'").run(JSON.stringify({error:'Launcher was unlinked.'}),pair.ticket_id);
    res.json({ok:true});
  });
}

const labels: Record<string,string> = {
  list_instances:'list this launcher’s game instances',
  list_mods:'share the installed mod list',
  share_latest_log:'anonymize and upload the latest Minecraft log to mclo.gs',
  change_memory:'change this instance’s memory allocation'
};

export async function requestLauncherAction(ticketId:string,userId:string,kind:string,payload:Record<string,unknown>,waitMs=120_000,onQueued?:(kind:string)=>Promise<void>) {
  if(!labels[kind])return {error:'That launcher action is not supported.'};
  const pair=db.prepare(`SELECT p.launcher_id FROM launcher_pairs p JOIN tickets t ON t.id=p.ticket_id WHERE p.ticket_id=? AND p.user_id=? AND t.creator_id=p.user_id AND t.guild_id=? AND t.status='open'`).get(ticketId,userId,configuredGuildId()) as any;
  if(!pair)return {error:'No launcher is paired with this ticket. Ask the ticket creator to run /ticket link-launcher and enter the code in Launcher Settings → Support.'};
  if(kind==='change_memory'){
    const setting=String(payload.setting||''),value=Number(payload.value);
    if(!['min_memory_mb','max_memory_mb'].includes(setting)||!Number.isInteger(value)||value<512||value>32768)return {error:'Memory changes must specify min_memory_mb or max_memory_mb with an integer between 512 and 32768.'};
    payload={instanceId:String(payload.instanceId||''),setting,value};
  } else if (kind==='list_mods'||kind==='share_latest_log') {
    if(typeof payload.instanceId!=='string'||!payload.instanceId)return {error:'Select an instance first.'};
    payload={instanceId:payload.instanceId};
  } else payload={};
  const id=randomUUID(),now=Date.now();
  db.prepare("INSERT INTO launcher_actions(id,ticket_id,user_id,launcher_id,kind,payload,status,created_at,expires_at) VALUES (?,?,?,?,?,?,'pending',?,?)").run(id,ticketId,userId,pair.launcher_id,kind,JSON.stringify(payload),now,now+waitMs);
  if(onQueued)await onQueued(kind);
  const deadline=now+waitMs;
  while(Date.now()<deadline){
    const current=db.prepare('SELECT status,result FROM launcher_actions WHERE id=?').get(id) as any;
    if(!current||!['pending','approved'].includes(current.status)){
      if(current?.status==='completed')return JSON.parse(current.result||'{}');
      if(current?.status==='declined')return {declined:true,message:'The player declined the launcher request.'};
      return {error:current?.status==='expired'?'The launcher request expired.':'The launcher request failed.',...(current?.result?{details:JSON.parse(current.result)}:{})};
    }
    await new Promise(resolve=>setTimeout(resolve,1500));
  }
  return {pending:true,message:`I asked the player to ${labels[kind]}. Their launcher has not approved it yet; tell them to open Launcher Settings → Support and respond to the pending request.`};
}

export const launcherToolDefinitions:any[]=[
  {type:'function',function:{name:'launcher_list_instances',description:'Request the player to approve sharing a concise list of their installed launcher instances.',parameters:{type:'object',properties:{},additionalProperties:false}}},
  {type:'function',function:{name:'launcher_list_mods',description:'Request player approval to share installed mods from one of their launcher instances. First call launcher_list_instances to obtain an instance id.',parameters:{type:'object',properties:{instanceId:{type:'string'}},required:['instanceId'],additionalProperties:false}}},
  {type:'function',function:{name:'launcher_share_latest_log',description:'Request player approval to anonymize the latest.log and upload it to mclo.gs so it can be used to diagnose the issue. First call launcher_list_instances to obtain an instance id.',parameters:{type:'object',properties:{instanceId:{type:'string'}},required:['instanceId'],additionalProperties:false}}},
  {type:'function',function:{name:'launcher_change_memory',description:'Request player approval to change an instance minimum or maximum memory allocation. This does not execute unless the player approves in the launcher.',parameters:{type:'object',properties:{instanceId:{type:'string'},setting:{type:'string',enum:['min_memory_mb','max_memory_mb']},value:{type:'integer',minimum:512,maximum:32768}},required:['instanceId','setting','value'],additionalProperties:false}}}
];

export async function performLauncherTool(ticketId:string,userId:string,name:string,args:Record<string,unknown>,onQueued?:(kind:string)=>Promise<void>) {
  const kinds:Record<string,string>={launcher_list_instances:'list_instances',launcher_list_mods:'list_mods',launcher_share_latest_log:'share_latest_log',launcher_change_memory:'change_memory'};
  const kind=kinds[name];
  if(!kind)return {error:'Unsupported launcher tool.'};
  return requestLauncherAction(ticketId,userId,kind,args,120_000,onQueued);
}
