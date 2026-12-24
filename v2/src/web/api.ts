import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags } from 'discord.js';
import type { Express, Request, Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { db, setSetting } from '../bot/db.js';
import { client, publishPanel, startAiTakeover, stopAiTakeover, claimTicket, refreshRegisteredCommands } from '../bot/discord.js';
import { configuredGuildId, isConfiguredChannel } from '../bot/guild-scope.js';
import { endGiveaway } from '../bot/community.js';
import { minecraftKeys, minecraftOverview, validateMinecraft } from '../bot/minecraft.js';

const sessions = new Map<string, { guild: string; expires: number }>();
const categories = () => db.prepare('SELECT * FROM categories ORDER BY name').all();
const commandNames = ['new','panel','ticket','minecraft','warn','kick','ban','unban','case','timeout','level','leaderboard','birthday','confess','giveaway'];
const ticketCommandNames = ['ticket:claim','ticket:takeover','ticket:close','ticket:transcript','ticket:link-launcher','ticket:launcher'];
function authorize(req: Request, res: Response) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const session = sessions.get(token);
  if (session && configuredGuildId() && session.guild === configuredGuildId() && session.expires > Date.now()) { session.expires = Date.now() + 12 * 60 * 60 * 1000; return true; }
  res.status(401).json({ error: 'Sign in again to continue.' }); return false;
}

