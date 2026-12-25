import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { ChannelType, PermissionFlagsBits, MessageFlags } from 'discord.js';

// The optional Docker run uses the real dev hook and an isolated Discord double.
// No Discord login, persistent database or world-changing commands are needed.
const dev = process.env.OMNIBOT_DEV_HOOK === '1';
const guildId = '100000000000000001', consoleId = '100000000000000002', chatId = '100000000000000003';
const actor = '100000000000000004', roleId = '100000000000000005';
process.env.DATABASE_PATH = ':memory:';
process.env.DISCORD_GUILD_ID = guildId;
if (!dev) process.env.OMNIBOT_MC_KEY = randomBytes(32).toString('hex');
const {db, setSetting} = await import('../dist/bot/db.js');
const {minecraftCommand, registerMinecraft, minecraftInteraction, minecraftOverview, relayMinecraftMessage, validateMinecraft} =
  await import('../dist/bot/minecraft.js');
const messages = [], activities = [];
const everyone = {id: guildId};
const channel = id => ({
  id, type: ChannelType.GuildText,
  client:{user:{id:'bot'}},
  fetchWebhooks:async()=>[],
  createWebhook:async()=>({channelId:id,send:async data=>messages.push({id,...data})}),
  permissionsFor: who => ({has: () => who !== everyone || id === chatId}),
  send: async data => messages.push({id, ...data})
});
const guild = {
  id: guildId, roles: { everyone, cache: new Map([[roleId, {id: roleId, managed:false}]]) },
  members: {me:{}}, channels: {cache:new Map([consoleId,chatId].map(id=>[id,channel(id)]))}
};
const client = {
  guilds: {cache:new Map([[guildId, guild]])}, isReady:()=>true,
  user:{setPresence: data=>activities.push(data.activities[0]?.state)}
};
function message(id, text, overrides={}) {
  return {
    id, guild, guildId, channelId:consoleId, author:{id:actor}, createdTimestamp:Date.now(),
    content:text, cleanContent:text, reply:async data=>messages.push(data),
    member:{permissions:{has: p=>p===PermissionFlagsBits.Administrator},roles:guild.roles},
    ...overrides
  };
}
async function interaction(user=actor) {
  return minecraftInteraction({
    inGuild:()=>true, guildId, user:{id:user},
    options:{getSubcommand:()=>'status'},
    reply: async data=>{assert.equal(data.flags,MessageFlags.Ephemeral);return data.content;}
  });
}
async function waitFor(fn, ms, label) {
  const deadline=Date.now()+ms;
  while (!fn() && Date.now()<deadline) await delay(300);
  assert.ok(fn(), label);
}

