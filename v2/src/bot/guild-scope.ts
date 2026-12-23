export function configuredGuildId(): string | null {
  const id = process.env.DISCORD_GUILD_ID?.trim();
  return id || null;
}

export function isConfiguredGuild(guildId: unknown): guildId is string {
  const configured = configuredGuildId();
  return configured !== null && guildId === configured;
}

export function isConfiguredChannel(channel: unknown): boolean {
  return !!channel && typeof channel === 'object' && 'guildId' in channel && isConfiguredGuild(channel.guildId);
}
