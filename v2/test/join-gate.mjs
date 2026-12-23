import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';
import { registerJoinGate } from '../src/web/join-gate.ts';

const origin='https://brass.example.test', user='100000000000000001', botRole='100000000000000002';
const JOIN_APP='100000000000000003', JOIN_GUILD='100000000000000004', JOIN_ROLE='100000000000000005';
const access='synthetic-access-token', refresh='synthetic-refresh-token';
const env={DISCORD_JOIN_ENABLED:'true',DISCORD_CLIENT_ID:JOIN_APP,DISCORD_GUILD_ID:JOIN_GUILD,JOIN_GATE_APP_ID:JOIN_APP,JOIN_GATE_GUILD_ID:JOIN_GUILD,JOIN_GATE_MEMBER_ROLE_ID:JOIN_ROLE,DISCORD_OAUTH_CLIENT_SECRET:'synthetic-secret',DISCORD_TOKEN:'synthetic-bot-token',DISCORD_JOIN_REDIRECT_URI:origin+'/join/callback'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
const empty=status=>new Response(null,{status});
async function fixture(t, changes={}, options={}){
 const calls=[],diagnostics=[];
 let member=changes.member===undefined?null:changes.member;
 const state={joined:0,grants:0,revoked:0,exchange:0,clock:Date.now()};
 const transport=async(url,init)=>{
  assert.equal(new URL(url).origin,'https://discord.com');
  assert.equal(init.redirect,'error');
  const path=new URL(url).pathname.replace('/api/v10',''), method=init.method;
  const auth=init.headers.Authorization;calls.push({path,method,body:init.body,auth});
  if(path==='/oauth2/token'){
   state.exchange++;
   if((options.env??env).DISCORD_OAUTH_CLIENT_SECRET){assert.match(auth,/^Basic /);assert.equal(init.body.has('client_id'),false);}
   else {assert.equal(auth,undefined);assert.equal(init.body.get('client_id'),JOIN_APP);}
   assert.equal(init.body.get('redirect_uri'),env.DISCORD_JOIN_REDIRECT_URI);
   assert.equal(init.body.get('grant_type'),'authorization_code');
   if(changes.exchangeThrows)throw Error('sensitive '+access+' '+env.DISCORD_TOKEN);
   if(changes.exchangeFailure)return json(changes.exchangeError??{},400);
   return json({access_token:changes.missingAccess?undefined:access,refresh_token:refresh,token_type:'Bearer',scope:changes.tokenScope===undefined?'identify guilds.join':changes.tokenScope});
  }
  if(path==='/oauth2/token/revoke'){state.revoked++;throw Error('shared OAuth authorization must never be revoked');}
  if(path==='/oauth2/@me'){
   assert.equal(auth,'Bearer '+access);
   return json({application:{id:changes.app??JOIN_APP},scopes:changes.grantScopes??['identify','guilds.join'],expires:new Date(Date.now()+60000).toISOString(),user:{id:changes.grantUser??user}});
  }
  if(path==='/users/@me')return json({id:user});
  assert.equal(auth,'Bot '+env.DISCORD_TOKEN);
  if(path==='/oauth2/applications/@me')return json({id:changes.botApp??JOIN_APP});
  if(path==='/guilds/'+JOIN_GUILD)return json({id:changes.guild??JOIN_GUILD});
  if(path==='/guilds/'+JOIN_GUILD+'/roles')return json([
   {id:JOIN_GUILD,name:'@everyone',managed:false,permissions:'0',position:0},
   {id:JOIN_ROLE,name:'Member',managed:changes.managed??false,permissions:changes.rolePermissions??'0',position:6},
   {id:botRole,name:'OmniBot',managed:true,permissions:'8',position:changes.botPosition??18}
  ]);
  if(path==='/guilds/'+JOIN_GUILD+'/members/'+JOIN_APP)return json({user:{id:JOIN_APP,bot:true},roles:[botRole]});
  if(path==='/guilds/'+JOIN_GUILD+'/bans/'+user)return changes.banned?json({user:{id:user}}):json({code:changes.banCode??10026},changes.banStatus??404);
  if(path==='/guilds/'+JOIN_GUILD+'/members/'+user){
   if(method==='PUT'){
    state.joined++;assert.deepEqual(JSON.parse(init.body),{access_token:access});assert.equal(state.revoked,0);
    if(changes.joinFailure)return json({},403);
    member={user:{id:user},roles:[],...(changes.pendingMissing?{}:{pending:changes.pending??false})};return json(member,201);
   }
   return member?json(member):json({code:10007},404);
  }
  if(path==='/guilds/'+JOIN_GUILD+'/members/'+user+'/roles/'+JOIN_ROLE){
   state.grants++;
   assert.equal(method,'PUT');assert.equal(init.body,undefined);assert.equal(state.revoked,0);
   assert.equal(member.pending,false);
   if(changes.roleFailure)return json({},403);
   if(!changes.roleNotReflected)member.roles.push(JOIN_ROLE);return empty(204);
  }
  throw Error('unexpected Discord endpoint '+path);
 };
 const app=express();app.use(express.json({limit:'1mb'}));registerJoinGate(app,{env:{...env,...options.env},fetch:transport,now:()=>state.clock,diagnostic:event=>diagnostics.push(event),...options});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const request=(path,init={})=>fetch(base+path,{redirect:'manual',...init});
 const cookie=res=>res.headers.get('set-cookie').split(';')[0];
 async function begin(){
  const first=await request('/join');assert.equal(first.status,200);
  assert.match(first.headers.get('set-cookie'),/HttpOnly/);assert.match(first.headers.get('set-cookie'),/Secure/);assert.match(first.headers.get('set-cookie'),/SameSite=Lax/);
  assert.equal(first.headers.get('cache-control'),'no-store');assert.equal(first.headers.get('referrer-policy'),'origin');
  const html=await first.text();assert.match(html,/this one server/);assert.match(html,/not keep your access or refresh token/);assert.match(html,/authorization remains in your Authorized Apps/);
  const csrf=html.match(/name="csrf" value="([^"]+)"/)[1];
  return {csrf,cookie:cookie(first)};
 }
 async function start(session, extra={}){
  const response=await request('/join/start',{method:'POST',headers:{cookie:session.cookie,origin,'content-type':'application/x-www-form-urlencoded',...extra.headers},body:extra.body??new URLSearchParams({csrf:session.csrf})});
  if(response.status!==303)return {response};
  const url=new URL(response.headers.get('location'));assert.equal(url.origin,'https://discord.com');assert.equal(url.searchParams.get('client_id'),JOIN_APP);assert.equal(url.searchParams.get('prompt'),'consent');assert.equal(url.searchParams.get('scope'),'identify guilds.join');assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  return {response,cookie:cookie(response),state:url.searchParams.get('state'),challenge:url.searchParams.get('code_challenge')};
 }
 async function callback(auth, extra={}){
  const params=new URLSearchParams({state:auth.state,code:'synthetic-code',iss:'https://discord.com',...extra.query});
  return request('/join/callback?'+params,{headers:{cookie:auth.cookie,...extra.headers},method:extra.method??'GET'});
 }
 async function flow(){
  const auth=await start(await begin());
  const response=await callback(auth);
  assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/join/result');
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  const result=await request('/join/result',{headers:{cookie:cookie(response)}});
  const html=await result.text();assert.equal(result.status,200);
  assert.equal(result.headers.get('referrer-policy'),'no-referrer');
  assert.ok(!html.includes(access)&&!html.includes(refresh));
  assert.ok(!response.headers.get('location').includes('synthetic-code'));
  return {auth,response,html};
 }
 return {calls,diagnostics,state,request,begin,start,callback,flow};
}

