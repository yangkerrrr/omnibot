// Operator-only command. Preview is offline; publication needs explicit env enable + content/audience hash.
import 'dotenv/config';
import { REST } from 'discord.js';
import { CARD_KEYS } from '../dist/bot/community-cards.js';
import { previewCommunityCard, cardSettings } from '../dist/bot/community-cards-discord.js';
import { publishRestCard, restCardTransport } from '../dist/bot/community-cards-rest.js';
const [mode,key]=process.argv.slice(2);
if(!['preview','validate','create','publish'].includes(mode)||!CARD_KEYS.includes(key)){console.error('Usage: node scripts/community-card.mjs preview|validate|create|publish rules|verify|how-to-join|status|welcome');process.exitCode=2;}
else if(mode==='preview'){try{console.log(JSON.stringify(await previewCommunityCard(key),null,2));}catch{console.error('Card preview failed: check local manifest, assets and pinned configuration.');process.exitCode=1;}}
else{
 try{if(!process.env.DISCORD_TOKEN)throw Error('Bot not configured');const rest=new REST({version:'10'}).setToken(process.env.DISCORD_TOKEN);
  if(mode==='validate'){const s=cardSettings(),target=s.targets[key];if(!target)throw Error('Target missing');await restCardTransport(rest,target).validate();console.log('Pinned app, guild, channel, audience and bot permissions verified read-only.');}
  else console.log('Community card '+await publishRestCard(rest,key,{allowCreate:mode==='create',...(key==='status'?{statusSnapshot:{sourceVerified:false}}:{})}));
 }catch{console.error('Card operation could not be confirmed. Check saved intent and approved configuration before retrying.');process.exitCode=1;}
}
