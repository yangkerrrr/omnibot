import {test} from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import {buildWelcomeSvg,renderWelcomeEvent,WELCOME_TEMPLATE_VERSION} from '../src/bot/welcome-event-renderer.ts';
import {configuredWelcomeHook,welcomeRendererFingerprint} from '../src/bot/welcome-runtime.ts';
import {welcomeApproval,cleanWelcomeName} from '../src/bot/welcome-events.ts';
import {rasterWorkerEnv} from '../src/bot/status-card-renderer.ts';
const png=new PNG({width:40,height:40});png.data.fill(255);
const art=PNG.sync.write(png),assets={backgroundPng:art,wordmarkPng:art};
test('welcome SVG uses local approved assets only, safe same sanitized display name, no fake ordinal',()=>{
 const name='@everyone <@42> **Long Name '+ 'X'.repeat(60);
 const input={displayName:name,skinPng:art,memberCount:17};
 const built=buildWelcomeSvg(input,assets);
 assert.equal(built.displayName,cleanWelcomeName(name));assert.doesNotMatch(built.svg,/@everyone|<@42|Member #/);
 assert.match(built.svg,/Members: 17/);assert.match(built.alt,/Member count at welcome: 17/);
 assert.doesNotMatch(buildWelcomeSvg({displayName:'Yang',skinPng:art},assets).svg,/Members:/);
 assert.throws(()=>buildWelcomeSvg({...input,memberCount:-1},assets));
 assert.throws(()=>buildWelcomeSvg({...input,skinPng:Buffer.from('https://example.test/fake.png')},assets));
 assert.equal((built.svg.match(/href="data:image\/png;base64,/g)||[]).length,3);
});
test('shared child worker gets explicit minimal env, never inherited bot/OAuth credentials or injection',()=>{
 const source={SystemRoot:'C:\\Windows',WINDIR:'C:\\Windows',TEMP:'E:\\test',TMP:'E:\\test',PATH:'C:\\Windows',TMPDIR:'/tmp',DISCORD_TOKEN:'SENTINEL',DISCORD_OAUTH_CLIENT_SECRET:'SENTINEL',OPENAI_API_KEY:'SENTINEL',NODE_OPTIONS:'--require malicious.js'};
 for(const platform of ['win32','linux']){const e=rasterWorkerEnv(source,platform);assert.doesNotMatch(JSON.stringify(e),/SENTINEL|NODE_OPTIONS/);assert.equal(e.LANG,'C.UTF-8');}
 assert.equal(rasterWorkerEnv(source,'win32').SystemRoot,'C:\\Windows');assert.equal(rasterWorkerEnv(source,'linux').TMPDIR,'/tmp');
});
test('disabled and invalid config never builds REST client; fingerprinted valid startup returns internal callback',async()=>{
 let calls=0;const make=()=>{calls++;return{}};
 assert.equal(configuredWelcomeHook({},make),undefined);assert.equal(configuredWelcomeHook({COMMUNITY_WELCOME_ENABLED:'true'},make),undefined);
 const id=n=>'10000000000000000'+n,role=id(4),target={guildId:id(1),appId:id(2),channelId:id(3),type:0,aclHash:'a'.repeat(64)};
 const fingerprint=welcomeRendererFingerprint();assert.match(fingerprint,/^[a-f0-9]{64}$/);assert.equal(fingerprint,welcomeRendererFingerprint());
 const policy={target,roleId:role,templateVersion:WELCOME_TEMPLATE_VERSION,rendererSha256:fingerprint,communityName:'Synthetic SMP',background:{file:'bg.png',sha256:'a'.repeat(64)},wordmark:{file:'logo.png',sha256:'b'.repeat(64)},pool:[{file:'a.png',sha256:'c'.repeat(64),id:'one',pose:'wave'},{file:'b.png',sha256:'d'.repeat(64),id:'two',pose:'jump'}]};
 const env={COMMUNITY_WELCOME_ENABLED:'true',DISCORD_TOKEN:'synthetic-token',COMMUNITY_WELCOME_POLICY_JSON:JSON.stringify(policy),COMMUNITY_WELCOME_APPROVAL:welcomeApproval(policy),COMMUNITY_WELCOME_ASSETS_DIR:'mock-assets',COMMUNITY_WELCOME_STATE_DIR:'mock-state',DISCORD_GUILD_ID:target.guildId,JOIN_GATE_GUILD_ID:target.guildId,DISCORD_CLIENT_ID:target.appId,JOIN_GATE_APP_ID:target.appId,JOIN_GATE_MEMBER_ROLE_ID:role};
 assert.equal(configuredWelcomeHook({...env,COMMUNITY_WELCOME_APPROVAL:'invalid'},make),undefined);assert.equal(configuredWelcomeHook({...env,JOIN_GATE_MEMBER_ROLE_ID:id(8)},make),undefined);assert.equal(calls,0);
 const callback=configuredWelcomeHook(env,make);assert.equal(typeof callback,'function');assert.equal(calls,1);
 assert.equal(await callback({kind:'verified-member-grant',appId:id(9),guildId:target.guildId,roleId:role,memberId:id(5),confirmedAt:Date.now(),newGrant:true}),'ignored');
});
test('actual isolated worker renders the welcome SVG into bounded PNG',async()=>{
 const result=await renderWelcomeEvent({displayName:'Synthetic member',skinPng:art},assets);
 assert.equal(result.displayName,'Synthetic member');assert.equal(result.png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(result.png.readUInt32BE(16),1600);assert.equal(result.png.readUInt32BE(20),900);
});
