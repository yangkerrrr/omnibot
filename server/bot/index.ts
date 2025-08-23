import { Client, GatewayIntentBits, Events } from 'discord.js';
import { storage } from '../storage';
import { registerCommands } from './commands';
import { setupEventHandlers } from './events';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildBans,
    GatewayIntentBits.GuildMembers,
  ],
});

export async function initializeBot() {
  const botToken = process.env.DISCORD_BOT_TOKEN || process.env.BOT_TOKEN;
  
  if (!botToken) {
    console.error('Discord bot token not provided');
    return;
  }

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`Bot is ready! Logged in as ${readyClient.user.tag}`);
    
    // Register slash commands
    await registerCommands(readyClient);
    
    // Update server data for all connected guilds
    for (const guild of Array.from(readyClient.guilds.cache.values())) {
      try {
        const existingServer = await storage.getServerByDiscordId(guild.id);
        if (existingServer) {
          await storage.updateServer(guild.id, {
            name: guild.name,
            icon: guild.iconURL(),
            memberCount: guild.memberCount,
            isConnected: true,
          });
        }
      } catch (error) {
        console.error(`Error updating server ${guild.name}:`, error);
      }
    }
  });

  // Setup event handlers
  setupEventHandlers(client);

  // Login to Discord
  try {
    await client.login(botToken);
  } catch (error) {
    console.error('Failed to login to Discord:', error);
  }

  return client;
}

export { client };