test('join page uses the same self-hosted Brass button sheet under its CSP',async t=>{
 const f=await fixture(t);
 const response=await f.request('/join');
 const html=await response.text();
 assert.equal(response.status,200);
 assert.match(response.headers.get('content-security-policy'),/style-src 'self' 'unsafe-inline'/);
 assert.match(html,/<link rel="stylesheet" href="\/brass-buttons\.css">/);
 assert.match(html,/<button class="brass-button brass-button--primary" type="submit">/);
});

test('explicit consent, S256 PKCE, fixed destination, verified success, no revocation or persistence',async t=>{
 const f=await fixture(t);
 const {auth,html}=await f.flow();
 assert.match(html,/You’re in/);
 assert.equal(f.state.joined,1);assert.equal(f.state.grants,1);assert.equal(f.state.revoked,0);
 const exchange=f.calls.find(c=>c.path==='/oauth2/token');
 assert.equal(createHash('sha256').update(exchange.body.get('code_verifier')).digest('base64url'),auth.challenge);
 assert.equal((await f.callback(auth)).status,403);
 assert.equal(f.state.exchange,1);
});
test('GET cannot start OAuth, cross-origin and mismatched CSRF cannot start, wrong state/session/issuer and HEAD cannot exchange',async t=>{
 const f=await fixture(t);
 const session=await f.begin();
 assert.equal((await f.request('/join/start')).status,404);
 assert.equal((await f.start(session,{headers:{origin:'https://evil.example'}})).response.status,403);
 assert.equal((await f.start(session,{headers:{origin:'null'}})).response.status,403);
 assert.equal((await f.start(session,{body:new URLSearchParams({csrf:'x'})})).response.status,403);
 assert.equal((await f.start(session,{body:new URLSearchParams({csrf:session.csrf,guild:'other'})})).response.status,403);
 const auth=await f.start(session);
 assert.equal((await f.callback(auth,{query:{state:'invalid'}})).status,403);
 assert.equal((await f.callback(auth,{query:{iss:'https://evil.example'}})).status,403);
 assert.equal((await f.callback(auth,{headers:{cookie:'none'}})).status,403);
 assert.equal((await f.callback(auth,{method:'HEAD'})).status,405);
 assert.equal(f.state.exchange,0);
});
test('native form entry preserves origin without leaking callback parameters',async t=>{
 const f=await fixture(t);
 const session=await f.begin();
 const rejected=await f.start(session,{headers:{origin:'null'}});
 assert.equal(rejected.response.status,403);
 assert.equal(rejected.response.headers.get('referrer-policy'),'no-referrer');
 const auth=await f.start(session);
 assert.equal(auth.response.status,303);
 assert.equal(auth.response.headers.get('referrer-policy'),'no-referrer');
 const invalid=await f.callback(auth,{query:{state:'invalid'}});
 assert.equal(invalid.status,403);
 assert.equal(invalid.headers.get('referrer-policy'),'no-referrer');
 assert.equal(f.state.exchange,0);
});
test('replay across fresh session and expiry are rejected',async t=>{
 const f=await fixture(t);
 await f.flow();
 const second=await f.start(await f.begin());
 const replay=await f.callback(second);
 assert.equal(replay.status,303);
 assert.equal(f.state.exchange,1);
 const third=await f.start(await f.begin());
 f.state.clock+=11*60_000;
 assert.equal((await f.callback(third)).status,403);
});
for(const [name,changes] of Object.entries({
 'missing access token but issued refresh token':{missingAccess:true},
  'wrong authorization application':{app:'100000000000000006'},
  'wrong bot application':{botApp:'100000000000000007'},
 'wrong grant scopes':{grantScopes:['identify']},
 'missing required token scope':{tokenScope:'identify'},
 'mismatched user':{grantUser:'100000000000000003'},
  'wrong guild':{guild:'100000000000000008'},
 'role elevated permissions':{rolePermissions:'8'},
 'managed role':{managed:true},
 'role hierarchy too high':{botPosition:6},
 'unknown ban response':{banCode:10004},
 'ban lookup forbidden':{banStatus:403},
 'banned user':{banned:true},
})){
 test(name+' fails without join/grant or revoking shared authorization',async t=>{
  const f=await fixture(t,changes);const {html}=await f.flow();
  assert.doesNotMatch(html,/You’re in/);assert.equal(f.state.joined,0);assert.equal(f.state.grants,0);assert.equal(f.state.revoked,0);
 });
}
for(const [name,changes] of Object.entries({'pending screening':{pending:true},'missing pending state':{pendingMissing:true}})){
 test(name+' never assigns role',async t=>{
  const f=await fixture(t,changes);const {html}=await f.flow();assert.match(html,/membership screening/);
  assert.equal(f.state.joined,1);assert.equal(f.state.grants,0);assert.equal(f.state.revoked,0);
 });
}
test('existing member with role is idempotent; no rejoin or role mutation',async t=>{
 const f=await fixture(t,{member:{user:{id:user},roles:[JOIN_ROLE],pending:false}});assert.match((await f.flow()).html,/You’re in/);
 assert.equal(f.state.joined,0);assert.equal(f.state.grants,0);assert.equal(f.state.revoked,0);
});
for(const [name,changes] of Object.entries({'join forbidden':{joinFailure:true},'role forbidden':{roleFailure:true},'role not reflected':{roleNotReflected:true}})){
 test(name+' cannot claim completion',async t=>{
  const f=await fixture(t,changes);const {html}=await f.flow();assert.doesNotMatch(html,/You’re in/);assert.equal(f.state.revoked,0);
 });
}
test('rate limit independently of spoofed forwarding headers and bounded session capacity',async t=>{
 const f=await fixture(t,{}, {ratePerMinute:2,maxSessions:10});
 await f.begin();await f.begin();
 const limited=await f.request('/join',{headers:{'X-Forwarded-For':'8.8.8.8'}});
 assert.equal(limited.status,429);assert.equal(f.state.exchange,0);
 f.state.clock+=61_000;assert.equal((await f.request('/join')).status,200);
});
for(const [name,invalid] of Object.entries({
 'mismatched guild':{DISCORD_GUILD_ID:'100000000000000006'},
 'missing guild pin':{JOIN_GATE_GUILD_ID:''},
 'missing app pin':{JOIN_GATE_APP_ID:''},
 'missing role pin':{JOIN_GATE_MEMBER_ROLE_ID:''},
 'mismatched app':{DISCORD_CLIENT_ID:'100000000000000006'},
 'invalid role pin':{JOIN_GATE_MEMBER_ROLE_ID:'not-a-snowflake'},
 'same guild and role':{JOIN_GATE_MEMBER_ROLE_ID:JOIN_GUILD},
 'disabled without pins':{DISCORD_JOIN_ENABLED:'false',JOIN_GATE_APP_ID:'',JOIN_GATE_GUILD_ID:'',JOIN_GATE_MEMBER_ROLE_ID:''}
})){
 test(name+' disables gate with no Discord requests',async t=>{
  const f=await fixture(t,{}, {env:{...env,...invalid}});
  assert.equal((await f.request('/join')).status,503);assert.equal(f.calls.length,0);
 });
}

