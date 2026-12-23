import { Client, type ChatInputCommandInteraction, ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { RoadmapPublisher, ROADMAP_MARKER, STATUSES, type RoadmapItem, type RoadmapStatus, type RoadmapTransport, type RoadmapImage, scriptRenderer } from './roadmap.js';

const configured = () => process.env.ROADMAP_CHANNEL_ID?.trim() || '';
const guildId = () => process.env.DISCORD_GUILD_ID?.trim() || '';
function settings() {
  const dataRoot = dirname(resolve(process.env.DATABASE_PATH || './data/omnibot.sqlite'));
  const renderer = resolve(process.env.ROADMAP_RENDERER || './scripts/render_roadmap_png.mjs');
  return {
    dataPath: resolve(process.env.ROADMAP_DATA_PATH || join(dataRoot, 'roadmap.json')),
    statePath: resolve(process.env.ROADMAP_STATE_PATH || join(dataRoot, 'roadmap-state.json')),
    renderer,
  };
}
let instance: RoadmapPublisher | undefined;
function publisher() {
  if (!instance) {
    const paths = settings();
    instance = new RoadmapPublisher({
      ...paths,
      render: scriptRenderer(paths.renderer),
      rendererRevision: async () => {
        const hash = createHash('sha256').update(await readFile(paths.renderer));
        const svgPath = resolve(dirname(paths.renderer), 'render_roadmap.mjs');
        if (svgPath !== paths.renderer) {
          try { hash.update(await readFile(svgPath)); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        }
        return hash.digest('hex');
      },
    });
  }
  return instance;
}
export const roadmapCommand = new SlashCommandBuilder()
  .setName('roadmap').setDescription('Manage the We Create SMP development roadmap')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(sub => sub.setName('publish').setDescription('Refresh the configured roadmap message'))
  .addSubcommand(sub => sub.setName('status').setDescription('Show current roadmap items and target'))
  .addSubcommand(sub => sub.setName('upsert').setDescription('Add or edit an item by stable ID')
    .addStringOption(o=>o.setName('id').setDescription('Unique lowercase ID, such as launcher-release').setMaxLength(50).setRequired(true))
    .addStringOption(o=>o.setName('title').setDescription('Short feature title').setMaxLength(80).setRequired(true))
    .addStringOption(o=>o.setName('detail').setDescription('Brief progress note').setMaxLength(240).setRequired(true))
    .addStringOption(o=>o.setName('project').setDescription('Project name').setMaxLength(40).setRequired(true))
    .addStringOption(o=>o.setName('status').setDescription('Roadmap category').setRequired(true).addChoices(...STATUSES.map(s=>({name:s,value:s}))))
    .addStringOption(o=>o.setName('link').setDescription('Optional HTTPS issue or PR link').setMaxLength(300))
    .addStringOption(o=>o.setName('page').setDescription('Optional detail page group').setMaxLength(70))
    .addStringOption(o=>o.setName('project-label').setDescription('Optional service display name').setMaxLength(60)))
  .addSubcommand(sub => sub.setName('remove').setDescription('Remove an item by stable ID')
    .addStringOption(o=>o.setName('id').setDescription('Stable item ID').setMaxLength(50).setRequired(true)));

async function transport(client: Client): Promise<RoadmapTransport> {
  const target = configured(), guild = guildId();
  if (!target || !guild) throw new Error('Roadmap channel or guild ID is not configured.');
  const channel = await client.channels.fetch(target);
  if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) || channel.guildId !== guild) throw new Error('Roadmap channel is unavailable or belongs to another guild.');
  const authorId = client.user?.id;
  if (!authorId) throw new Error('OmniBot is not ready.');
  const member = channel.guild.members.me;
  if (!member || !channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.AttachFiles])) throw new Error('OmniBot lacks roadmap channel permissions.');
  const isRoadmap = (message: {author:{id:string};content:string}) => message.author.id===authorId && message.content.endsWith(ROADMAP_MARKER);
  const get = async (id: string) => {
    const msg = await channel.messages.fetch(id);
    if (!isRoadmap(msg)) throw new Error('Saved roadmap message is not owned by OmniBot or marker is missing.');
    return msg;
  };
  const options = (content:string,images:RoadmapImage[]) => ({ content, files:images.map(image=>({attachment:image.png,name:image.filename,description:image.alt})), allowedMentions:{parse:[] as ('roles'|'users'|'everyone')[]} });
  return {
    channelId: target,
    find: async () => {
      const recent = await channel.messages.fetch({limit:100});
      const candidates = recent.filter(isRoadmap);
      if (candidates.size > 1) throw new Error('Multiple roadmap messages found; manual reconciliation required.');
      return candidates.first()?.id || null;
    },
    verify: async id => { await get(id); },
    send: async (content,images)=>(await channel.send(options(content,images))).id,
    edit: async (id,content,images)=>{ const msg=await get(id); await msg.edit({...options(content,images),attachments:[]}); },
  };
}
export async function refreshRoadmap(client: Client) {
  if (!configured()) throw new Error('ROADMAP_CHANNEL_ID is not set.');
  return publisher().publish(await transport(client));
}
let sweeping=false;
export async function runRoadmapSweep(client: Client) {
  if (!configured() || sweeping) return;
  sweeping=true;
  try { await refreshRoadmap(client); }
  catch { console.warn('OmniBot roadmap update deferred; check configuration, permissions, JSON, or saved message state.'); }
  finally { sweeping=false; }
}
export async function roadmapInteraction(client: Client, interaction: ChatInputCommandInteraction) {
  if (!interaction.inGuild() || interaction.guildId!==guildId() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({content:'Manage Server permission in the configured guild is required.',flags:MessageFlags.Ephemeral}); return;
  }
  await interaction.deferReply({flags:MessageFlags.Ephemeral});
  try {
    const sub=interaction.options.getSubcommand();
    if (sub==='status') {
      const roadmap=await publisher().read();
      const items=roadmap.items.map(i=>`${i.id} | ${i.status} | ${i.title}`).join('\n');
      const summary=`Target: ${configured()||'not configured'}\n${items||'No items'}`;
      await interaction.editReply({content:summary.slice(0,1950),allowedMentions:{parse:[]}});
      return;
    }
    if (!configured()) throw new Error('ROADMAP_CHANNEL_ID is not configured.');
    // Validate the destination before modifying local data.
    await transport(client);
    if (sub==='upsert') {
      const item: RoadmapItem={id:interaction.options.getString('id',true),title:interaction.options.getString('title',true),detail:interaction.options.getString('detail',true),project:interaction.options.getString('project',true),status:interaction.options.getString('status',true) as RoadmapStatus,link:interaction.options.getString('link')||undefined,page:interaction.options.getString('page')||undefined,projectLabel:interaction.options.getString('project-label')||undefined};
      await publisher().upsert(item);
    } else if (sub==='remove') {
      if (!await publisher().remove(interaction.options.getString('id',true))) { await interaction.editReply('No matching roadmap item.'); return; }
    }
    const result=await refreshRoadmap(client);
    await interaction.editReply(`Roadmap ${result}.`);
  } catch (error) {
    // No interaction errors contain backend tokens or returned request bodies.
    console.warn('OmniBot roadmap command failed.');
    const sub=interaction.options.getSubcommand();
    await interaction.editReply(sub==='upsert'||sub==='remove'?'Roadmap update could not be confirmed. Check the saved JSON before retrying.':'Roadmap refresh failed. Check configuration, permissions, JSON, or saved message state.');
  }
}
