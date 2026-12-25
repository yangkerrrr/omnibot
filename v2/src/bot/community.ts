import { ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, EmbedBuilder, Events, PermissionFlagsBits, SlashCommandBuilder, MessageFlags } from 'discord.js';
import { configuredGuildId, isConfiguredGuild, isConfiguredChannel } from './guild-scope.js';
import { randomUUID, randomInt } from 'node:crypto';
import { db, setting, setSetting } from './db.js';
import { relayMinecraftMessage } from './minecraft.js';

export const communityCommands = [
  new SlashCommandBuilder().setName('warn').setDescription('Record a member warning').addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder().setName('kick').setDescription('Kick a member and record the case').addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),
  new SlashCommandBuilder().setName('ban').setDescription('Ban a member and record the case').addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  new SlashCommandBuilder().setName('unban').setDescription('Unban a member by Discord ID').addStringOption(o=>o.setName('user_id').setDescription('Discord user ID').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  new SlashCommandBuilder().setName('case').setDescription('View a moderation case').addIntegerOption(o=>o.setName('case_id').setDescription('Case number').setMinValue(1).setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member and record the case').addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true)).addIntegerOption(o=>o.setName('minutes').setDescription('Minutes').setMinValue(1).setMaxValue(40320).setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true)).setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder().setName('level').setDescription('Check a member level').addUserOption(o=>o.setName('user').setDescription('Member to check')),
  new SlashCommandBuilder().setName('leaderboard').setDescription('Show the community level leaderboard'),
  new SlashCommandBuilder().setName('birthday').setDescription('Set your birthday as MM-DD').addStringOption(o=>o.setName('date').setDescription('MM-DD').setRequired(true)),
  new SlashCommandBuilder().setName('confess').setDescription('Send an anonymous confession').addStringOption(o=>o.setName('message').setDescription('Your confession').setRequired(true)),
  new SlashCommandBuilder().setName('giveaway').setDescription('Start a community giveaway').addStringOption(o=>o.setName('prize').setDescription('Prize').setRequired(true)).addIntegerOption(o=>o.setName('minutes').setDescription('Duration').setMinValue(1).setMaxValue(10080).setRequired(true)).addIntegerOption(o=>o.setName('winners').setDescription('Number of winners').setMinValue(1).setMaxValue(10)),
].map(command=>command.toJSON());
const v2 = (title:string,text:string)=>({type:17,accent_color:0x303038,components:[{type:10,content:`## ${title}`},{type:14,divider:true,spacing:1},{type:10,content:text},{type:10,content:'-# OmniBot · We Create SMP'}]});
function audit(action:string,actor:string,detail:string){db.prepare('INSERT INTO audit_log(action,actor_id,detail,created_at) VALUES (?,?,?,?)').run(action,actor,detail,Date.now());}
async function logToServer(client:Client,guildId:string,embed:EmbedBuilder){if(!isConfiguredGuild(guildId))return;const id=setting('log_channel_id')?.value;const channel=id?await client.channels.fetch(id).catch(()=>null):null;if(isConfiguredChannel(channel)&&channel?.isTextBased()&&'send'in channel)await channel.send({embeds:[embed]}).catch(()=>undefined);}
export async function createGiveaway(channel:any,guildId:string,prize:string,minutes:number,winners:number,hostId:string){
 if(!isConfiguredGuild(guildId)||!isConfiguredChannel(channel))throw Error('Choose a channel in the configured guild.');
 const id=randomUUID().slice(0,8),ends=Date.now()+minutes*60_000;
 const posted=await channel.send({flags:MessageFlags.IsComponentsV2,components:[v2(`🎉 ${prize}`,`Enter with the button below.\n**Winners:** ${winners}\n**Ends:** <t:${Math.floor(ends/1000)}:R>`),new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`giveaway:enter:${id}`).setLabel('Enter giveaway').setEmoji('🎟️').setStyle(ButtonStyle.Primary))] as any});
 db.prepare('INSERT INTO giveaways(id,guild_id,channel_id,message_id,host_id,prize,winner_count,ends_at) VALUES (?,?,?,?,?,?,?,?)').run(id,guildId,channel.id,posted.id,hostId,prize,winners,ends);
 audit('giveaway.start',hostId,`giveaway=${id}; prize=${prize}`);return {id,ends_at:ends,message_id:posted.id};
}
export async function endGiveaway(client:Client,id:string,actor='system'){
 const giveaway=db.prepare('SELECT * FROM giveaways WHERE id=? AND guild_id=? AND ended_at IS NULL').get(id,configuredGuildId()) as any;
 if(!giveaway)throw Error('Active giveaway not found.');
 const channel=await client.channels.fetch(giveaway.channel_id).catch(()=>null);
 if(!isConfiguredChannel(channel)||!channel?.isTextBased()||!('send'in channel))throw Error('Giveaway channel is unavailable in the configured guild.');
 const entries=(db.prepare('SELECT user_id FROM giveaway_entries WHERE giveaway_id=?').all(id) as any[]).map(row=>String(row.user_id));
 for(let i=entries.length-1;i>0;i--){const j=randomInt(i+1);[entries[i],entries[j]]=[entries[j],entries[i]];}
 const winners=entries.slice(0,giveaway.winner_count),endedAt=Date.now();
 const changed=db.prepare('UPDATE giveaways SET ended_at=? WHERE id=? AND ended_at IS NULL').run(endedAt,id);
 if(!changed.changes)throw Error('Giveaway has already ended.');
 if(isConfiguredChannel(channel)&&channel?.isTextBased()&&'send'in channel)await channel.send({embeds:[new EmbedBuilder().setColor(0x303038).setTitle(`Giveaway ended · ${giveaway.prize}`).setDescription(winners.length?`Winner${winners.length>1?'s':''}: ${winners.map(userId=>`<@${userId}>`).join(', ')}`:'No entries this time.')]}).catch(()=>undefined);
 audit('giveaway.end',actor,`giveaway=${id}; winners=${winners.join(',')}`);return {winners};
}
export function setupCommunityHandlers(client:Client){
 client.on(Events.InteractionCreate,async i=>{
  if(!i.isChatInputCommand()||!isConfiguredGuild(i.guildId)||!communityCommands.some(command=>command.name===i.commandName))return;
  try{
   const disabled=JSON.parse(setting('disabled_commands')?.value||'[]') as string[];
   if(disabled.includes(i.commandName))return i.reply({content:'This command is currently disabled by server staff.',ephemeral:true});
   if(['warn','kick','timeout','ban'].includes(i.commandName)){
    const target=i.options.getUser('user',true),reason=i.options.getString('reason',true).slice(0,500),action=i.commandName;
    if(action==='kick'){const member=await i.guild!.members.fetch(target.id);if(!member.kickable)throw Error('I cannot kick that member. Check my role position and permissions.');await member.kick(reason);}
    if(action==='timeout'){const member=await i.guild!.members.fetch(target.id);if(!member.moderatable)throw Error('I cannot timeout that member. Check my role position and permissions.');await member.timeout(i.options.getInteger('minutes',true)*60_000,reason);}
    if(action==='ban'){const member=await i.guild!.members.fetch(target.id);if(!member.bannable)throw Error('I cannot ban that member. Check my role position and permissions.');await member.ban({reason});}
    const row=db.prepare('INSERT INTO moderation_cases(guild_id,user_id,moderator_id,action,reason,created_at) VALUES (?,?,?,?,?,?)').run(i.guildId,target.id,i.user.id,action,reason,Date.now());
    audit(`moderation.${action}`,i.user.id,`case=${row.lastInsertRowid}; user=${target.id}`);
    await logToServer(client,i.guildId,new EmbedBuilder().setColor(0x303038).setTitle(`${action.toUpperCase()} · Case ${row.lastInsertRowid}`).setDescription(`Member: <@${target.id}>\nModerator: <@${i.user.id}>\nReason: ${reason}`).setTimestamp());
    return i.reply({content:`Saved **${action}** case #${row.lastInsertRowid} for ${target.tag}.`,ephemeral:true});
   }
   if(i.commandName==='unban'){
    const userId=i.options.getString('user_id',true).trim(),reason=i.options.getString('reason',true).slice(0,500);
    await i.guild!.bans.remove(userId,reason);
    const row=db.prepare('INSERT INTO moderation_cases(guild_id,user_id,moderator_id,action,reason,created_at) VALUES (?,?,?,?,?,?)').run(i.guildId,userId,i.user.id,'unban',reason,Date.now());
    audit('moderation.unban',i.user.id,`case=${row.lastInsertRowid}; user=${userId}`);
    await logToServer(client,i.guildId,new EmbedBuilder().setColor(0x303038).setTitle(`UNBAN · Case ${row.lastInsertRowid}`).setDescription(`Member: <@${userId}>\nModerator: <@${i.user.id}>\nReason: ${reason}`).setTimestamp());
    return i.reply({content:`Saved **unban** case #${row.lastInsertRowid} for <@${userId}>.`,ephemeral:true});
   }
   if(i.commandName==='case'){
    const id=i.options.getInteger('case_id',true),row=db.prepare('SELECT * FROM moderation_cases WHERE id=? AND guild_id=?').get(id,i.guildId) as any;
    if(!row)return i.reply({content:`Case #${id} was not found.`,ephemeral:true});
    return i.reply({embeds:[new EmbedBuilder().setColor(0x303038).setTitle(`${row.action.toUpperCase()} · Case ${row.id}`).setDescription(`Member: <@${row.user_id}>\nModerator: <@${row.moderator_id}>\nReason: ${row.reason}\nDate: <t:${Math.floor(row.created_at/1000)}:F>`)] ,ephemeral:true});
   }
   if(i.commandName==='level'){
    const member=i.options.getUser('user')||i.user;const row=db.prepare('SELECT xp,level FROM member_levels WHERE guild_id=? AND user_id=?').get(i.guildId,member.id) as any;
    return i.reply({embeds:[new EmbedBuilder().setColor(0x303038).setTitle(`${member.username} · Level ${row?.level||0}`).setDescription(`**${row?.xp||0} XP** earned in this community.`)]});
   }
   if(i.commandName==='leaderboard'){
    const rows=db.prepare('SELECT user_id,xp,level FROM member_levels WHERE guild_id=? ORDER BY xp DESC LIMIT 10').all(i.guildId) as any[];
    return i.reply({embeds:[new EmbedBuilder().setColor(0x303038).setTitle('Community levels').setDescription(rows.length?rows.map((r,n)=>`**${n+1}.** <@${r.user_id}> · level ${r.level} · ${r.xp} XP`).join('\n'):'No levels yet. Say hello to get started.')]});
   }
   if(i.commandName==='birthday'){
    const raw=i.options.getString('date',true),match=/^(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])$/.exec(raw);
    if(!match)return i.reply({content:'Use MM-DD, like 04-21.',ephemeral:true});
    db.prepare('INSERT INTO birthdays(guild_id,user_id,month,day) VALUES (?,?,?,?) ON CONFLICT(guild_id,user_id) DO UPDATE SET month=excluded.month,day=excluded.day').run(i.guildId,i.user.id,Number(match[1]),Number(match[2]));
    audit('birthday.set',i.user.id,`${match[1]}-${match[2]}`);return i.reply({content:`Birthday saved as ${match[1]}-${match[2]}.`,ephemeral:true});
   }
   if(i.commandName==='confess'){
    const channelId=setting('confession_channel_id')?.value,channel=channelId?await client.channels.fetch(channelId).catch(()=>null):null;
    if(!isConfiguredChannel(channel)||!channel?.isTextBased()||!('send'in channel))return i.reply({content:'The confession channel has not been configured.',ephemeral:true});
    const message=i.options.getString('message',true).slice(0,1800);
    await channel.send({embeds:[new EmbedBuilder().setColor(0x303038).setTitle('Anonymous confession').setDescription(message)],allowedMentions:{parse:[]}});
    audit('confession.post','anonymous','anonymous confession');return i.reply({content:'Your confession was sent anonymously.',ephemeral:true});
   }
   if(i.commandName==='giveaway'){
    if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild))return i.reply({content:'Manage Server permission required.',ephemeral:true});
    const prize=i.options.getString('prize',true).slice(0,150),minutes=i.options.getInteger('minutes',true),winners=i.options.getInteger('winners')||1;
    await createGiveaway(i.channel,i.guildId,prize,minutes,winners,i.user.id);return i.reply({content:'Giveaway started.',ephemeral:true});
   }
  }catch(error:any){console.error('Community command failed',error);if(i.isRepliable()&&!i.replied&&!i.deferred)await i.reply({content:error.message||'That action could not be completed.',ephemeral:true}).catch(()=>undefined);}
 });
 client.on(Events.InteractionCreate,async i=>{
  if(!isConfiguredGuild(i.guildId)||!i.isButton()||!i.customId.startsWith('giveaway:enter:'))return;
  const id=i.customId.split(':')[2],giveaway=db.prepare('SELECT * FROM giveaways WHERE id=? AND guild_id=? AND ended_at IS NULL').get(id,configuredGuildId()) as any;
  if(!giveaway||giveaway.channel_id!==i.channelId||giveaway.message_id!==i.message.id)return i.reply({content:'This giveaway has ended.',ephemeral:true});
  try{db.prepare('INSERT INTO giveaway_entries(giveaway_id,user_id,entered_at) VALUES (?,?,?)').run(id,i.user.id,Date.now());return i.reply({content:'You are entered. Good luck!',ephemeral:true});}
  catch{return i.reply({content:'You are already entered.',ephemeral:true});}
 });
 client.on(Events.GuildMemberAdd,async member=>{
  if(!isConfiguredGuild(member.guild.id))return;
  const roles=JSON.parse(setting('autorole_ids')?.value||'[]') as string[];
  if(process.env.DISCORD_JOIN_ENABLED!=='true' && member.pending!==true)for(const role of roles)await member.roles.add(role).catch(error=>console.error('Auto role failed',role,error));
  const id=setting('welcome_channel_id')?.value,channel=id?await client.channels.fetch(id).catch(()=>null):null;
  if(isConfiguredChannel(channel)&&channel?.isTextBased()&&'send'in channel)await channel.send({embeds:[new EmbedBuilder().setColor(0x303038).setTitle(`Welcome to ${member.guild.name}`).setDescription(`Hey <@${member.id}> — welcome to the community. Check out the rules and say hello when you’re ready.`)]}).catch(()=>undefined);
 });
 client.on(Events.MessageCreate,async message=>{
  if(message.author.bot||!message.guild||!isConfiguredGuild(message.guild.id))return;
  if(message.channelId===setting('mc_console_channel_id')?.value){
   relayMinecraftMessage(message);
   return;
  }
  const ticket=db.prepare("SELECT id FROM tickets WHERE channel_id=? AND guild_id=? AND status='open'").get(message.channelId,configuredGuildId());if(ticket)return;
  const filter=JSON.parse(setting('filter_words')?.value||'[]') as string[],text=message.content.toLowerCase(),term=filter.find(word=>word&&text.includes(String(word).toLowerCase()));
  const patterns=JSON.parse(setting('filter_patterns')?.value||'[]') as string[];
  const regexMatch=patterns.some(pattern=>{try{return new RegExp(pattern,'i').test(message.content.slice(0,1000));}catch{return false;}});
  if((term||regexMatch)&&message.member&&!message.member.permissions.has(PermissionFlagsBits.ManageMessages)){
   await message.delete().catch(()=>undefined);audit('filter.delete',client.user?.id||'system',`guild=${message.guild.id}; user=${message.author.id}; rule=${term?'tag':'regex'}`);
   await logToServer(client,message.guild.id,new EmbedBuilder().setColor(0x303038).setTitle('Filtered message removed').setDescription(`Member: <@${message.author.id}>\nChannel: <#${message.channelId}>\nMatched a configured term.`));return;
  }
  relayMinecraftMessage(message);
  if(setting('level_enabled')?.value==='false')return;
  const now=Date.now(),old=db.prepare('SELECT xp,level,last_message_at FROM member_levels WHERE guild_id=? AND user_id=?').get(message.guild.id,message.author.id) as any;
  const cooldown=Math.max(5,Number(setting('level_cooldown_seconds')?.value||60))*1000;
  if(!old||now-old.last_message_at>cooldown){const min=Math.max(0,Number(setting('level_xp_min')?.value||10)),max=Math.max(min,Number(setting('level_xp_max')?.value||20)),xp=(old?.xp||0)+randomInt(min,max+1),level=Math.floor(Math.sqrt(xp/100));
   db.prepare('INSERT INTO member_levels(guild_id,user_id,xp,level,last_message_at) VALUES (?,?,?,?,?) ON CONFLICT(guild_id,user_id) DO UPDATE SET xp=excluded.xp,level=excluded.level,last_message_at=excluded.last_message_at').run(message.guild.id,message.author.id,xp,level,now);
   if(old&&level>old.level){const announceId=setting('level_channel_id')?.value,announce=announceId?await client.channels.fetch(announceId).catch(()=>null):message.channel;if(isConfiguredChannel(announce)&&announce?.isTextBased()&&'send'in announce)await announce.send(`<@${message.author.id}> reached **level ${level}**!`).catch(()=>undefined);}
  }
 });
}
export async function runCommunitySweep(client:Client){
 const due=db.prepare('SELECT * FROM giveaways WHERE guild_id=? AND ended_at IS NULL AND ends_at<=?').all(configuredGuildId(),Date.now()) as any[];
 for(const giveaway of due)await endGiveaway(client,giveaway.id,'system').catch(error=>console.error('Giveaway end failed',giveaway.id,error));
 const now=new Date(),today=`${now.getUTCFullYear()}-${now.getUTCMonth()+1}-${now.getUTCDate()}`;
 const guildId=configuredGuildId();if(!guildId)return;
 const birthdayKey='birthday_last_date:'+guildId;
 if(setting(birthdayKey)?.value!==today){
  const channelId=setting('birthday_channel_id')?.value,channel=channelId?await client.channels.fetch(channelId).catch(()=>null):null;
  if(isConfiguredChannel(channel)&&channel?.isTextBased()&&'send'in channel){const members=db.prepare('SELECT user_id FROM birthdays WHERE guild_id=? AND month=? AND day=?').all(guildId,now.getUTCMonth()+1,now.getUTCDate()) as any[];for(const member of members)await channel.send(`🎂 Happy birthday, <@${member.user_id}>!`).catch(()=>undefined);}
  if(isConfiguredChannel(channel))setSetting(birthdayKey,today);
 }
}
