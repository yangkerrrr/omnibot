import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, boolean, integer, jsonb } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  discordId: varchar("discord_id").notNull().unique(),
  username: text("username").notNull(),
  discriminator: varchar("discriminator", { length: 4 }),
  avatar: text("avatar"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const servers = pgTable("servers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  discordId: varchar("discord_id").notNull().unique(),
  name: text("name").notNull(),
  icon: text("icon"),
  memberCount: integer("member_count").default(0),
  ownerId: varchar("owner_id").notNull(),
  isConnected: boolean("is_connected").default(true),
  permissions: varchar("permissions").notNull(),
  addedAt: timestamp("added_at").defaultNow(),
});

export const bans = pgTable("bans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  discordUserId: varchar("discord_user_id").notNull(),
  username: text("username").notNull(),
  reason: text("reason"),
  moderatorId: varchar("moderator_id").notNull(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export const banSyncs = pgTable("ban_syncs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  banId: varchar("ban_id").notNull(),
  serverId: varchar("server_id").notNull(),
  status: varchar("status").notNull(), // 'pending', 'completed', 'failed'
  errorMessage: text("error_message"),
  syncedAt: timestamp("synced_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  action: varchar("action").notNull(), // 'ban', 'unban', 'sync'
  targetUserId: varchar("target_user_id"),
  targetUsername: text("target_username"),
  moderatorId: varchar("moderator_id").notNull(),
  reason: text("reason"),
  serverCount: integer("server_count").default(0),
  status: varchar("status").notNull(), // 'completed', 'failed', 'partial'
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  ownedServers: many(servers),
  auditLogs: many(auditLogs),
}));

export const serversRelations = relations(servers, ({ one, many }) => ({
  owner: one(users, {
    fields: [servers.ownerId],
    references: [users.discordId],
  }),
  banSyncs: many(banSyncs),
}));

export const bansRelations = relations(bans, ({ one, many }) => ({
  moderator: one(users, {
    fields: [bans.moderatorId],
    references: [users.discordId],
  }),
  syncs: many(banSyncs),
}));

export const banSyncsRelations = relations(banSyncs, ({ one }) => ({
  ban: one(bans, {
    fields: [banSyncs.banId],
    references: [bans.id],
  }),
  server: one(servers, {
    fields: [banSyncs.serverId],
    references: [servers.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  moderator: one(users, {
    fields: [auditLogs.moderatorId],
    references: [users.discordId],
  }),
}));

// Insert schemas
export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
});

export const insertServerSchema = createInsertSchema(servers).omit({
  id: true,
  addedAt: true,
});

export const insertBanSchema = createInsertSchema(bans).omit({
  id: true,
  createdAt: true,
});

export const insertAuditLogSchema = createInsertSchema(auditLogs).omit({
  id: true,
  createdAt: true,
});

// Types
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type Server = typeof servers.$inferSelect;
export type InsertServer = z.infer<typeof insertServerSchema>;
export type Ban = typeof bans.$inferSelect;
export type InsertBan = z.infer<typeof insertBanSchema>;
export type BanSync = typeof banSyncs.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;
export type InsertAuditLog = z.infer<typeof insertAuditLogSchema>;
