import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Express } from 'express';
import {
  ActivityType, ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown,
  type ChatInputCommandInteraction, type Client, type Guild, type Message, type TextChannel
} from 'discord.js';
import { db, setting } from './db.js';
import { postChat } from './minecraft-chat.js';

export const minecraftCommand = new SlashCommandBuilder().setName('minecraft')
  .setDescription('Link your WE Create SMP character to Discord')
  .addSubcommand(sub => sub.setName('link').setDescription('Enter the private code from /omnilink in Minecraft')
    .addStringOption(o => o.setName('code').setDescription('10-character code').setRequired(true).setMinLength(10).setMaxLength(10)))
  .addSubcommand(sub => sub.setName('status').setDescription('Check which Minecraft character is linked'))
  .addSubcommand(sub => sub.setName('unlink').setDescription('Remove your Minecraft link'));

const guildId = () => process.env.DISCORD_GUILD_ID || '';
const key = Buffer.from(process.env.OMNIBOT_MC_KEY?.trim() || '');
const configured = /^[\w-]{32,128}$/.test(key.toString());
const value = (name: string) => setting(name)?.value || '';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const playerName = /^\w{1,16}$/;
const pairings = new Map<string, { uuid: string; name: string; expires: number }>();
const attempts = new Map<string, { count: number; until: number }>();
const noPings = { parse: [], repliedUser: false };
function audit(action: string, actor: string, detail: string) {
  db.prepare('INSERT INTO audit_log(action,actor_id,detail,created_at) VALUES (?,?,?,?)')
    .run('minecraft.' + action, actor, detail, Date.now());
}

function linked(user: string) {
  return db.prepare('SELECT uuid,name FROM minecraft_links WHERE guild_id=? AND discord_id=?')
    .get(guildId(), user) as {uuid: string; name: string} | undefined;
}

export async function minecraftInteraction(i: ChatInputCommandInteraction) {
  const reply = (content: string) => i.reply({ content, flags: MessageFlags.Ephemeral });
  if (!i.inGuild() || i.guildId !== guildId()) return reply('Use this command in WE Create SMP.');
  const user = i.user.id, action = i.options.getSubcommand(), current = linked(user);
  if (action === 'status') return reply(current ? `Linked to **${escapeMarkdown(current.name)}**.` : 'Run /omnilink in Minecraft to get a private code.');
  if (action === 'unlink') {
    if (!current) return reply('You have no linked character.');
    db.prepare('DELETE FROM minecraft_links WHERE guild_id=? AND discord_id=?').run(guildId(), user);
    audit('unlink', user, current.uuid);
    return reply('Your Minecraft account has been unlinked.');
  }
  if (current) return reply('Use /minecraft unlink before linking another character.');
  const now = Date.now();
  let limit = attempts.get(user);
  if (!limit || limit.until <= now) attempts.set(user, limit = { count: 0, until: now + 60_000 });
  if (++limit.count > 5) return reply('Please wait a minute before trying another code.');
  const code = i.options.getString('code', true).trim().toUpperCase();
  const match = pairings.get(code);
  if (!match || match.expires <= now) return reply('Invalid or expired code. Run /omnilink in Minecraft for a new one.');
  pairings.delete(code);
  const added = db.prepare('INSERT OR IGNORE INTO minecraft_links(guild_id,discord_id,uuid,name,linked_at) VALUES (?,?,?,?,?)')
    .run(guildId(), user, match.uuid, match.name, now);
  if (!added.changes) return reply('This character is already linked. Unlink it from the original Discord account first.');
  audit('link', user, match.uuid);
  return reply(`Linked to **${escapeMarkdown(match.name)}**. Use /minecraft unlink to disconnect.`);
}

