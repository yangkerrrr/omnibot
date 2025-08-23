import { Client, SlashCommandBuilder, ChatInputCommandInteraction, PermissionFlagsBits } from 'discord.js';
import { storage } from '../storage';

const commands = [
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a user from this server and sync across all connected servers')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to ban')
        .setRequired(true))
    .addStringOption(option =>
      option.setName('reason')
        .setDescription('Reason for the ban')
        .setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

  new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Unban a user from this server and sync across all connected servers')
    .addStringOption(option =>
      option.setName('userid')
        .setDescription('The Discord ID of the user to unban')
        .setRequired(true))
    .addStringOption(option =>
      option.setName('reason')
        .setDescription('Reason for the unban')
        .setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

  new SlashCommandBuilder()
    .setName('sync')
    .setDescription('Manually sync all active bans to this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
];

export async function registerCommands(client: Client) {
  try {
    console.log('Started refreshing application (/) commands.');

    if (client.application) {
      await client.application.commands.set(commands);
      console.log('Successfully reloaded application (/) commands.');
    }
  } catch (error) {
    console.error('Error refreshing commands:', error);
  }
}

export async function handleBanCommand(interaction: ChatInputCommandInteraction) {
  if (!interaction.guild) return;

  const user = interaction.options.getUser('user', true);
  const reason = interaction.options.getString('reason') || 'No reason provided';

  try {
    // Ban the user from the current guild
    await interaction.guild.bans.create(user.id, { reason });

    // Create global ban record
    const ban = await storage.createBan({
      discordUserId: user.id,
      username: `${user.username}#${user.discriminator}`,
      reason,
      moderatorId: interaction.user.id,
    });

    // Create audit log
    await storage.createAuditLog({
      action: 'ban',
      targetUserId: user.id,
      targetUsername: ban.username,
      moderatorId: interaction.user.id,
      reason,
      serverCount: 1,
      status: 'completed',
    });

    await interaction.reply({
      content: `✅ Successfully banned ${user.tag} and initiated cross-server sync.`,
      ephemeral: true,
    });
  } catch (error) {
    console.error('Error executing ban command:', error);
    await interaction.reply({
      content: '❌ Failed to ban user. Please check my permissions.',
      ephemeral: true,
    });
  }
}

export async function handleUnbanCommand(interaction: ChatInputCommandInteraction) {
  if (!interaction.guild) return;

  const userId = interaction.options.getString('userid', true);
  const reason = interaction.options.getString('reason') || 'No reason provided';

  try {
    // Unban the user from the current guild
    await interaction.guild.bans.remove(userId, reason);

    // Update global ban record
    const ban = await storage.getBanByDiscordUserId(userId);
    if (ban) {
      await storage.updateBan(ban.id, { isActive: false });
    }

    // Create audit log
    await storage.createAuditLog({
      action: 'unban',
      targetUserId: userId,
      targetUsername: ban?.username || 'Unknown User',
      moderatorId: interaction.user.id,
      reason,
      serverCount: 1,
      status: 'completed',
    });

    await interaction.reply({
      content: `✅ Successfully unbanned user and initiated cross-server sync.`,
      ephemeral: true,
    });
  } catch (error) {
    console.error('Error executing unban command:', error);
    await interaction.reply({
      content: '❌ Failed to unban user. Please check the user ID and my permissions.',
      ephemeral: true,
    });
  }
}

export async function handleSyncCommand(interaction: ChatInputCommandInteraction) {
  if (!interaction.guild) return;

  await interaction.deferReply({ ephemeral: true });

  try {
    const activeBans = await storage.getActiveBans();
    let syncCount = 0;
    let errorCount = 0;

    for (const ban of activeBans) {
      try {
        await interaction.guild.bans.create(ban.discordUserId, { 
          reason: `Global ban sync: ${ban.reason}` 
        });
        syncCount++;
      } catch (error) {
        // User might already be banned or bot lacks permissions
        errorCount++;
      }
    }

    await interaction.editReply({
      content: `✅ Sync completed! Applied ${syncCount} bans. ${errorCount > 0 ? `${errorCount} failed (may already be banned).` : ''}`,
    });
  } catch (error) {
    console.error('Error executing sync command:', error);
    await interaction.editReply({
      content: '❌ Failed to sync bans. Please check my permissions.',
    });
  }
}
