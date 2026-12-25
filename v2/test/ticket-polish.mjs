
import {test,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {Events,PermissionFlagsBits} from 'discord.js';
process.env.DATABASE_PATH=':memory:';
process.env.DISCORD_GUILD_ID='120000000000000001';
delete process.env.DISCORD_TOKEN;
delete process.env.GROQ_API_KEY;
const blocked=()=>{throw Error('Unexpected network attempt in synthetic ticket test');};
globalThis.fetch=blocked;
const {default:http}=await import('node:http'),{default:https}=await import('node:https'),{default:net}=await import('node:net');
http.request=blocked;https.request=blocked;net.Socket.prototype.connect=blocked;
const {db,setSetting}=await import('../src/bot/db.ts');
const {client,dmReviewDependencies,publishPanel}=await import('../src/bot/discord.ts');
const {dmReviewQueue}=await import('../src/bot/dm-review.ts');
const guildId=process.env.DISCORD_GUILD_ID,memberId='120000000000000002',staffId='120000000000000003',staffRole='120000000000000004';
const user=(id=memberId)=>({id,username:'synthetic',tag:'Synthetic#0000',bot:false});
let channels,created,createGate,createError,cardError,createdOptions,dmReplies;
let sequence=120000000000010000n;
const category=(id='support',questions=[],requireTopic=0)=>db.prepare('INSERT OR REPLACE INTO categories(id,name,description,emoji,staff_roles,enabled,questions,require_topic) VALUES (?,?,?,?,?,1,?,?)').run(id,'Support','Support route','not-an-emoji',JSON.stringify([staffRole,guildId]),JSON.stringify(questions),requireTopic);
function fakeChannel(id,history=[]){
  const state={id,guildId,url:`https://discord.com/channels/${guildId}/${id}`,posted:[],fetches:[],edits:[],sendAllowed:true,isTextBased:()=>true,isDMBased:()=>false,failPermission:false,failSend:false,failFetch:false};
  state.send=async payload=>{
    if(state.failSend||cardError)throw Error('synthetic internal failure with private details');
    const normalized={...payload,components:payload.components?.map(c=>typeof c.toJSON==='function'?c.toJSON():c)};
    state.posted.push(normalized);return {id:'synthetic-message',createdTimestamp:Date.now()};
  };
  state.messages={fetch:async options=>{
    state.fetches.push(options);
    if(state.failFetch)throw Error('synthetic fetch failure');
    const page=history.filter(m=>!options.before||BigInt(m.id)<BigInt(options.before)).sort((a,b)=>BigInt(a.id)<BigInt(b.id)?1:-1).slice(0,options.limit);
    return new Map(page.map(m=>[m.id,m]));
  }};
  state.permissionOverwrites={
    cache:{get:()=>({allow:{has:bit=>bit===PermissionFlagsBits.SendMessages&&state.sendAllowed===true},deny:{has:bit=>bit===PermissionFlagsBits.SendMessages&&state.sendAllowed===false}})},
    edit:async(id,patch)=>{assert.equal(id,memberId);state.edits.push(patch);if(state.failPermission)throw Error('synthetic permission failure');state.sendAllowed=patch.SendMessages;}
  };
  state.delete=async()=>{channels.delete(id);};
  channels.set(id,state);return state;
}
const guild={id:guildId,roles:{everyone:{id:guildId}},members:{fetch:async id=>({user:user(id)})},channels:{create:async options=>{
  created++;createdOptions.push(options);
  if(createGate)await createGate;
  if(createError)throw createError;
  return fakeChannel(String(120000000000001000n+BigInt(created)));
}}};
const emit=async(event,payload)=>{for(const listener of client.listeners(event))await listener(payload);};
function interaction({command='new',type='command',action,customId,channel,actor=memberId,roles=[],values,fields={}}={}){
  const output={replies:[],edits:[],deferred:0,modal:null};
  const mock={
    id:String(++sequence),guildId,guild,
    channelId:channel?.id||'synthetic-panel',channel,commandName:command,user:user(actor),member:{roles},
    options:{getSubcommand:()=>action,getChannel:()=>channel},customId,values,
    fields:{getTextInputValue:key=>{if(!Object.hasOwn(fields,key))throw Error('missing field');return fields[key];}},
    isChatInputCommand:()=>type==='command',isStringSelectMenu:()=>type==='select',isButton:()=>type==='button',
    isModalSubmit:()=>type==='modal',isRepliable:()=>true,replied:false,deferred:false,
    reply:async payload=>{assert.equal(mock.replied||mock.deferred,false,'reply twice');mock.replied=true;output.replies.push(payload);},
    deferReply:async()=>{assert.equal(mock.replied||mock.deferred,false,'defer twice');mock.deferred=true;output.deferred++;},
    editReply:async payload=>{assert.equal(mock.deferred,true);mock.replied=true;output.edits.push(payload);},
    showModal:async payload=>{mock.replied=true;output.modal=payload.toJSON();}
  };
  return {mock,output,run:()=>emit(Events.InteractionCreate,mock)};
}
function dm(text,id=memberId){
 return {id:String(++sequence),author:user(id),content:text,guildId:null,channelId:`dm-${id}`,channel:{isDMBased:()=>true},attachments:new Map(),stickers:new Map(),embeds:[],reply:async payload=>{dmReplies.push(payload);}};
}
function insertTicket(id='ticket-1',channel=fakeChannel('120000000000008001')){
 db.prepare("INSERT INTO tickets(id,guild_id,channel_id,category_id,creator_id,topic,created_at,last_user_message_at) VALUES (?,?,?,?,?,'synthetic issue',1,10)").run(id,guildId,channel.id,'support',memberId);
 return channel;
}
const ticket=id=>db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
const countOpen=()=>db.prepare("SELECT COUNT(*) c FROM tickets WHERE status='open'").get().c;
const textOf=payload=>typeof payload==='string'?payload:payload?.content||'';
const staffAction=(channel,action,type='command',actor=staffId,roles=[staffRole])=>interaction({command:'ticket',type,action,customId:`ticket:${action}`,channel,actor,roles});
beforeEach(()=>{
 db.exec('DELETE FROM dm_reviews; DELETE FROM transcript_messages; DELETE FROM tickets; DELETE FROM categories; DELETE FROM audit_log;');
 setSetting('max_open_per_user','3');setSetting('dm_review_user_ids','[]');setSetting('disabled_commands','[]');setSetting('log_channel_id','');setSetting('ai_enabled','false');
 channels=new Map();created=0;createdOptions=[];dmReplies=[];createGate=null;createError=null;cardError=false;
 client.channels.fetch=async id=>channels.get(id)||null;
 client.guilds.fetch=async id=>{assert.equal(id,guildId);return guild;};
 category();
});

test('simultaneous /new requests enforce max_open_per_user inside Discord creation lock',async()=>{
 setSetting('max_open_per_user','1');
 let release;createGate=new Promise(r=>release=r);
 const a=interaction(),b=interaction();
 const pendingA=a.run(),pendingB=b.run();
 await new Promise(r=>setImmediate(r));
 assert.equal(created,1);
 release();await Promise.all([pendingA,pendingB]);
 assert.equal(countOpen(),1);assert.equal(created,1);
 const replies=[...a.output.edits,...b.output.edits].map(textOf);
 assert.ok(replies.some(x=>x.includes('private ticket is ready')));
 assert.ok(replies.some(x=>x.includes('already have 1 open ticket')));
 assert.equal(a.output.deferred,1);assert.equal(b.output.deferred,1);
 assert.equal(createdOptions[0].permissionOverwrites.filter(o=>o.id===guildId).length,1);
 assert.ok(createdOptions[0].permissionOverwrites.find(o=>o.id===guildId).deny.includes(PermissionFlagsBits.ViewChannel));
});

test('exact replay of a ticket interaction or legacy DM is suppressed without a second response',async()=>{
 const a=interaction();await Promise.all([a.run(),a.run()]);
 assert.equal(created,1);assert.equal(a.output.edits.length,1);
 const message=dm('synthetic support update');
 await Promise.all([emit(Events.MessageCreate,message),emit(Events.MessageCreate,message)]);
 assert.equal(created,1);assert.equal(dmReplies.length,1);
});

test('ordinary repeated DMs reuse the existing private ticket, without relaying DM content',async()=>{
 await Promise.all([emit(Events.MessageCreate,dm('first private problem')),emit(Events.MessageCreate,dm('second private update'))]);
 assert.equal(created,1);assert.equal(countOpen(),1);assert.equal(dmReplies.length,2);
 assert.ok(dmReplies.some(p=>p.content.includes('already have a private support ticket')));
 const stored=db.prepare('SELECT * FROM tickets').get();
 assert.equal(stored.topic,'first private problem');
 assert.equal(channels.get(stored.channel_id).posted.length,1);
 assert.ok(!JSON.stringify(channels.get(stored.channel_id).posted).includes('second private update'));
});

test('reviewed DM and manual creation share the same lock and reuse the already-created ticket',async()=>{
 setSetting('dm_review_user_ids',JSON.stringify([memberId]));
 let release;createGate=new Promise(r=>release=r);
 const manual=interaction();const a=manual.run();
 await new Promise(r=>setImmediate(r));assert.equal(created,1);
 const b=dmReviewDependencies.open({message_id:'120000000000000099',guild_id:guildId,user_id:memberId},'reviewed support issue');
 await new Promise(r=>setImmediate(r));release();
 const [,reviewedId]=await Promise.all([a,b]);
 assert.equal(created,1);assert.equal(countOpen(),1);assert.equal(db.prepare('SELECT id FROM tickets').get().id,reviewedId.ticketId);assert.equal(reviewedId.reused,true);
});

test('revoked review scope while waiting for the shared creation lock safely frees reservation without external action',async()=>{
 setSetting('dm_review_user_ids',JSON.stringify([memberId]));
 const review=await dmReviewQueue.ingest({messageId:'120000000000000099',guildId,userId:memberId,text:'Can we discuss something?',attachmentCount:0,membershipVerified:true},{open:async()=>assert.fail('ambiguous fixture must not auto-open')});
 let release;createGate=new Promise(r=>release=r);
 const manual=interaction();const a=manual.run();
 await new Promise(r=>setImmediate(r));assert.equal(created,1);
 const b=dmReviewQueue.approveDecision(guildId,review.message_id,'Minecraft launcher crashes.',{...dmReviewDependencies,preflight:async()=>true},'owner','support',review.updated_at);
 await new Promise(r=>setImmediate(r));assert.equal(dmReviewQueue.get(guildId,review.message_id).status,'opening');
 setSetting('dm_review_user_ids','[]');release();
 const [,decision]=await Promise.all([a,b]);
 assert.equal(decision.outcome,'pending');assert.equal(decision.review.status,'pending');
 assert.equal(decision.review.reason,'ticket_preflight_unavailable');assert.equal(created,1);assert.equal(countOpen(),1);
});

test('all five category questions work without topic and every submitted answer persists',async()=>{
 category('support',['First?','Second?','Third?','Fourth?','Fifth?']);
 const opened=interaction();await opened.run();
 assert.equal(opened.output.modal.components.length,5);
 const fields=Object.fromEntries([...Array(5)].map((_,i)=>[`q${i}`,`Answer_${i}_`+'x'.repeat(390)]));
 const modal=interaction({type:'modal',customId:opened.output.modal.custom_id,fields});await modal.run();
 assert.equal(created,1);
 const row=db.prepare('SELECT * FROM tickets').get();
 assert.ok(row.topic.includes(fields.q4));assert.ok(row.topic.includes(fields.q0));
 assert.ok(JSON.stringify(channels.get(row.channel_id).posted).includes(fields.q4));
});

test('topic-required modal caps visible and submitted questions consistently at four',async()=>{
 category('support',['First?','Second?','Third?','Fourth?','Hidden fifth?'],1);
 const opened=interaction();await opened.run();assert.equal(opened.output.modal.components.length,5);
 const modal=interaction({type:'modal',customId:opened.output.modal.custom_id,fields:{topic:'Issue details',q0:'A',q1:'B',q2:'C',q3:'D'}});
 await modal.run();assert.equal(created,1);assert.match(db.prepare('SELECT topic FROM tickets').get().topic,/Fourth\?: D/);
});

test('changed or disabled form never creates a ticket from a stale modal',async()=>{
 category('support',['Original?'],1);
 const opened=interaction();await opened.run();
 category('support',['Different?'],1);
 const stale=interaction({type:'modal',customId:opened.output.modal.custom_id,fields:{topic:'Issue',q0:'Old answer'}});
 await stale.run();assert.match(textOf(stale.output.replies[0]),/form has changed/);assert.equal(created,0);
 const fresh=interaction();await fresh.run();db.prepare("UPDATE categories SET enabled=0 WHERE id='support'").run();
 const disabled=interaction({type:'modal',customId:fresh.output.modal.custom_id,fields:{topic:'Issue',q0:'Answer'}});
 await disabled.run();assert.match(textOf(disabled.output.replies[0]),/no longer available/);assert.equal(created,0);
});

test('deferred creation failure ends spinner privately; welcome card failure does not invite duplicate',async()=>{
 createError=Error('internal secret value');
 const failed=interaction();await failed.run();assert.equal(failed.output.deferred,1);assert.equal(countOpen(),0);
 assert.match(textOf(failed.output.edits[0]),/Something went wrong/);assert.ok(!textOf(failed.output.edits[0]).includes('secret'));
 createError=null;cardError=true;
 const partial=interaction();await partial.run();assert.equal(countOpen(),1);
 assert.match(textOf(partial.output.edits[0]),/private ticket is ready/);
});

test('panel invalid emoji skipped and empty route list fails clearly',async()=>{
 const panel=fakeChannel('120000000000008009');await publishPanel(panel.id);
 const menu=panel.posted[0].components[1].components[0];
 assert.equal(menu.options[0].emoji,undefined);assert.match(JSON.stringify(panel.posted[0]),/Never share passwords/);
 db.exec("UPDATE categories SET enabled=0");await assert.rejects(publishPanel(panel.id),/No support routes/);
});

test('existing buttons obey disabled state, raw role IDs work, @everyone cannot claim, repeated claim is idempotent',async()=>{
 const ch=insertTicket();
 const denied=staffAction(ch,'claim','button',memberId,[guildId]);await denied.run();assert.match(textOf(denied.output.replies[0]),/Only assigned ticket staff/);
 setSetting('disabled_commands',JSON.stringify(['ticket:claim']));
 const old=staffAction(ch,'claim','button');await old.run();assert.match(textOf(old.output.replies[0]),/disabled/);assert.equal(ticket('ticket-1').claimed_by,null);
 const slashDisabled=staffAction(ch,'claim');await slashDisabled.run();assert.equal(slashDisabled.output.replies.length,1);
 setSetting('disabled_commands',JSON.stringify(['ticket']));
 const allDisabled=staffAction(ch,'claim');await allDisabled.run();assert.equal(allDisabled.output.replies.length,1);
 setSetting('disabled_commands','[]');
 const a=staffAction(ch,'claim'),b=staffAction(ch,'claim','button');
 await Promise.all([a.run(),b.run()]);assert.equal(ticket('ticket-1').claimed_by,staffId);
 assert.equal(ch.posted.length,1);assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='ticket.claim'").get().c,1);
 assert.ok([...a.output.edits,...b.output.edits].some(x=>textOf(x).includes('already have')));
});

const history=()=>Array.from({length:250},(_,i)=>{
 const createdTimestamp=1700000000000+i;
 return {id:String(120000000005000000n+BigInt(i)),createdTimestamp,createdAt:new Date(createdTimestamp),author:user(),content:`Synthetic message ${i}`,attachments:new Map(),components:i===0?[{toJSON:()=>({type:17,components:[{type:10,content:'Original intake card'}]})}]:[]};
});
test('full paginated transcript chronological with intake card, attachments, and private reply',async()=>{
 const messages=history();messages[3].attachments.set('a',{url:'https://example.invalid/synthetic.png'});
 const ch=insertTicket('ticket-1',fakeChannel('120000000000008001',messages));
 const i=staffAction(ch,'transcript');await i.run();
 const body=i.output.edits[0].files[0].attachment.toString();
 assert.match(body,/250 messages/);assert.match(body,/Original intake card/);assert.match(body,/synthetic.png/);
 assert.ok(body.indexOf('Synthetic message 0')<body.indexOf('Synthetic message 249'));assert.equal(ch.fetches.length,3);
 assert.equal(i.output.deferred,1);assert.equal(i.output.replies.length,0);assert.equal(ch.posted.length,0);
});

test('failed permission update does not close ticket; archive failure is honest and closed transcript remains available',async()=>{
 const ch=insertTicket('ticket-1',fakeChannel('120000000000008001',history().slice(0,4)));
 ch.failPermission=true;
 const failed=staffAction(ch,'close');await failed.run();
 assert.equal(ticket('ticket-1').status,'open');assert.match(textOf(failed.output.edits[0]),/Something went wrong/);
 assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='ticket.close'").get().c,0);
 ch.failPermission=false;
 const log=fakeChannel('120000000000008020');log.failSend=true;setSetting('log_channel_id',log.id);
 const closeA=staffAction(ch,'close'),closeB=staffAction(ch,'close','button');
 await Promise.all([closeA.run(),closeB.run()]);
 assert.equal(ticket('ticket-1').status,'closed');assert.equal(ch.sendAllowed,false);assert.equal(ch.posted.length,1);
 assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='ticket.close'").get().c,1);
 assert.ok([...closeA.output.edits,...closeB.output.edits].some(x=>textOf(x).includes('no log copy was delivered')));
 const reopened=staffAction(ch,'transcript','button');await reopened.run();
 assert.match(reopened.output.edits[0].files[0].attachment.toString(),/4 messages/);
 const member=staffAction(ch,'transcript','button',memberId,[]);await member.run();assert.match(textOf(member.output.replies[0]),/Only assigned ticket staff/);
});

test('failed history snapshot restores the member permission and leaves ticket open',async()=>{
 const ch=insertTicket();ch.failFetch=true;
 const close=staffAction(ch,'close');await close.run();
 assert.equal(ticket('ticket-1').status,'open');assert.equal(ch.sendAllowed,true);
 assert.deepEqual(ch.edits,[{SendMessages:false},{SendMessages:true}]);assert.equal(ch.posted.length,0);
});

test('successful close archives once; DB close failure restores prior member permission',async()=>{
 const ch=insertTicket('ticket-1',fakeChannel('120000000000008001',history().slice(0,2)));
 const log=fakeChannel('120000000000008020');setSetting('log_channel_id',log.id);
 db.exec("CREATE TEMP TRIGGER prevent_close BEFORE UPDATE OF status ON tickets BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
 try{
  const failed=staffAction(ch,'close');await failed.run();assert.equal(ch.sendAllowed,true);assert.equal(ticket('ticket-1').status,'open');assert.equal(log.posted.length,0);
 }finally{db.exec('DROP TRIGGER prevent_close');}
 const success=staffAction(ch,'close');await success.run();
 assert.equal(ticket('ticket-1').status,'closed');assert.equal(ch.sendAllowed,false);
 assert.equal(log.posted.length,1);assert.match(textOf(success.output.edits[0]),/Transcript delivered/);
});

test('out-of-order member updates do not rewind last message and participants do not trigger support activity',async()=>{
 const ch=insertTicket();
 function event(actor,createdTimestamp){return {id:String(120000000008000000n+BigInt(createdTimestamp)),guildId,guild,author:user(actor),channelId:ch.id,channel:ch,content:'synthetic message',member:{roles:[]},createdTimestamp};}
 await emit(Events.MessageCreate,event(memberId,100));await emit(Events.MessageCreate,event(memberId,60));
 await emit(Events.MessageCreate,event('120000000000000099',200));
 assert.equal(ticket('ticket-1').last_user_message_at,100);
});


test('portal inbox scopes active guild tickets, prioritizes waiting, reports accurate needs-staff stats',async()=>{
 const {registerPortal}=await import('../src/web/api.ts');
 process.env.PORTAL_ACCESS_CODE='synthetic-portal-password';
 const handlers={};
 registerPortal(Object.fromEntries(['get','post','patch','delete'].map(method=>[method,(path,handler)=>{handlers[`${method} ${path}`]=handler;}])));
 const request=async(path,{body={},headers={}}={})=>{
  const out={status:200,body:null};
  await handlers[path]({body,headers},{status(code){out.status=code;return this;},json(data){out.body=data;return this;}});
  return out;
 };
 const insert=db.prepare('INSERT INTO tickets(id,guild_id,channel_id,category_id,creator_id,topic,status,claimed_by,ai_takeover,created_at,last_user_message_at,ai_replied_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
 const rows=[
  ['waiting-new',guildId,'120000000000009001','support',memberId,'new wait','open',null,0,200,200,null],
  ['waiting-old',guildId,'120000000000009002','support',memberId,'older wait','open',null,0,100,100,null],
  ['active-ai',guildId,'120000000000009003','support',memberId,'AI','open',null,1,300,300,301],
  ['claimed',guildId,'120000000000009004','support',memberId,'claimed','open',staffId,0,400,400,null],
  ['closed',guildId,'120000000000009005','support',memberId,'archived','closed',null,0,500,500,null],
  ['former','120000000000000999','120000000000009006','support',memberId,'former guild','open',null,0,900,900,null]
 ];
 for(const row of rows)insert.run(...row);
 assert.equal((await request('get /api/overview')).status,401);
 const login=await request('post /api/login',{body:{code:process.env.PORTAL_ACCESS_CODE}});
 const overview=await request('get /api/overview',{headers:{authorization:`Bearer ${login.body.token}`}});
 assert.equal(overview.status,200);
 const {tickets,stats}=overview.body;
 assert.deepEqual(tickets.map(t=>t.id),['waiting-old','waiting-new','claimed','active-ai','closed']);
 assert.deepEqual([stats.open,stats.unclaimed,stats.ai,stats.ai_takeover],[4,2,1,1]);
 assert.ok(ticket('former'),'former guild record preserved');
 const {filterTickets,lastTicketActivity,ticketChannelUrl}=await import('../portal/ticket-queue.ts');
 assert.deepEqual(filterTickets(tickets,'unclaimed','').map(t=>t.id),['waiting-old','waiting-new']);
 assert.equal(filterTickets(tickets,'all','  OLDER WAIT  ')[0].id,'waiting-old');
 assert.equal(lastTicketActivity({...tickets[0],last_staff_message_at:700,ai_replied_at:600}),700);
 assert.equal(ticketChannelUrl(tickets[0]),`https://discord.com/channels/${guildId}/${tickets[0].channel_id}`);
 assert.equal(ticketChannelUrl({...tickets[0],channel_id:'evil.invalid'}),undefined);
 delete process.env.PORTAL_ACCESS_CODE;
});