async function fetchGuild() {
  const id = configuredGuildId();
  if (!id || !client.isReady()) return null;
  return client.guilds.cache.get(id) || await client.guilds.fetch(id).catch(() => null);
}
const safeCount = (sql: string, ...params: any[]) => Number((db.prepare(sql).get(...params) as any)?.c || 0);
const channelOptions = async () => {
  const guild = await fetchGuild();
  if (!guild) return { guild: null, channels: [], channel_categories: [], roles: [] };
  const fetched = await guild.channels.fetch().catch(() => guild.channels.cache);
  await guild.roles.fetch().catch(() => guild.roles.cache);
  const all = [...fetched.values()].filter(Boolean) as any[];
  const channels = all.filter(c => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
    .map(c => ({ id: c.id, name: c.name, type: c.type, parent_id: c.parentId || '' }))
    .sort((a,b) => a.name.localeCompare(b.name));
  const channel_categories = all.filter(c => c.type === ChannelType.GuildCategory)
    .map(c => ({ id: c.id, name: c.name })).sort((a,b) => a.name.localeCompare(b.name));
  const roles = [...guild.roles.cache.values()].filter(r => !r.managed && r.id !== guild.id)
    .map(r => ({ id: r.id, name: r.name })).sort((a,b) => a.name.localeCompare(b.name));
  return { guild: { id: guild.id, name: guild.name, member_count: guild.memberCount }, channels, channel_categories, roles };
};

export function registerPortal(app: Express) {
  app.post('/api/login', (req,res) => {
    const code = process.env.PORTAL_ACCESS_CODE || '', supplied = String(req.body?.code || '');
    if (!code) return res.status(503).json({ error: 'Set PORTAL_ACCESS_CODE in the server environment before signing in.' });
    const a = Buffer.from(code), b = Buffer.from(supplied);
    if (a.length !== b.length || !timingSafeEqual(a,b)) return res.status(401).json({ error: 'That access code was not recognised.' });
    const guild = configuredGuildId();
    if (!guild) return res.status(503).json({error:'Configure DISCORD_GUILD_ID before signing in.'});
    const token = randomBytes(32).toString('base64url');
    sessions.set(token,{guild,expires:Date.now()+12*60*60*1000}); res.json({token});
  });

  app.get('/api/overview', async (req,res) => {
    if (!authorize(req,res)) return;
    try {
      const guildId=configuredGuildId();
      const server = await channelOptions();
      const community = {
        cases_7d: safeCount('SELECT COUNT(*) c FROM moderation_cases WHERE created_at>=?',Date.now()-7*86400000),
        level_members: safeCount('SELECT COUNT(*) c FROM member_levels'),
        birthdays: safeCount('SELECT COUNT(*) c FROM birthdays'),
        active_giveaways: safeCount('SELECT COUNT(*) c FROM giveaways WHERE ended_at IS NULL'),
        recent_cases: db.prepare('SELECT * FROM moderation_cases ORDER BY created_at DESC LIMIT 8').all(),
        top_levels: db.prepare('SELECT user_id,xp,level FROM member_levels ORDER BY xp DESC LIMIT 10').all(),
        active_giveaways_list: db.prepare('SELECT g.*,(SELECT COUNT(*) FROM giveaway_entries e WHERE e.giveaway_id=g.id) entries FROM giveaways g WHERE g.ended_at IS NULL ORDER BY g.ends_at ASC').all(),
        recent_activity: db.prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 12').all()
      };
      res.json({
        stats: {
          open: safeCount("SELECT COUNT(*) c FROM tickets WHERE guild_id=? AND status='open'",guildId),
          unclaimed: safeCount("SELECT COUNT(*) c FROM tickets WHERE guild_id=? AND status='open' AND claimed_by IS NULL AND ai_takeover=0",guildId),
          ai: safeCount('SELECT COUNT(*) c FROM tickets WHERE guild_id=? AND ai_replied_at IS NOT NULL',guildId),
          ai_takeover: safeCount("SELECT COUNT(*) c FROM tickets WHERE guild_id=? AND status='open' AND ai_takeover=1",guildId),
          cases_7d: community.cases_7d,
          active_giveaways: community.active_giveaways
        },
        // Former-guild tickets remain preserved in the database/export: only the active guild
        // belongs in the staff queue. Prioritize waiting and older open issues over closed history.
        tickets: db.prepare(`SELECT t.*,c.name category_name FROM tickets t LEFT JOIN categories c ON c.id=t.category_id WHERE t.guild_id=?
          ORDER BY CASE WHEN t.status='open' AND t.claimed_by IS NULL AND t.ai_takeover=0 THEN 0 WHEN t.status='open' THEN 1 ELSE 2 END,
          CASE WHEN t.status='open' AND t.claimed_by IS NULL AND t.ai_takeover=0 THEN t.last_user_message_at END ASC,
          MAX(t.created_at,t.last_user_message_at,COALESCE(t.last_staff_message_at,0),COALESCE(t.ai_replied_at,0),COALESCE(t.closed_at,0)) DESC,t.id LIMIT 100`).all(guildId),
        categories: categories(),
        minecraft: minecraftOverview(client),
        settings: Object.fromEntries((db.prepare('SELECT key,value FROM settings').all() as any[]).map(x=>[x.key,x.value])),
        community, commands: [...commandNames,...ticketCommandNames].map(name=>({name,enabled:!(JSON.parse(settingValue('disabled_commands','[]')) as string[]).includes(name)})),
        server: { ...server.guild, connected: client.isReady(), bot_user: client.user?.tag || null },
        channels: server.channels, channel_categories: server.channel_categories, roles: server.roles
      });
    } catch(e:any) { res.status(500).json({error:e.message||'Could not load dashboard data.'}); }
  });

  app.get('/api/channels', async (req,res) => { if(!authorize(req,res))return; res.json(await channelOptions()); });

  app.post('/api/messages/publish', async (req,res) => {
    if(!authorize(req,res))return;
    try {
      const b=req.body||{}, channelId=String(b.channel_id||'').trim(), title=String(b.title||'').trim().slice(0,256), description=String(b.description||'').trim().slice(0,3800), label=String(b.button_label||'').trim().slice(0,80), url=String(b.button_url||'').trim();
      if(!channelId||!title||!description)return res.status(400).json({error:'Choose a channel and add a title and description.'});
      if(label&&!/^https?:\/\//i.test(url))return res.status(400).json({error:'Link buttons need an http or https URL.'});
      const channel=await client.channels.fetch(channelId).catch(()=>null), guildId=configuredGuildId();
      if(!channel?.isTextBased()||!('send'in channel)||!('guildId'in channel)||channel.guildId!==guildId)return res.status(400).json({error:'Choose a text channel in the configured server.'});
      const color=/^#[0-9a-f]{6}$/i.test(String(b.accent_color||''))?parseInt(String(b.accent_color).slice(1),16):0x2ed3a0;
      const components:any[]=[{type:17,accent_color:color,components:[{type:10,content:`## ${title}`},{type:14,divider:true,spacing:1},{type:10,content:description},{type:10,content:'-# OmniBot · We Create SMP'}]}];
      if(label)components.push({type:1,components:[{type:2,style:5,label,url}]});
      const posted=await channel.send({flags:MessageFlags.IsComponentsV2,components} as any);
      db.prepare('INSERT INTO audit_log(action,actor_id,detail,created_at) VALUES (?,?,?,?)').run('message.publish','portal',`channel=${channelId}; message=${posted.id}`,Date.now());res.json({ok:true,message_id:posted.id});
    }catch(e:any){res.status(400).json({error:e.message||'Could not publish that message.'});}
  });

  app.post('/api/tickets/:id/ai-takeover', async(req,res)=>{if(!authorize(req,res))return;try{await startAiTakeover(String(req.params.id),'portal');res.json({ok:true});}catch(e:any){res.status(400).json({error:e.message});}});
  app.post('/api/tickets/:id/hand-back', async(req,res)=>{if(!authorize(req,res))return;try{await stopAiTakeover(String(req.params.id),'portal');res.json({ok:true});}catch(e:any){res.status(400).json({error:e.message});}});
  app.post('/api/tickets/:id/claim', async(req,res)=>{if(!authorize(req,res))return;try{const ticket=db.prepare("SELECT id FROM tickets WHERE id=? AND guild_id=? AND status='open'").get(req.params.id,configuredGuildId());if(!ticket)return res.status(404).json({error:'Open ticket not found.'});await claimTicket(String(req.params.id),'portal');res.json({ok:true});}catch(e:any){res.status(400).json({error:e.message});}});

  app.post('/api/tickets/panel', async(req,res)=>{if(!authorize(req,res))return;try{const id=String(req.body?.channel_id||'');if(!id)return res.status(400).json({error:'Choose a channel first.'});await publishPanel(id);setSetting('panel_channel_id',id);res.json({ok:true});}catch(e:any){res.status(400).json({error:e.message});}});

  app.post('/api/giveaways', async(req,res)=>{
    if(!authorize(req,res))return;
    try{
      const channelId=String(req.body?.channel_id||''),prize=String(req.body?.prize||'').trim().slice(0,150),minutes=Number(req.body?.minutes),winners=Math.max(1,Math.min(10,Number(req.body?.winners)||1));
      if(!channelId||!prize||!Number.isInteger(minutes)||minutes<1||minutes>10080)return res.status(400).json({error:'Choose a channel, prize, and duration from 1 minute to 7 days.'});
      const channel=await client.channels.fetch(channelId).catch(()=>null);if(!channel?.isTextBased()||!('send'in channel)||!('guildId'in channel)||channel.guildId!==configuredGuildId())return res.status(400).json({error:'Choose a text channel in the configured server.'});
      const { createGiveaway }=await import('../bot/community.js');const giveaway=await createGiveaway(channel as any,channel.guildId,prize,minutes,winners,'portal');res.json({ok:true,id:giveaway.id});
    }catch(e:any){res.status(400).json({error:e.message||'Could not create giveaway.'});}
  });
  app.post('/api/giveaways/:id/end', async(req,res)=>{if(!authorize(req,res))return;try{await endGiveaway(client,String(req.params.id),'portal');res.json({ok:true});}catch(e:any){res.status(400).json({error:e.message});}});

  app.patch('/api/levels/:userId', (req,res)=>{if(!authorize(req,res))return;const guildId=configuredGuildId(),userId=String(req.params.userId),xp=Number(req.body?.xp);if(!Number.isInteger(xp)||xp<0)return res.status(400).json({error:'XP must be a non-negative whole number.'});const level=Math.floor(Math.sqrt(xp/100));db.prepare('INSERT INTO member_levels(guild_id,user_id,xp,level,last_message_at) VALUES (?,?,?,?,?) ON CONFLICT(guild_id,user_id) DO UPDATE SET xp=excluded.xp,level=excluded.level').run(guildId,userId,xp,level,Date.now());res.json({ok:true,level,xp});});
  app.delete('/api/levels/:userId', (req,res)=>{if(!authorize(req,res))return;db.prepare('DELETE FROM member_levels WHERE guild_id=? AND user_id=?').run(configuredGuildId(),String(req.params.userId));res.json({ok:true});});

  app.get('/api/categories',(req,res)=>{if(!authorize(req,res))return;res.json({categories:categories().map((c:any)=>({...c,staff_roles:JSON.parse(c.staff_roles),questions:JSON.parse(c.questions)}))});});
  app.post('/api/categories',(req,res)=>{if(!authorize(req,res))return;try{const b=req.body||{},id=String(b.id||randomBytes(5).toString('hex'));db.prepare(`INSERT INTO categories(id,name,description,emoji,staff_roles,channel_category,enabled,questions,require_topic) VALUES (@id,@name,@description,@emoji,@staff_roles,@channel_category,@enabled,@questions,@require_topic) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,emoji=excluded.emoji,staff_roles=excluded.staff_roles,channel_category=excluded.channel_category,enabled=excluded.enabled,questions=excluded.questions,require_topic=excluded.require_topic`).run({id,name:required(b.name),description:String(b.description||''),emoji:String(b.emoji||'🎟️'),staff_roles:JSON.stringify(Array.isArray(b.staff_roles)?b.staff_roles:[]),channel_category:String(b.channel_category||''),enabled:b.enabled===false?0:1,questions:JSON.stringify(Array.isArray(b.questions)?b.questions.slice(0,5):[]),require_topic:b.require_topic?1:0});res.json({ok:true,id});}catch(e:any){res.status(400).json({error:e.message});}});
  app.delete('/api/categories/:id',(req,res)=>{if(!authorize(req,res))return;db.prepare('UPDATE categories SET enabled=0 WHERE id=?').run(req.params.id);res.json({ok:true});});
  app.patch('/api/settings',async(req,res)=>{
    if(!authorize(req,res))return;
    if(minecraftKeys.some(key=>Object.hasOwn(req.body||{},key) && String(req.body[key])!==settingValue(key,''))){
      const problem=validateMinecraft(await fetchGuild() || undefined,req.body);
      if(problem)return res.status(400).json({error:problem});
    }
    const patch=req.body||{},minXp=Number(patch.level_xp_min??settingValue('level_xp_min','10')),maxXp=Number(patch.level_xp_max??settingValue('level_xp_max','20'));
    if(!Number.isInteger(minXp)||!Number.isInteger(maxXp)||minXp<0||maxXp<minXp||maxXp>1000)return res.status(400).json({error:'Level XP range must be whole numbers from 0 to 1000, with maximum at least minimum.'});
    if(patch.level_cooldown_seconds!==undefined&&(!Number.isInteger(Number(patch.level_cooldown_seconds))||Number(patch.level_cooldown_seconds)<5||Number(patch.level_cooldown_seconds)>3600))return res.status(400).json({error:'Level cooldown must be between 5 and 3600 seconds.'});
    if(patch.max_open_per_user!==undefined&&(!Number.isInteger(Number(patch.max_open_per_user))||Number(patch.max_open_per_user)<1||Number(patch.max_open_per_user)>25))return res.status(400).json({error:'Maximum open tickets must be from 1 to 25.'});
    if(patch.disabled_commands!==undefined){try{const disabled=JSON.parse(String(patch.disabled_commands));if(!Array.isArray(disabled)||disabled.some((name:string)=>!commandNames.includes(name)&&!ticketCommandNames.includes(name)))throw Error();}catch{return res.status(400).json({error:'Unknown or invalid command selection.'});}}
    for(const [k,v] of Object.entries(req.body||{})){
      if(![...minecraftKeys,'panel_channel_id','log_channel_id','max_open_per_user','ai_enabled','ai_system_prompt','groq_model','welcome_channel_id','autorole_ids','filter_words','filter_patterns','confession_channel_id','birthday_channel_id','level_enabled','level_xp_min','level_xp_max','level_cooldown_seconds','level_channel_id','disabled_commands'].includes(k))continue;
      if(k==='filter_patterns'){
        try{const patterns=JSON.parse(String(v));if(!Array.isArray(patterns)||patterns.length>40)throw Error();for(const pattern of patterns){const source=String(pattern);if(source.length>200||/\([^)]*[+*][^)]*\)\s*(?:[+*]|\{)/.test(source)||/(?:\.\*|\.\+){2}/.test(source))throw Error();new RegExp(source,'i');}}
        catch{return res.status(400).json({error:'Each regex filter must be valid JavaScript regular expression syntax.'});}
      }
      setSetting(k,String(v));
      if(k==='ai_enabled'&&String(v)==='false')db.prepare("UPDATE tickets SET ai_takeover=0 WHERE guild_id=? AND status='open' AND ai_takeover=1").run(configuredGuildId());
    }
    if(Object.prototype.hasOwnProperty.call(req.body||{},'disabled_commands'))await refreshRegisteredCommands();
    res.json({ok:true});
  });
  app.get('/api/export',(req,res)=>{if(!authorize(req,res))return;const data={version:1,exported_at:new Date().toISOString(),settings:db.prepare('SELECT key,value FROM settings').all(),categories:db.prepare('SELECT * FROM categories').all(),tickets:db.prepare("SELECT * FROM tickets WHERE status='closed'").all(),transcript_messages:db.prepare('SELECT * FROM transcript_messages').all(),audit_log:db.prepare('SELECT * FROM audit_log').all(),moderation_cases:db.prepare('SELECT * FROM moderation_cases').all(),member_levels:db.prepare('SELECT * FROM member_levels').all(),giveaways:db.prepare('SELECT * FROM giveaways').all(),giveaway_entries:db.prepare('SELECT * FROM giveaway_entries').all(),birthdays:db.prepare('SELECT * FROM birthdays').all()};res.setHeader('Content-Disposition','attachment; filename="omnibot-export.json"');res.json(data);});
  app.post('/api/import',(req,res)=>{if(!authorize(req,res))return;const d=req.body;if(!d||d.version!==1)return res.status(400).json({error:'Unsupported backup format.'});try{db.exec('BEGIN');for(const s of d.settings||[])setSetting(s.key,String(s.value));for(const c of d.categories||[])db.prepare('INSERT OR REPLACE INTO categories(id,name,description,emoji,staff_roles,channel_category,enabled,questions,require_topic) VALUES (@id,@name,@description,@emoji,@staff_roles,@channel_category,@enabled,@questions,@require_topic)').run(c);db.exec('COMMIT');res.json({ok:true});}catch(e:any){db.exec('ROLLBACK');res.status(400).json({error:e.message});}});
  app.post('/api/logout',(req,res)=>{const token=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');sessions.delete(token);res.json({ok:true});});
}
function settingValue(key:string,fallback:string){return String((db.prepare('SELECT value FROM settings WHERE key=?').get(key) as any)?.value||fallback);}
function required(v:any){if(typeof v!=='string'||!v.trim())throw new Error('This field is required.');return v.trim();}
