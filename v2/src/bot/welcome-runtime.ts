import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {REST} from 'discord.js';
import {verifiedWelcomeNotifier,validateWelcomePolicy,welcomeApproval,type VerifiedGrant} from './welcome-events.js';
import type {CardRest} from './community-cards-rest.js';
import {renderWelcomeEvent,WELCOME_TEMPLATE_VERSION} from './welcome-event-renderer.js';

/** Exact compiled sources of renderer, sanitizer, child launch and native worker. Preview must use deployed build, not TS source. */
export function welcomeRendererFingerprint(){
 const ext=import.meta.url.endsWith('.ts')?'.ts':'.js';
 const digest=createHash('sha256');
 for(const name of ['welcome-events','welcome-event-renderer','welcome-runtime','status-card-renderer','status-render-worker']){
  const bytes=readFileSync(new URL('./'+name+ext,import.meta.url));digest.update(name+'\0'+bytes.length+'\0');digest.update(bytes);
 }
 return digest.digest('hex');
}
/** No client or callback when disabled. Misconfigured optional welcome never blocks a healthy join gate. */
export function configuredWelcomeHook(env=process.env,makeRest:(token:string)=>CardRest=token=>new REST({version:'10'}).setToken(token)){
 if(env.COMMUNITY_WELCOME_ENABLED!=='true')return undefined;
 if(!env.DISCORD_TOKEN||!env.COMMUNITY_WELCOME_POLICY_JSON)return undefined;
 try{
  const policy=validateWelcomePolicy(JSON.parse(env.COMMUNITY_WELCOME_POLICY_JSON));
  const fingerprint=welcomeRendererFingerprint();
  if(policy.templateVersion!==WELCOME_TEMPLATE_VERSION||policy.rendererSha256!==fingerprint||env.COMMUNITY_WELCOME_APPROVAL!==welcomeApproval(policy)||!env.COMMUNITY_WELCOME_ASSETS_DIR||!env.COMMUNITY_WELCOME_STATE_DIR||policy.target.guildId!==env.DISCORD_GUILD_ID||policy.target.guildId!==env.JOIN_GATE_GUILD_ID||policy.target.appId!==env.DISCORD_CLIENT_ID||policy.target.appId!==env.JOIN_GATE_APP_ID||policy.roleId!==env.JOIN_GATE_MEMBER_ROLE_ID)return undefined;
  const notify=verifiedWelcomeNotifier(makeRest(env.DISCORD_TOKEN),renderWelcomeEvent,fingerprint,env);
  return (event:VerifiedGrant)=>notify(event);
 }catch{return undefined;}
}
