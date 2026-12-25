
import {test,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_PATH=':memory:';
process.env.DISCORD_GUILD_ID='120000000000000001';
process.env.GROQ_API_KEY='synthetic-only-no-network';
delete process.env.DISCORD_TOKEN;
let calls,modelResponse;
// Reject all actual network access in this separate synthetic test process.
const blocked=()=>{throw Error('Unexpected network attempt in AI ticket test');};
globalThis.fetch=blocked;
const {default:http}=await import('node:http'),{default:https}=await import('node:https'),{default:net}=await import('node:net');
http.request=blocked;https.request=blocked;net.Socket.prototype.connect=blocked;
const {default:Groq}=await import('groq-sdk');
Groq.prototype.post=async function(path,options){
  assert.equal(path,'/openai/v1/chat/completions');
  const body=options.body;calls.push(body);
  const content=await modelResponse(body);
  return {id:'synthetic',object:'chat.completion',created:1,model:'synthetic',choices:[{index:0,message:{role:'assistant',content},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
};
const {db,setSetting}=await import('../src/bot/db.ts');
const {client,runAiSweep,claimTicket,startAiTakeover}=await import('../src/bot/discord.ts');
const guildId=process.env.DISCORD_GUILD_ID,botId='120000000000000002',memberId='120000000000000003',staffId='120000000000000004';
client.user={id:botId,tag:'OmniBot'};
let currentChannel,sequence,sendSignal;
const makeMessage=(authorId,text,components=[])=>({id:String(++sequence),createdTimestamp:Date.now(),author:{id:authorId,bot:authorId===botId,tag:'synthetic'},content:text,components,attachments:new Map()});
const ticket=()=>db.prepare("SELECT * FROM tickets WHERE id='ticket'").get();
const botReplies=()=>currentChannel.sent.filter(p=>p.content?.includes('Automated response from OmniBot.'));
beforeEach(()=>{
 db.exec('DELETE FROM transcript_messages; DELETE FROM tickets; DELETE FROM categories; DELETE FROM audit_log;');
 setSetting('ai_enabled','true');calls=[];modelResponse=async()=>'Synthetic guidance';sequence=120000000000001000n;
 // Intake card is a bot message, but not an AI reply; no member has posted yet.
 const history=[makeMessage(botId,'',[{type:17,components:[{type:10,content:'Reported crash in launcher intake'}]}])];
 currentChannel={id:'120000000000005000',guildId,isTextBased:()=>true,sent:[],history,
   messages:{fetch:async({limit,before})=>new Map(history.filter(m=>!before||BigInt(m.id)<BigInt(before)).slice().reverse().slice(0,limit).map(m=>[m.id,m]))},
   send:async payload=>{const normalized=typeof payload==='string'?{content:payload}:payload;currentChannel.sent.push(normalized);const message=makeMessage(botId,normalized.content);history.push(message);if(sendSignal&&normalized.content.includes('Automated response from OmniBot.'))sendSignal();return message;}
 };
 sendSignal=null;
 client.channels.fetch=async id=>id===currentChannel.id?currentChannel:null;
 db.prepare("INSERT INTO categories(id,name,staff_roles) VALUES ('support','Support','[]')").run();
 db.prepare("INSERT INTO tickets(id,guild_id,channel_id,category_id,creator_id,topic,created_at,last_user_message_at) VALUES ('ticket',?,?, 'support',?,'Synthetic launcher crash',?,?)").run(guildId,currentChannel.id,memberId,Date.now()-31*60_000,Date.now()-31*60_000);
});

test('idle first response uses intake even with no human channel post, bounds long AI replies, then deduplicates',async()=>{
 modelResponse=async()=> 'diagnostic '.repeat(500);
 await runAiSweep();assert.equal(calls.length,1);assert.equal(botReplies().length,1);
 assert.ok(botReplies()[0].content.length<=2000);assert.deepEqual(botReplies()[0].allowedMentions.parse,[]);
 assert.match(JSON.stringify(calls[0]),/Reported crash in launcher intake/);
 assert.ok(ticket().ai_replied_at>ticket().last_user_message_at);
 await runAiSweep();assert.equal(calls.length,1);
});

test('staff claim during a model turn prevents a stale AI send',async()=>{
 let release,started;
 const entered=new Promise(r=>started=r);
 modelResponse=()=>{started();return new Promise(r=>release=r);};
 const sweep=runAiSweep();await entered;
 await claimTicket('ticket',staffId);
 release('stale synthetic guidance');await sweep;
 assert.equal(botReplies().length,0);assert.equal(ticket().claimed_by,staffId);
});

test('a newer human message causes a fresh model turn rather than a stale reply',async()=>{
 currentChannel.history.push(makeMessage(memberId,'Initial synthetic question'));
 let release,started;
 const entered=new Promise(r=>started=r);
 modelResponse=()=>calls.length===1?(started(),new Promise(r=>release=r)):Promise.resolve('New context response');
 const sweep=runAiSweep();await entered;
 currentChannel.history.push(makeMessage(memberId,'Newer synthetic follow-up'));
 release('stale answer');await sweep;
 assert.equal(calls.length,2);assert.equal(botReplies().length,1);
 assert.match(botReplies()[0].content,/New context response/);
 assert.match(JSON.stringify(calls[1]),/Newer synthetic follow-up/);
});

test('AI takeover replies to initial intake and repeat takeover does not enqueue a duplicate',async()=>{
 const done=new Promise(r=>sendSignal=r);
 assert.equal(await startAiTakeover('ticket',staffId),true);
 assert.equal(await startAiTakeover('ticket',staffId),false);
 let timer;
 await Promise.race([done,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('AI reply timeout')),2000);})]);clearTimeout(timer);
 assert.equal(botReplies().length,1);assert.equal(calls.length,1);
});