test('community autoroles cannot bypass enabled OAuth gate or pending screening',async()=>{
 process.env.DATABASE_PATH=':memory:';
 process.env.DISCORD_GUILD_ID=JOIN_GUILD;
 const {setupCommunityHandlers}=await import('../src/bot/community.ts');
 const {setSetting}=await import('../src/bot/db.ts');
 const {Events}=await import('discord.js');
 let onMember,assigned=0;
 setupCommunityHandlers({on:(event,handler)=>{if(event===Events.GuildMemberAdd)onMember=handler;},channels:{fetch:async()=>null}});
 setSetting('autorole_ids',JSON.stringify([JOIN_ROLE]));
 const member={guild:{id:JOIN_GUILD},pending:false,roles:{add:async()=>{assigned++;}}};
 process.env.DISCORD_JOIN_ENABLED='true';
 await onMember(member);assert.equal(assigned,0);
 process.env.DISCORD_JOIN_ENABLED='false';
 await onMember({...member,pending:true});assert.equal(assigned,0);
 await onMember(member);assert.equal(assigned,1);
});

test('callback cancellation consumes state without exchanging or joining',async t=>{
 const f=await fixture(t);const auth=await f.start(await f.begin());
 const denied=await f.callback(auth,{query:{error:'access_denied'}});
 assert.equal(denied.status,303);assert.equal(f.state.exchange,0);
 assert.equal((await f.callback(auth)).status,403);
});

