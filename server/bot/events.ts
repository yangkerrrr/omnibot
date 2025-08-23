import { Client, Events, Guild } from 'discord.js';
import { storage } from '../storage';
import { handleBanCommand, handleUnbanCommand, handleSyncCommand } from './commands';

export function setupEventHandlers(client: Client) {
  // Handle slash commands
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    switch (interaction.commandName) {
      case 'ban':
        await handleBanCommand(interaction);
        break;
      case 'unban':
        await handleUnbanCommand(interaction);
        break;
      case 'sync':
        await handleSyncCommand(interaction);
        break;
    }
  });

  // Handle guild joins
  client.on(Events.GuildCreate, async (guild: Guild) => {
    try {
      console.log(`Bot joined guild: ${guild.name} (${guild.id})`);
      
      // Auto-sync all active bans to the new server
      const activeBans = await storage.getActiveBans();
      let syncCount = 0;

      for (const ban of activeBans) {
        try {
          await guild.bans.create(ban.discordUserId, {
            reason: `OmniBan auto-sync: ${ban.reason}`,
          });
          syncCount++;
        } catch (error) {
          console.error(`Failed to sync ban for user ${ban.discordUserId}:`, error);
        }
      }

      console.log(`Auto-synced ${syncCount} bans to ${guild.name}`);

      // Create audit log for auto-sync
      if (syncCount > 0) {
        await storage.createAuditLog({
          action: 'sync',
          moderatorId: 'system',
          reason: 'Auto-sync on server join',
          serverCount: 1,
          status: 'completed',
          metadata: { 
            guildId: guild.id, 
            guildName: guild.name, 
            syncedBans: syncCount 
          },
        });
      }
    } catch (error) {
      console.error(`Error handling guild join for ${guild.name}:`, error);
    }
  });

  // Handle guild leaves
  client.on(Events.GuildDelete, async (guild: Guild) => {
    try {
      console.log(`Bot left guild: ${guild.name} (${guild.id})`);
      
      // Update server status
      const server = await storage.getServerByDiscordId(guild.id);
      if (server) {
        await storage.updateServer(guild.id, { isConnected: false });
      }
    } catch (error) {
      console.error(`Error handling guild leave for ${guild.name}:`, error);
    }
  });

  // Handle manual bans (not from bot commands)
  client.on(Events.GuildBanAdd, async (ban) => {
    try {
      // Check if this ban was created by our bot
      const auditLogs = await ban.guild.fetchAuditLogs({
        type: 22, // BAN action type
        limit: 1,
      });

      const banLog = auditLogs.entries.first();
      if (banLog && banLog.executor?.id === client.user?.id) {
        // This ban was created by our bot, skip processing
        return;
      }

      // This was a manual ban by a moderator, sync it globally
      const existingBan = await storage.getBanByDiscordUserId(ban.user.id);
      if (!existingBan) {
        const newBan = await storage.createBan({
          discordUserId: ban.user.id,
          username: `${ban.user.username}#${ban.user.discriminator}`,
          reason: ban.reason || 'Manual ban - no reason provided',
          moderatorId: banLog?.executor?.id || 'unknown',
        });

        // TODO: Implement cross-server sync for manual bans
        console.log(`Manual ban detected for ${ban.user.tag}, created global ban record`);
      }
    } catch (error) {
      console.error('Error handling manual ban:', error);
    }
  });
}