type Event = { kind: string; id: string; name: string; text: string };
type Job = Event & { expires: number; channel: string };
type Status = { online: number; max: number; motd: string };
let session = '', lastSync = 0, status: Status | undefined;
const online = () => !!lastSync && Date.now() - lastSync < 15_000;
const jobs: Job[] = [];
const pending = new Map<string, {actor: string; channel: string; expires: number}>();
const seen = new Map<string, number>();
const logs: string[] = [], chat: {name:string;content:string}[] = [];
let posting=false;
let logTarget = '', chatTarget = '';

export const minecraftKeys = ['mc_chat_channel_id','mc_console_channel_id','mc_operator_role_id','mc_commands','mc_presence'];
function channel(guild: Guild | undefined, id: string, isConsole: boolean): TextChannel | undefined {
  if (!guild || guild.id !== guildId() || !id) return;
  const ch = guild.channels.cache.get(id);
  if (!ch || ch.type !== ChannelType.GuildText || !guild.members.me ||
      !ch.permissionsFor(guild.members.me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) return;
  if (isConsole && ch.permissionsFor(guild.roles.everyone).has(PermissionFlagsBits.ViewChannel)) return;
  return ch;
}
const consoleChannel = (guild?: Guild) => channel(guild, value('mc_console_channel_id'), true);
const chatChannel = (guild?: Guild) => value('mc_chat_channel_id') !== value('mc_console_channel_id')
  ? channel(guild, value('mc_chat_channel_id'), false) : undefined;

export function validateMinecraft(guild: Guild | undefined, patch: Record<string, unknown>) {
  const next = (k: string) => String(patch[k] ?? value(k));
  const consoleId = next('mc_console_channel_id'), chatId = next('mc_chat_channel_id'), roleId = next('mc_operator_role_id');
  if (consoleId && consoleId === chatId) return 'Select separate channels for chat and console logs.';
  if (consoleId && !channel(guild, consoleId, true)) return 'Choose a private text channel hidden from @everyone where OmniBot can read and send messages.';
  if (chatId && !channel(guild, chatId, false)) return 'Choose a text channel where OmniBot can read and send messages.';
  if (roleId && (roleId === guildId() || !guild?.roles.cache.has(roleId) || guild.roles.cache.get(roleId)?.managed)) return 'Choose an eligible operator role.';
  if (next('mc_commands') === 'true' && !consoleId) return 'Select a private console channel first.';
}

export function minecraftOverview(client: Client) {
  const guild = client.guilds.cache.get(guildId());
  return {
    configured, connected: online(), lastSync, status: online() ? status : null,
    consoleReady: !!consoleChannel(guild), chatReady: !!chatChannel(guild),
    linked: (db.prepare('SELECT count(*) AS n FROM minecraft_links WHERE guild_id=?').get(guildId()) as {n:number}).n
  };
}

const clean = (s: string) => s.replace(/§[0-9a-fk-orx]/gi, '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim();
const literal = (s: string) => s.replaceAll('`', 'ˋ');
const block = (s: string) => '```\n' + literal(s) + '\n```';
function queue(lines: string[], line: string) {
  if (lines.length >= 120) {
    lines.splice(0, 20);
    lines.unshift('[Earlier lines omitted during a burst]');
  }
  lines.push(line);
}

// Called by community moderation after the chat filter, or directly for the dedicated console.
export function relayMinecraftMessage(m: Message) {
  if (!configured || (m.channelId !== value('mc_chat_channel_id') && m.channelId !== value('mc_console_channel_id'))) return;
  void discordInput(m).catch(() => console.warn('Minecraft Discord message handling failed', m.id));
}

async function discordInput(m: Message) {
  if (m.author.bot || m.webhookId || !m.guild || m.guildId !== guildId() || !m.member || m.system) return;
  const text = m.content.trim();
  if (!text || seen.has(m.id)) return;
  const consoleId = value('mc_console_channel_id');
  let job: Event;
  if (m.channelId === consoleId && text.startsWith('!')) {
    if (!consoleChannel(m.guild) || value('mc_commands') !== 'true') return;
    const role = value('mc_operator_role_id');
    if (!m.member.permissions.has(PermissionFlagsBits.Administrator) &&
        !(role && role !== guildId() && m.member.roles.cache.has(role) && !m.member.roles.cache.get(role)?.managed)) {
      audit('denied', m.author.id, 'message=' + m.id);
      return;
    }
    if (!/^![a-z0-9_.:-]+(?: [^\p{Cc}\p{Cf}\u2028\u2029]+)?$/u.test(text) || text.length > 513)
      return m.reply({ content: 'Use one command per message, e.g. !give yangk copper_ingot 2', allowedMentions: noPings });
    job = { kind: 'command', id: m.id, name: m.author.id, text: text.slice(1) };
  } else if (m.channelId === chatChannel(m.guild)?.id && !/^[!/]/.test(text)) {
    const link = linked(m.author.id);
    if (!link) return m.reply({ content: 'Run /omnilink in Minecraft, then /minecraft link here to relay chat.', allowedMentions: noPings });
    job = { kind: 'chat', id: m.id, name: link.name, text: clean(m.cleanContent).slice(0, 512) };
  } else return;
  seen.set(m.id, Date.now() + 60_000);
  if (!online() || jobs.length >= 40 || Date.now() - m.createdTimestamp > 10_000) {
    return m.reply({content: 'The Minecraft bridge is offline or busy. Nothing was sent.', allowedMentions: noPings});
  }
  jobs.push({ ...job, channel: m.channelId, expires: Date.now() + 10_000 });
  if (job.kind === 'command') {
    pending.set(m.id, { actor: m.author.id, channel: m.channelId, expires: Date.now() + 25_000 });
    audit('command', m.author.id, `message=${m.id} command=${job.text.split(' ')[0]}`);
  }
}

function feedback(guild: Guild | undefined, id: string, text: string) {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  const target = consoleChannel(guild);
  if (target?.id !== request.channel) return;
  void target.send({ content: block(text.slice(0, 1600)), allowedMentions: noPings,
    reply: {messageReference:id, failIfNotExists:false} }).catch(() => console.warn('Minecraft command feedback could not be sent.'));
}

function receive(guild: Guild | undefined, events: Event[], lines: unknown[]) {
  const out: Event[] = [];
  const target = consoleChannel(guild), relay = chatChannel(guild);
  if (target?.id !== logTarget) { logs.length = 0; logTarget = target?.id || ''; }
  if (relay?.id !== chatTarget) { chat.length = 0; chatTarget = relay?.id || ''; }
  if (target) for (const line of lines) {
    if (typeof line === 'string' && line.trim()) queue(logs, clean(line).slice(0, 900));
  }
  for (const e of events) {
    if (!e || typeof e.id !== 'string' || typeof e.text !== 'string' || typeof e.name !== 'string') continue;
    if (e.kind === 'link' && uuid.test(e.id) && playerName.test(e.name)) {
      for (const [code, p] of pairings) if (p.uuid === e.id) pairings.delete(code);
      const code = randomBytes(5).toString('hex').toUpperCase();
      pairings.set(code, { uuid: e.id, name: e.name, expires: Date.now() + 300_000 });
      out.push({ kind: 'code', id: e.id, name: '', text: code });
    } else if (e.kind === 'chat' && relay && playerName.test(e.name)) {
      const content=escapeMarkdown(clean(e.text).slice(0,512));
      if(chat.length>=120)chat.shift();
      if(content)chat.push({name:e.name,content});
    } else if (e.kind === 'result' && pending.get(e.id)?.actor === e.name) {
      audit('feedback', e.name, 'message=' + e.id);
      feedback(guild, e.id, e.text);
    }
  }
  for (const job of jobs.splice(0, 16)) {
    if (job.expires < Date.now()) continue;
    if (job.kind === 'command' ? (job.channel !== target?.id || value('mc_commands') !== 'true') : job.channel !== relay?.id) continue;
    out.push({kind:job.kind, id:job.id, name:job.name, text:job.text});
  }
  return { jobs: out, logs: !!target, chat: !!relay };
}

async function flushChat(guild:Guild|undefined) {
  if(posting)return;
  posting=true;
  try {
    while(chat.length) {
      const ch=chatChannel(guild);
      if(!ch || ch.id!==chatTarget) {chat.length=0;break;}
      const item=chat.shift()!;
      try {await postChat(ch,item.name,item.content);}
      catch {console.warn('Minecraft webhook delivery failed in channel',ch.id);}
    }
  } finally {posting=false;}
}

const sending = new Set<string>();
async function flush(ch: TextChannel | undefined, expectedId: string, lines: string[], asCode: boolean) {
  if (!ch || ch.id !== expectedId || !lines.length || sending.has(ch.id)) return;
  let text = '';
  while (lines.length && text.length + lines[0].length < 1900) text += lines.shift() + '\n';
  sending.add(ch.id);
  try {
    await ch.send({ content: asCode ? block(text.trimEnd()) : text.trimEnd(), allowedMentions: noPings, flags: MessageFlags.SuppressEmbeds });
  } catch {
    console.warn('Minecraft relay could not post to Discord channel', ch.id);
  } finally { sending.delete(ch.id); }
}

export function registerMinecraft(app: Express, client: Client) {
  app.post('/api/minecraft/sync', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!configured || !guildId()) return res.sendStatus(503);
    const token = Buffer.from((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (key.length !== token.length || !timingSafeEqual(key, token)) return res.sendStatus(401);
    const body = req.body, s = body?.status;
    if (typeof body?.session !== 'string' || !uuid.test(body.session) || !s ||
        !Number.isSafeInteger(s.online) || s.online < 0 || !Number.isSafeInteger(s.max) || s.max < 0 ||
        typeof s.motd !== 'string' || !Array.isArray(body.events) || body.events.length > 64 ||
        !Array.isArray(body.logs) || body.logs.length > 61) return res.sendStatus(400);
    if (online() && session !== body.session) return res.sendStatus(409);
    if (session !== body.session) {
      jobs.length = 0;
      pairings.clear();
      session = body.session;
    }
    lastSync = Date.now();
    status = { online: s.online, max: s.max, motd: clean(s.motd).slice(0, 128) };
    res.json(receive(client.guilds.cache.get(guildId()), body.events, body.logs));
  });

  let previous = '', rotateAt = 0, showMotd = false;
  setInterval(() => {
    const now = Date.now();
    const guild = client.guilds.cache.get(guildId());
    for (const [id, p] of pairings) if (p.expires <= now) pairings.delete(id);
    for (const [id, a] of attempts) if (a.until <= now) attempts.delete(id);
    for (const [id, expires] of seen) if (expires <= now) seen.delete(id);
    for (const [id, request] of pending) if (request.expires <= now) {
      audit('timeout', request.actor, 'message=' + id);
      feedback(guild, id, 'No response from Minecraft. Check the server before repeating this command.');
    }
    if (!client.isReady() || !configured) return;
    if (logs.length) void flush(consoleChannel(guild), logTarget, logs, true);
    if (chat.length) void flushChat(guild);

    if (now < rotateAt) return;
    rotateAt = now + 15_000;
    let text = '';
    if (value('mc_presence') !== 'false') {
      if (online() && status) {
        text = showMotd && status.motd ? status.motd : status.online + '/' + status.max + ' players online';
        showMotd = !showMotd;
      } else {
        showMotd = false;
        text = 'WE Create SMP • Disconnected';
      }
    }
    if (previous !== text) {
      client.user.setPresence({ activities: text ? [{ name: 'Custom Status', type: ActivityType.Custom, state: text }] : [] });
      previous = text;
    }
  }, 1500).unref();
}