test('bounded session pool and callback rate limit',async t=>{
 const f=await fixture(t,{}, {maxSessions:1,ratePerMinute:2});
 const first=await f.begin();
 const auth=await f.start(first);
 assert.equal((await f.callback(auth)).status,429);
 assert.equal(f.state.exchange,0);
 f.state.clock+=61_000;
 assert.equal((await f.request('/join')).status,503);
 assert.equal((await f.callback(auth)).status,303);
});

test('S256 code exchange works without a client secret; no revocation or token reuse',async t=>{
 const f=await fixture(t,{}, {env:{...env,DISCORD_OAUTH_CLIENT_SECRET:''}});
 const {auth,html}=await f.flow();
 assert.match(html,/You’re in/);
 assert.equal(f.state.joined,1);assert.equal(f.state.grants,1);assert.equal(f.state.revoked,0);
 const exchange=f.calls.find(c=>c.path==='/oauth2/token');
 assert.equal(createHash('sha256').update(exchange.body.get('code_verifier')).digest('base64url'),auth.challenge);
 assert.equal(f.calls.filter(c=>c.path.startsWith('/oauth2/token')).length,1);
});

for(const [label,changes,stage,code] of [
 ['HTTP exchange failure',{exchangeFailure:true,exchangeError:{error:'invalid_client',error_description:access,access_token:access}},'exchange','invalid_client'],
 ['unrecognized error payload',{exchangeFailure:true,exchangeError:{error:access,message:refresh}},'exchange',undefined],
 ['transport exception',{exchangeThrows:true},'exchange',undefined],
 ['scope mismatch',{tokenScope:'identify'},'token_scopes_missing',undefined],
 ['grant scope mismatch',{grantScopes:['identify']},'authorization_scopes_missing',undefined],
 ['role validation',{rolePermissions:'8'},'role_target',undefined],
 ['role write failure',{roleFailure:true},'role_grant',undefined]
])test('privacy-safe diagnostic: '+label,async t=>{
 const f=await fixture(t,changes);const {html}=await f.flow();
 assert.equal(f.diagnostics.length,1);
 const d=f.diagnostics[0];assert.equal(d.event,'join_gate_failed');assert.equal(d.stage,stage);assert.equal(d.code,code);
 assert.match(d.incident,/^[a-f0-9]{12}$/);assert.ok(html.includes(d.incident));
 assert.deepEqual(Object.keys(d).filter(k=>!['event','incident','stage','status','code'].includes(k)),[]);
 const serialized=JSON.stringify(d)+html;
 for(const secret of [access,refresh,env.DISCORD_TOKEN,env.DISCORD_OAUTH_CLIENT_SECRET,'synthetic-code',user])assert.ok(!serialized.includes(secret));
});

