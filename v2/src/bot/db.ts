import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const file=process.env.DATABASE_PATH||'./data/omnibot.sqlite'; mkdirSync(dirname(file),{recursive:true});
export const db=new DatabaseSync(file); db.exec('PRAGMA journal_mode = WAL;')
db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',emoji TEXT NOT NULL DEFAULT '🎟️',staff_roles TEXT NOT NULL DEFAULT '[]',channel_category TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 1,questions TEXT NOT NULL DEFAULT '[]',require_topic INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,channel_id TEXT NOT NULL UNIQUE,category_id TEXT NOT NULL,creator_id TEXT NOT NULL,topic TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',claimed_by TEXT,created_at INTEGER NOT NULL,last_user_message_at INTEGER NOT NULL,last_staff_message_at INTEGER,ai_replied_at INTEGER,closed_at INTEGER);
CREATE TABLE IF NOT EXISTS transcript_messages (id INTEGER PRIMARY KEY AUTOINCREMENT,ticket_id TEXT NOT NULL,author_id TEXT NOT NULL,author_name TEXT NOT NULL,content TEXT NOT NULL,created_at INTEGER NOT NULL,is_staff INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT,action TEXT NOT NULL,actor_id TEXT NOT NULL,detail TEXT NOT NULL,created_at INTEGER NOT NULL);
INSERT OR IGNORE INTO settings(key,value) VALUES ('panel_channel_id',''),('log_channel_id',''),('max_open_per_user','3'),('ai_enabled','true'),('groq_model','llama-3.3-70b-versatile'),('ai_system_prompt','You are OmniBot, a helpful support assistant for the We Create SMP Minecraft community, a Create-focused NeoForge SMP. Give concise general guidance, never claim to change server state or override staff decisions, and clearly direct appeals, account actions, grief reports, or anything uncertain to human staff.');`);
export function setting(key:string){return db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;}
export function setSetting(key:string,value:string){db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);}