test('OmniBot Minecraft bridge', {timeout:dev?235000:15000}, async t=>{
  const app=express();
  app.use(express.json());
  registerMinecraft(app,client);
  setSetting('mc_console_channel_id', consoleId);
  setSetting('mc_commands','true');
  setSetting('mc_chat_channel_id',chatId);
  const server=app.listen(dev?3000:0,dev?'0.0.0.0':'127.0.0.1');
  t.after(()=>{server.close();});
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/api/minecraft/sync';
  const session=randomUUID(), status={online:2,max:20,motd:'§aWE Create\nSMP'};
  async function post(patch={},key=process.env.OMNIBOT_MC_KEY) {
    return fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({session,status,events:[],logs:[],...patch})});
  }
  assert.equal((await post({},'wrong-key')).status,401);
  assert.match(validateMinecraft(guild,{mc_console_channel_id:chatId,mc_chat_channel_id:''}),/private/);
  assert.match(validateMinecraft(guild,{mc_console_channel_id:chatId}),/separate/);
  assert.match(validateMinecraft(guild,{mc_operator_role_id:guildId}),/eligible/);
  const commandId='100000000000000006';
  if (dev) {
    t.diagnostic('Waiting for the dedicated server to contact the isolated bot');
    await waitFor(()=>minecraftOverview(client).connected,175000,'No heartbeat from dev hook');
    const live=minecraftOverview(client).status;
    t.diagnostic('Minecraft connected with '+live.online+'/'+live.max+' players and MOTD '+live.motd);
    await delay(3500);
    relayMinecraftMessage(message(commandId,'!list'));
    const response=()=>messages.find(m=>m.reply?.messageReference===commandId);
    await waitFor(response,26000,'No response to !list');
    assert.match(response().content,/players online|players|joueurs/i);
    t.diagnostic('Real !list result '+response().content.replaceAll('`','').trim());
    await waitFor(()=>messages.some(m=>m.id===consoleId && m.content.includes('requested /list')),12000,'Log not relayed');
    await waitFor(()=>activities.includes(live.motd) && activities.includes(live.online+'/'+live.max+' players online'),36000,'Presence did not rotate');
    t.diagnostic('Received live console log and both status values');
    return;
  }

  const uuid=randomUUID(), packet={kind:'link',id:uuid,name:'yangk',text:''};
  const initial=await (await post({events:[packet]})).json();
  assert.equal(initial.logs,true);
  assert.equal(initial.chat,true);
  assert.equal(minecraftOverview(client).status.motd,'WE Create SMP');
  assert.equal((await post({session:randomUUID()})).status,409);
  assert.deepEqual(initial.jobs,[]);
  assert.deepEqual(minecraftCommand.toJSON().options.map(o=>o.name),['status']);
  const dir=mkdtempSync(join(tmpdir(),'yingid-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  process.env.YINGID_LINKS_PATH=join(dir,'links.json');
  const sync=(players,updated=Date.now())=>writeFileSync(process.env.YINGID_LINKS_PATH,JSON.stringify({players,updated}));
  assert.match(await interaction(),/unavailable/);
  sync({[actor]:'yangk'},Date.now()-160000);
  assert.match(await interaction(),/unavailable/);
  sync({[actor]:'yangk',[roleId]:'YangK'});
  assert.match(await interaction(),/unavailable/);
  sync({[actor]:'yangk'});
  assert.match(await interaction(),/yangk/);
  assert.match(await interaction(roleId),/No Minecraft/);
  assert.equal(minecraftOverview(client).linked,1);
  const member={permissions:{has:()=>false},roles:{cache:new Map()}};
  relayMinecraftMessage(message('100000000000000007','!give yangk copper_ingot 2',{member}));
  relayMinecraftMessage(message('100000000000000008','!list',{webhookId:'webhook'}));
  relayMinecraftMessage(message('100000000000000009','!list',{channelId:chatId}));
  relayMinecraftMessage(message('100000000000000010','!list\nop someone'));
  assert.deepEqual((await (await post()).json()).jobs,[]);
  setSetting('mc_operator_role_id',roleId);
  const give=message(commandId,'!give yangk copper_ingot 2',{member:{...member,roles:guild.roles}});
  relayMinecraftMessage(give);
  relayMinecraftMessage(give);
  const result=await (await post()).json();
  assert.deepEqual(result.jobs,[{kind:'command',name:actor,id:commandId,text:'give yangk copper_ingot 2'}]);
  assert.deepEqual((await (await post()).json()).jobs,[]);
  await post({events:[{kind:'result',id:commandId,name:actor,text:'Done'}]});
  assert.ok(messages.some(m=>m.reply?.messageReference===commandId && m.content.includes('Done')));
  relayMinecraftMessage(message('100000000000000011','Hi!',{channelId:chatId}));
  const chat=(await (await post({events:[{kind:'chat',name:'yangk',id:'',text:'hello @everyone'}]})).json()).jobs;
  assert.equal(chat[0].kind,'chat');
  assert.equal(chat[0].name,'yangk');
  await waitFor(()=>messages.some(m=>m.id===chatId && m.username==='yangk' && m.content==='hello @everyone' && !m.allowedMentions.parse.length),4500,'Chat was not forwarded');
  sync({[actor]:'newName'});
  assert.match(await interaction(),/newName/);
  sync({});
  assert.match(await interaction(),/No Minecraft/);
  assert.equal(minecraftOverview(client).linked,0);
  setSetting('mc_commands','false');
  relayMinecraftMessage(message('100000000000000012','!list'));
  assert.deepEqual((await (await post()).json()).jobs,[]);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE action='minecraft.command'").get().n,1);
});