test('shared application scope superset is accepted but never requested or used',async t=>{
 const f=await fixture(t,{tokenScope:'email guilds.join identify openid',grantScopes:['identify','email','openid','guilds.join']});
 const {html}=await f.flow();assert.match(html,/You.re in/);assert.equal(f.diagnostics.length,0);
 assert.equal(f.state.joined,1);assert.equal(f.state.grants,1);assert.equal(f.state.revoked,0);
 assert.ok(f.calls.every(call=>!call.path.includes('/connections')&&!call.path.includes('/users/@me/guilds')));
});
for(const scope of [null,[],{},['identify','guilds.join',null],'identify,guilds.join','identify guilds.join identify','identify  guilds.join','identify guilds.join\nemail'])test('malformed token scopes remain denied: '+JSON.stringify(scope),async t=>{
 const f=await fixture(t,{tokenScope:scope});const {html}=await f.flow();
 assert.doesNotMatch(html,/You.re in/);assert.equal(f.state.joined,0);assert.equal(f.state.grants,0);assert.equal(f.diagnostics[0].stage,'token_scopes_invalid');
});
test('extra scopes cannot compensate for missing required canonical grant',async t=>{
 const f=await fixture(t,{tokenScope:'identify guilds.join email',grantScopes:['identify','email']});
 assert.doesNotMatch((await f.flow()).html,/You.re in/);assert.equal(f.state.grants,0);assert.equal(f.diagnostics[0].stage,'authorization_scopes_missing');
});

test('new confirmed Member grant dispatches exactly one minimal internal welcome notification',async t=>{
 const events=[];
 const f=await fixture(t,{}, {onVerifiedMemberGrant:event=>{events.push(event)}});
 const result=await f.flow();
 assert.match(result.html,/You['’]re in/);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(events,[{kind:'verified-member-grant',appId:JOIN_APP,guildId:JOIN_GUILD,roleId:JOIN_ROLE,memberId:user,confirmedAt:f.state.clock,newGrant:true}]);
 const serialized=JSON.stringify(events);
 for(const secret of [access,refresh,env.DISCORD_TOKEN,env.DISCORD_OAUTH_CLIENT_SECRET,'synthetic-code'])assert.ok(!serialized.includes(secret));
 assert.equal((await f.callback(result.auth)).status,403);await new Promise(resolve=>setImmediate(resolve));assert.equal(events.length,1);
});
for(const [name,changes] of Object.entries({
 'already Member':{member:{user:{id:user},roles:[JOIN_ROLE],pending:false}},
 'screening pending':{pending:true},
 'screening unknown':{pendingMissing:true},
 'ban':{banned:true},
 'role grant failed':{roleFailure:true},
 'role not confirmed':{roleNotReflected:true},
 'join failed':{joinFailure:true},
 'wrong scope':{grantScopes:['identify']}
})){
 test(name+' emits no verified welcome callback',async t=>{
  const events=[],f=await fixture(t,changes,{onVerifiedMemberGrant:event=>{events.push(event)}});
  await f.flow();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(events,[]);
 });
}
test('throwing or rejecting welcome callback does not change completed OAuth access',async t=>{
 for(const callback of [()=>{throw Error('not exposed');},async()=>{throw Error('not exposed');}]){
  const f=await fixture(t,{}, {onVerifiedMemberGrant:callback});
  assert.match((await f.flow()).html,/You['’]re in/);assert.equal(f.state.grants,1);assert.equal(f.diagnostics.length,0);
  await new Promise(resolve=>setImmediate(resolve));
 }
});
