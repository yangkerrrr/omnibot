import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Events } from 'discord.js';
import { createHash } from 'node:crypto';

const old = '1253038326236184638', current = '1585276846730379326';
process.env.DISCORD_GUILD_ID = current;
process.env.DATABASE_PATH = ':memory:';
process.env.GROQ_API_KEY = 'synthetic-test-not-used';
const { db, setSetting } = await import('../src/bot/db.ts');
const { configuredGuildId, isConfiguredGuild, isConfiguredChannel } = await import('../src/bot/guild-scope.ts');
const { runCommunitySweep, endGiveaway } = await import('../src/bot/community.ts');
const { client, publishPanel, runAiSweep, startAiTakeover, stopAiTakeover } = await import('../src/bot/discord.ts');
const { createLauncherPairCode, requestLauncherAction, registerLauncherSupportApi } = await import('../src/bot/launcher-support.ts');
const posted=[], fetched=[];
const fakeChannel=(id,guildId)=>({id,guildId,isTextBased:()=>true,send:async value=>{posted.push({id,value});return {id:'synthetic-message'};}});
const channels=new Map([['old-channel',fakeChannel('old-channel',old)],['new-channel',fakeChannel('new-channel',current)],['new-giveaway-channel',fakeChannel('new-giveaway-channel',current)]]);
client.channels.fetch=async id=>{fetched.push(id);return channels.get(id)||null;};
const addTicket=db.prepare("INSERT INTO tickets(id,guild_id,channel_id,category_id,creator_id,created_at,last_user_message_at) VALUES (?,?,?, 'support','user',0,0)");
addTicket.run('old-ticket',old,'old-channel');
addTicket.run('new-ticket',current,'new-channel');
const addGiveaway=db.prepare("INSERT INTO giveaways(id,guild_id,channel_id,message_id,host_id,prize,winner_count,ends_at) VALUES (?,?,?,'msg','host','synthetic',1,0)");
addGiveaway.run('old-due',old,'old-channel');
addGiveaway.run('new-due',current,'new-giveaway-channel');
addGiveaway.run('wrong-destination',current,'old-channel');
const ticket=id=>db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
const giveaway=id=>db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);

test('missing or mismatching configured guild fails closed',()=>{
 assert.equal(configuredGuildId(),current);
 assert.equal(isConfiguredGuild(old),false);
 assert.equal(isConfiguredChannel({guildId:current}),true);
 assert.equal(isConfiguredChannel({guildId:old}),false);
 delete process.env.DISCORD_GUILD_ID;
 assert.equal(isConfiguredGuild(null),false);
 assert.equal(isConfiguredChannel({guildId:''}),false);
 process.env.DISCORD_GUILD_ID=current;
});

test('old ticket outbound actions and AI sweep never fetch the former guild channel',async()=>{
 await assert.rejects(startAiTakeover('old-ticket'),/Open ticket not found/);
 await assert.rejects(stopAiTakeover('old-ticket'),/Open ticket not found/);
 await assert.rejects(publishPanel('old-channel'),/unavailable/);
 fetched.length=0;
 // Active guild ticket is intentionally pointed at an out-of-guild fake channel so no history/model calls can occur.
 channels.set('new-channel',fakeChannel('new-channel',old));
 await runAiSweep();
 assert.deepEqual(fetched,['new-channel']);
 await assert.rejects(startAiTakeover('new-ticket'),/configured guild/);
 assert.equal(ticket('new-ticket').ai_takeover,0);
 assert.equal(ticket('old-ticket').ai_takeover,0);
 assert.equal(ticket('old-ticket').claimed_by,null);
 channels.set('new-channel',fakeChannel('new-channel',current));
 await stopAiTakeover('new-ticket');
 assert.equal(ticket('new-ticket').claimed_by,'portal');
 assert.equal(posted.at(-1).id,'new-channel');
});

test('community sweep leaves old giveaways and wrong-guild destinations unchanged',async()=>{
 const now=new Date();
 const birthday=db.prepare('INSERT INTO birthdays(guild_id,user_id,month,day) VALUES (?,?,?,?)');
 birthday.run(old,'old-birthday',now.getUTCMonth()+1,now.getUTCDate());
 birthday.run(current,'new-birthday',now.getUTCMonth()+1,now.getUTCDate());
 setSetting('birthday_channel_id','new-channel');
 await assert.rejects(endGiveaway(client,'old-due'),/not found/);
 await assert.rejects(endGiveaway(client,'wrong-destination'),/configured guild/);
 posted.length=0;
 await runCommunitySweep(client);
 assert.equal(giveaway('old-due').ended_at,null);
 assert.equal(giveaway('wrong-destination').ended_at,null);
 assert.ok(giveaway('new-due').ended_at);
 assert.ok(posted.some(x=>x.id==='new-channel'&&String(x.value).includes('new-birthday')));
 assert.ok(!posted.some(x=>x.id==='old-channel'||String(x.value).includes('old-birthday')));
});

test('inbound old guild events return before inspecting interaction or member',async()=>{
 for(const event of [Events.InteractionCreate,Events.GuildMemberAdd,Events.MessageCreate]){
  const payload=event===Events.InteractionCreate?{guildId:old,isChatInputCommand:()=>false}:event===Events.GuildMemberAdd?{guild:{id:old}}:{guildId:old,guild:{id:old},author:{bot:false},channel:{isDMBased:()=>false}};
  for(const handler of client.listeners(event))await handler(payload);
 }
 assert.equal(ticket('old-ticket').last_user_message_at,0);
});

test('old launcher pairing cannot be reused and poll cannot leak another ticket',async()=>{
 assert.throws(()=>createLauncherPairCode('old-ticket','user'),/open ticket/);
 assert.equal(typeof createLauncherPairCode('new-ticket','user'),'string');
 assert.ok((await requestLauncherAction('old-ticket','user','list_instances',{})).error);
 const hash=s=>createHash('sha256').update(s).digest('hex');
 const pair=db.prepare('INSERT INTO launcher_pairs(ticket_id,user_id,launcher_id,token_hash,created_at) VALUES (?,?,?,?,0)');
 pair.run('old-ticket','user','same-launcher',hash('old-token'));
 pair.run('new-ticket','user','same-launcher',hash('new-token'));
 const action=db.prepare("INSERT INTO launcher_actions(id,ticket_id,user_id,launcher_id,kind,payload,status,created_at,expires_at) VALUES (?,?,'user','same-launcher','list_instances','{}','pending',0,?)");
 action.run('old-action','old-ticket',Date.now()+60000);
 action.run('new-action','new-ticket',Date.now()+60000);
 let poll;
 registerLauncherSupportApi({get:(path,handler)=>{if(path==='/api/launcher/poll')poll=handler;},post:()=>{},delete:()=>{}});
 function run(token){let result,status=200;const res={status(s){status=s;return this;},json(data){result=data;return this;}};poll({headers:{authorization:'Bearer '+token}},res);return {status,result};}
 assert.equal(run('old-token').status,401);
 assert.deepEqual(run('new-token').result.actions.map(x=>x.id),['new-action']);
});
