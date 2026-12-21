import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const file=process.env.DATABASE_PATH||'./data/omnibot.sqlite';
mkdirSync(dirname(file),{recursive:true});
export const db=new DatabaseSync(file);
db.exec('PRAGMA journal_mode=WAL;');
db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',emoji TEXT NOT NULL DEFAULT '🎟️',staff_roles TEXT NOT NULL DEFAULT '[]',channel_category TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 1,questions TEXT NOT NULL DEFAULT '[]',require_topic INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,channel_id TEXT NOT NULL UNIQUE,category_id TEXT NOT NULL,creator_id TEXT NOT NULL,topic TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',claimed_by TEXT,ai_takeover INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,last_user_message_at INTEGER NOT NULL,last_staff_message_at INTEGER,ai_replied_at INTEGER,closed_at INTEGER);
CREATE TABLE IF NOT EXISTS transcript_messages (id INTEGER PRIMARY KEY AUTOINCREMENT,ticket_id TEXT NOT NULL,author_id TEXT NOT NULL,author_name TEXT NOT NULL,content TEXT NOT NULL,created_at INTEGER NOT NULL,is_staff INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT,action TEXT NOT NULL,actor_id TEXT NOT NULL,detail TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS minecraft_links (guild_id TEXT NOT NULL,discord_id TEXT NOT NULL,uuid TEXT NOT NULL,name TEXT NOT NULL,linked_at INTEGER NOT NULL,PRIMARY KEY(guild_id,discord_id),UNIQUE(guild_id,uuid));
CREATE TABLE IF NOT EXISTS moderation_cases (id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,user_id TEXT NOT NULL,moderator_id TEXT NOT NULL,action TEXT NOT NULL,reason TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS member_levels (guild_id TEXT NOT NULL,user_id TEXT NOT NULL,xp INTEGER NOT NULL DEFAULT 0,level INTEGER NOT NULL DEFAULT 0,last_message_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(guild_id,user_id));
CREATE TABLE IF NOT EXISTS giveaways (id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,channel_id TEXT NOT NULL,message_id TEXT NOT NULL,host_id TEXT NOT NULL,prize TEXT NOT NULL,winner_count INTEGER NOT NULL DEFAULT 1,ends_at INTEGER NOT NULL,ended_at INTEGER);
CREATE TABLE IF NOT EXISTS giveaway_entries (giveaway_id TEXT NOT NULL,user_id TEXT NOT NULL,entered_at INTEGER NOT NULL,PRIMARY KEY(giveaway_id,user_id));
CREATE TABLE IF NOT EXISTS birthdays (guild_id TEXT NOT NULL,user_id TEXT NOT NULL,month INTEGER NOT NULL,day INTEGER NOT NULL,PRIMARY KEY(guild_id,user_id));
CREATE TABLE IF NOT EXISTS launcher_pair_codes (code_hash TEXT PRIMARY KEY,ticket_id TEXT NOT NULL,user_id TEXT NOT NULL,expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS launcher_pairs (ticket_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,launcher_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS launcher_actions (id TEXT PRIMARY KEY,ticket_id TEXT NOT NULL,user_id TEXT NOT NULL,launcher_id TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',result TEXT,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS launcher_actions_poll ON launcher_actions(launcher_id,status,expires_at);
INSERT OR IGNORE INTO settings(key,value) VALUES ('panel_channel_id',''),('log_channel_id',''),('max_open_per_user','3'),('ai_enabled','true'),('groq_model','openai/gpt-oss-20b'),('welcome_channel_id',''),('autorole_ids','[]'),('filter_words','[]'),('filter_patterns','[]'),('confession_channel_id',''),('birthday_channel_id',''),('ai_system_prompt','You are OmniBot, a helpful support assistant for the We Create SMP Minecraft community, a Create-focused NeoForge SMP. Give concise general guidance, never claim to change server state or override staff decisions, and clearly direct appeals, account actions, grief reports, or anything uncertain to human staff.'),('level_enabled','true'),('level_xp_min','10'),('level_xp_max','20'),('level_cooldown_seconds','60'),('level_channel_id',''),('disabled_commands','[]');`);
db.prepare("UPDATE settings SET value='openai/gpt-oss-20b' WHERE key='groq_model' AND value IN ('llama-3.3-70b-versatile','openai/gpt-oss-120b')").run();
const ticketColumns=db.prepare('PRAGMA table_info(tickets)').all() as {name:string}[];
if(!ticketColumns.some(column=>column.name==='ai_takeover'))db.exec('ALTER TABLE tickets ADD COLUMN ai_takeover INTEGER NOT NULL DEFAULT 0');
export function setting(key:string){return db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;}
export function setSetting(key:string,value:string){db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);}

