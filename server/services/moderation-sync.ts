import { client } from '../bot';
import { storage } from '../storage';
import { Ban } from '@shared/schema';

export async function syncBanToAllServers(ban: Ban) {
  const successful: string[] = [];
  const failed: Array<{ serverId: string; error: string }> = [];

  if (!client.isReady()) {
    throw new Error('Discord bot is not ready');
  }

  // Get all connected servers
  for (const guild of Array.from(client.guilds.cache.values())) {
    try {
      await guild.bans.create(ban.discordUserId, {
        reason: `OmniBan Global: ${ban.reason}`,
      });

      successful.push(guild.id);

      // Create ban sync record
      await storage.createBanSync(ban.id, guild.id);
      await storage.updateBanSync(ban.id, 'completed');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      failed.push({ serverId: guild.id, error: errorMessage });

      // Create failed sync record
      const banSync = await storage.createBanSync(ban.id, guild.id);
      await storage.updateBanSync(banSync.id, 'failed', errorMessage);
    }
  }

  return { successful, failed };
}

export async function syncUnbanToAllServers(discordUserId: string) {
  const successful: string[] = [];
  const failed: Array<{ serverId: string; error: string }> = [];

  if (!client.isReady()) {
    throw new Error('Discord bot is not ready');
  }

  // Get all connected servers
  for (const guild of Array.from(client.guilds.cache.values())) {
    try {
      await guild.bans.remove(discordUserId, 'OmniBan Global Unban');
      successful.push(guild.id);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      failed.push({ serverId: guild.id, error: errorMessage });
    }
  }

  return { successful, failed };
}

export async function syncAllBansToServer(guildId: string) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) {
    throw new Error('Guild not found');
  }

  const activeBans = await storage.getActiveBans();
  const successful: string[] = [];
  const failed: Array<{ userId: string; error: string }> = [];

  for (const ban of activeBans) {
    try {
      await guild.bans.create(ban.discordUserId, {
        reason: `OmniBan Sync: ${ban.reason}`,
      });
      successful.push(ban.discordUserId);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      failed.push({ userId: ban.discordUserId, error: errorMessage });
    }
  }

  return { successful, failed };
}
