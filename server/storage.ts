import { users, servers, bans, banSyncs, auditLogs, type User, type InsertUser, type Server, type InsertServer, type Ban, type InsertBan, type BanSync, type AuditLog, type InsertAuditLog } from "@shared/schema";
import { db } from "./db";
import { eq, and, desc, sql } from "drizzle-orm";

export interface IStorage {
  // User methods
  getUser(id: string): Promise<User | undefined>;
  getUserByDiscordId(discordId: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(discordId: string, user: Partial<InsertUser>): Promise<User>;

  // Server methods
  getServer(id: string): Promise<Server | undefined>;
  getServerByDiscordId(discordId: string): Promise<Server | undefined>;
  getServersByOwnerId(ownerId: string): Promise<Server[]>;
  createServer(server: InsertServer): Promise<Server>;
  updateServer(discordId: string, server: Partial<InsertServer>): Promise<Server>;
  deleteServer(discordId: string): Promise<void>;

  // Ban methods
  getBan(id: string): Promise<Ban | undefined>;
  getBanByDiscordUserId(discordUserId: string): Promise<Ban | undefined>;
  getActiveBans(): Promise<Ban[]>;
  createBan(ban: InsertBan): Promise<Ban>;
  updateBan(id: string, ban: Partial<Ban>): Promise<Ban>;

  // Ban sync methods
  createBanSync(banId: string, serverId: string): Promise<BanSync>;
  updateBanSync(id: string, status: string, errorMessage?: string): Promise<BanSync>;
  getBanSyncsByBanId(banId: string): Promise<BanSync[]>;

  // Audit log methods
  createAuditLog(log: InsertAuditLog): Promise<AuditLog>;
  getRecentAuditLogs(limit?: number): Promise<AuditLog[]>;

  // Dashboard stats
  getDashboardStats(): Promise<{
    serverCount: number;
    activeBans: number;
    totalSyncs: number;
    recentActivity: AuditLog[];
  }>;
}

export class DatabaseStorage implements IStorage {
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByDiscordId(discordId: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.discordId, discordId));
    return user || undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db.insert(users).values(insertUser).returning();
    return user;
  }

  async updateUser(discordId: string, userData: Partial<InsertUser>): Promise<User> {
    const [user] = await db
      .update(users)
      .set(userData)
      .where(eq(users.discordId, discordId))
      .returning();
    return user;
  }

  async getServer(id: string): Promise<Server | undefined> {
    const [server] = await db.select().from(servers).where(eq(servers.id, id));
    return server || undefined;
  }

  async getServerByDiscordId(discordId: string): Promise<Server | undefined> {
    const [server] = await db.select().from(servers).where(eq(servers.discordId, discordId));
    return server || undefined;
  }

  async getServersByOwnerId(ownerId: string): Promise<Server[]> {
    return db.select().from(servers).where(eq(servers.ownerId, ownerId));
  }

  async createServer(insertServer: InsertServer): Promise<Server> {
    const [server] = await db.insert(servers).values(insertServer).returning();
    return server;
  }

  async updateServer(discordId: string, serverData: Partial<InsertServer>): Promise<Server> {
    const [server] = await db
      .update(servers)
      .set(serverData)
      .where(eq(servers.discordId, discordId))
      .returning();
    return server;
  }

  async deleteServer(discordId: string): Promise<void> {
    await db.delete(servers).where(eq(servers.discordId, discordId));
  }

  async getBan(id: string): Promise<Ban | undefined> {
    const [ban] = await db.select().from(bans).where(eq(bans.id, id));
    return ban || undefined;
  }

  async getBanByDiscordUserId(discordUserId: string): Promise<Ban | undefined> {
    const [ban] = await db
      .select()
      .from(bans)
      .where(and(eq(bans.discordUserId, discordUserId), eq(bans.isActive, true)));
    return ban || undefined;
  }

  async getActiveBans(): Promise<Ban[]> {
    return db.select().from(bans).where(eq(bans.isActive, true));
  }

  async createBan(insertBan: InsertBan): Promise<Ban> {
    const [ban] = await db.insert(bans).values(insertBan).returning();
    return ban;
  }

  async updateBan(id: string, banData: Partial<Ban>): Promise<Ban> {
    const [ban] = await db
      .update(bans)
      .set(banData)
      .where(eq(bans.id, id))
      .returning();
    return ban;
  }

  async createBanSync(banId: string, serverId: string): Promise<BanSync> {
    const [banSync] = await db
      .insert(banSyncs)
      .values({
        banId,
        serverId,
        status: 'pending',
      })
      .returning();
    return banSync;
  }

  async updateBanSync(id: string, status: string, errorMessage?: string): Promise<BanSync> {
    const [banSync] = await db
      .update(banSyncs)
      .set({
        status,
        errorMessage,
        syncedAt: new Date(),
      })
      .where(eq(banSyncs.id, id))
      .returning();
    return banSync;
  }

  async getBanSyncsByBanId(banId: string): Promise<BanSync[]> {
    return db.select().from(banSyncs).where(eq(banSyncs.banId, banId));
  }

  async createAuditLog(insertLog: InsertAuditLog): Promise<AuditLog> {
    const [log] = await db.insert(auditLogs).values(insertLog).returning();
    return log;
  }

  async getRecentAuditLogs(limit = 10): Promise<AuditLog[]> {
    return db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);
  }

  async getDashboardStats(): Promise<{
    serverCount: number;
    activeBans: number;
    totalSyncs: number;
    recentActivity: AuditLog[];
  }> {
    const [serverCountResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(servers)
      .where(eq(servers.isConnected, true));

    const [activeBansResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(bans)
      .where(eq(bans.isActive, true));

    const [totalSyncsResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(banSyncs);

    const recentActivity = await this.getRecentAuditLogs(5);

    return {
      serverCount: serverCountResult?.count || 0,
      activeBans: activeBansResult?.count || 0,
      totalSyncs: totalSyncsResult?.count || 0,
      recentActivity,
    };
  }
}

export const storage = new DatabaseStorage();
