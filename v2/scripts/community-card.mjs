// Operator-only command. Preview is offline; publication needs explicit env enable + content/audience hash.
import 'dotenv/config';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { CARD_KEYS, statusCopy } from '../dist/bot/community-cards.js';
import { previewCommunityCard, publishCommunityCard } from '../dist/bot/community-cards-discord.js';
const [mode,key]=process.argv.slice(2);
if(!['preview','create','publish'].includes(mode)||!CARD_KEYS.includes(key)){console.error('Usage: node scripts/community-card.mjs preview|create|publish rules|verify|how-to-join|status|welcome');process.exitCode=2;}
else if(mode==='preview'){try{console.log(JSON.stringify(await previewCommunityCard(key),null,2));}catch{console.error('Card preview failed: check local manifest, assets and pinned configuration.');process.exitCode=1;}}
else{
 const client=new Client({intents:[GatewayIntentBits.Guilds]});
 try{if(!process.env.DISCORD_TOKEN)throw Error('Bot not configured');await client.login(process.env.DISCORD_TOKEN);if(!client.isReady())await new Promise(resolve=>client.once(Events.ClientReady,resolve));console.log('Community card '+await publishCommunityCard(client,key,{allowCreate:mode==='create',...(key==='status'?{status:statusCopy({botReady:client.isReady()})}:{})}));}
 catch{console.error('Card publication could not be confirmed. Check saved intent and approved configuration before retrying.');process.exitCode=1;}finally{client.destroy();}
}
