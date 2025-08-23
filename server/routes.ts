import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { insertBanSchema, insertAuditLogSchema } from "@shared/schema";
import { initializeBot } from "./bot";
import { initializeDiscordAuth } from "./services/discord-oauth";
import { syncBanToAllServers, syncUnbanToAllServers } from "./services/moderation-sync";

export async function registerRoutes(app: Express): Promise<Server> {
  // Initialize Discord OAuth
  initializeDiscordAuth(app);

  // Initialize Discord bot
  await initializeBot();

  // Auth middleware
  const requireAuth = (req: any, res: any, next: any) => {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    next();
  };

  // Get current user
  app.get("/api/auth/me", (req: any, res) => {
    if (req.user) {
      res.json(req.user);
    } else {
      res.status(401).json({ message: "Not authenticated" });
    }
  });

  // Logout
  app.post("/api/auth/logout", (req: any, res) => {
    req.logout(() => {
      res.json({ success: true });
    });
  });

  // Get dashboard stats
  app.get("/api/dashboard/stats", requireAuth, async (req, res) => {
    try {
      const stats = await storage.getDashboardStats();
      res.json(stats);
    } catch (error) {
      console.error("Error fetching dashboard stats:", error);
      res.status(500).json({ message: "Failed to fetch dashboard stats" });
    }
  });

  // Get user's servers
  app.get("/api/servers", requireAuth, async (req: any, res) => {
    try {
      const servers = await storage.getServersByOwnerId(req.user.discordId);
      res.json(servers);
    } catch (error) {
      console.error("Error fetching servers:", error);
      res.status(500).json({ message: "Failed to fetch servers" });
    }
  });

  // Add server
  app.post("/api/servers", requireAuth, async (req: any, res) => {
    try {
      const serverData = req.body;
      const server = await storage.createServer({
        ...serverData,
        ownerId: req.user.discordId,
      });
      res.json(server);
    } catch (error) {
      console.error("Error adding server:", error);
      res.status(500).json({ message: "Failed to add server" });
    }
  });

  // Remove server
  app.delete("/api/servers/:discordId", requireAuth, async (req: any, res) => {
    try {
      await storage.deleteServer(req.params.discordId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error removing server:", error);
      res.status(500).json({ message: "Failed to remove server" });
    }
  });

  // Global ban user
  app.post("/api/moderation/ban", requireAuth, async (req: any, res) => {
    try {
      const banData = insertBanSchema.parse({
        ...req.body,
        moderatorId: req.user.discordId,
      });

      const ban = await storage.createBan(banData);
      
      // Sync ban to all servers
      const syncResult = await syncBanToAllServers(ban);
      
      // Create audit log
      await storage.createAuditLog({
        action: 'ban',
        targetUserId: ban.discordUserId,
        targetUsername: ban.username,
        moderatorId: req.user.discordId,
        reason: ban.reason,
        serverCount: syncResult.successful.length,
        status: syncResult.failed.length === 0 ? 'completed' : 'partial',
        metadata: { syncResult },
      });

      res.json({ ban, syncResult });
    } catch (error) {
      console.error("Error creating global ban:", error);
      res.status(500).json({ message: "Failed to create global ban" });
    }
  });

  // Global unban user
  app.post("/api/moderation/unban", requireAuth, async (req: any, res) => {
    try {
      const { discordUserId, reason } = req.body;
      
      const ban = await storage.getBanByDiscordUserId(discordUserId);
      if (!ban) {
        return res.status(404).json({ message: "Ban not found" });
      }

      // Update ban to inactive
      await storage.updateBan(ban.id, { isActive: false });
      
      // Sync unban to all servers
      const syncResult = await syncUnbanToAllServers(discordUserId);
      
      // Create audit log
      await storage.createAuditLog({
        action: 'unban',
        targetUserId: discordUserId,
        targetUsername: ban.username,
        moderatorId: req.user.discordId,
        reason,
        serverCount: syncResult.successful.length,
        status: syncResult.failed.length === 0 ? 'completed' : 'partial',
        metadata: { syncResult },
      });

      res.json({ success: true, syncResult });
    } catch (error) {
      console.error("Error creating global unban:", error);
      res.status(500).json({ message: "Failed to create global unban" });
    }
  });

  // Get active bans
  app.get("/api/moderation/bans", requireAuth, async (req, res) => {
    try {
      const bans = await storage.getActiveBans();
      res.json(bans);
    } catch (error) {
      console.error("Error fetching bans:", error);
      res.status(500).json({ message: "Failed to fetch bans" });
    }
  });

  // Get audit logs
  app.get("/api/audit-logs", requireAuth, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const logs = await storage.getRecentAuditLogs(limit);
      res.json(logs);
    } catch (error) {
      console.error("Error fetching audit logs:", error);
      res.status(500).json({ message: "Failed to fetch audit logs" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
