import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import type { VerifiedGrant } from '../bot/welcome-events.js';

// This gate is intentionally single-purpose. No request can supply a guild,
// application, role, callback URL, username, or token. The host must pin them.
const DISCORD = 'https://discord.com';
const API = DISCORD + '/api/v10';
const SCOPE = ['identify', 'guilds.join'];
const COOKIE = '__Host-brass_join';
const TTL = 10 * 60_000;
const nonce = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const isNonce = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const snowflake = (value: unknown): value is string => typeof value === 'string' && /^\d{17,20}$/.test(value);
const same = (a: unknown, b: string) => isNonce(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function requiredScopes(value: unknown): 'valid'|'invalid'|'missing' {
  // OAuth scopes are a set. Shared application grants may include extra scopes;
  // never use those extras, but independently require both needed permissions.
  const scopes=typeof value==='string'&&value.length<=4096?value.trim().split(' '):value;
  if(!Array.isArray(scopes)||scopes.length===0||scopes.length>64||scopes.some(scope=>typeof scope!=='string'||scope.length>128||!/^[-.a-zA-Z0-9_:]+$/.test(scope))||new Set(scopes).size!==scopes.length)return 'invalid';
  return SCOPE.every(scope=>scopes.includes(scope))?'valid':'missing';
}

type Config = { app: string; guild: string; role: string; secret?: string; bot: string; redirect: URL };
function loadConfig(env: NodeJS.ProcessEnv): Config | null {
  if (env.DISCORD_JOIN_ENABLED !== 'true') return null;
  const app=env.JOIN_GATE_APP_ID,guild=env.JOIN_GATE_GUILD_ID,role=env.JOIN_GATE_MEMBER_ROLE_ID;
  if (!snowflake(app)||!snowflake(guild)||!snowflake(role)||app===guild||app===role||guild===role||env.DISCORD_CLIENT_ID!==app||env.DISCORD_GUILD_ID!==guild||!env.DISCORD_TOKEN) return null;
  try {
    const redirect = new URL(env.DISCORD_JOIN_REDIRECT_URI || '');
    if (redirect.protocol !== 'https:' || redirect.pathname !== '/join/callback' || redirect.search || redirect.hash || redirect.username || redirect.password) return null;
    return { app, guild, role, secret: env.DISCORD_OAUTH_CLIENT_SECRET, bot: env.DISCORD_TOKEN, redirect };
  } catch { return null; }
}
type Result = 'success' | 'pending' | 'denied' | 'failed';
type Session = { expires: number; csrf: string; state?: string; verifier?: string; result?: Result; incident?: string };
type Role = { id: string; name: string; managed: boolean; position: number; permissions: string };
type Member = { user: { id: string; bot?: boolean }; roles: string[]; pending?: boolean };
type Transport = typeof fetch;
type Diagnostic = { event:'join_gate_failed'; incident:string; stage:string; status?:number; code?:string|number };
type GrantHook = (event:VerifiedGrant)=>unknown;
type Options = { onVerifiedMemberGrant?:GrantHook; diagnostic?: (event:Diagnostic)=>void; env?: NodeJS.ProcessEnv; fetch?: Transport; now?: () => number; maxSessions?: number; ratePerMinute?: number };
class GateFailure extends Error {
  constructor(readonly status?:number, readonly code?:string|number) { super('Join gate verification failed'); }
}
function fail(): never { throw new GateFailure(); }
async function httpFailure(response: Awaited<ReturnType<Transport>>): Promise<never> {
  let code:string|number|undefined;
  try {
    const body=await response.json();
    if(Number.isSafeInteger(body?.code)&&body.code>=0&&body.code<=1_000_000_000)code=body.code;
    else if(['invalid_client','invalid_grant','invalid_request','invalid_scope','unauthorized_client','unsupported_grant_type','access_denied','server_error','temporarily_unavailable'].includes(body?.error))code=body.error;
  } catch { /* Never include raw response, exception message, URL or token. */ }
  throw new GateFailure(response.status,code);
}

class DiscordJoin {
  stage='exchange';
  constructor(private readonly config: Config, private readonly request: Transport, private readonly signal: AbortSignal) {}
  private auth(kind: 'bot' | 'bearer', access = '') {
    return { Authorization: kind === 'bot' ? 'Bot ' + this.config.bot : 'Bearer ' + access, 'User-Agent': 'DiscordBot ('+this.config.redirect.origin+', 0.1.0)' };
  }
  private oauthAuth() {
    return { ...(this.config.secret ? {Authorization:'Basic '+Buffer.from(this.config.app+':'+this.config.secret).toString('base64')} : {}), 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'DiscordBot ('+this.config.redirect.origin+', 0.1.0)' };
  }
  async exchange(code: string, verifier: string) {
    const response = await this.request(API+'/oauth2/token', { method:'POST', headers:this.oauthAuth(), body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:this.config.redirect.href,code_verifier:verifier,...(!this.config.secret?{client_id:this.config.app}:{})}), redirect:'error',signal:AbortSignal.any([this.signal,AbortSignal.timeout(6000)]) });
    if (response.status !== 200) return httpFailure(response);
    return await response.json();
  }
  private async call(path: string, method = 'GET', body?: object, access?: string) {
    return await this.request(API+path, { method, headers:{...this.auth(access === undefined ? 'bot' : 'bearer',access),...(body ? {'Content-Type':'application/json'} : {})},body:body ? JSON.stringify(body) : undefined,redirect:'error',signal:AbortSignal.any([this.signal,AbortSignal.timeout(6000)]) });
  }
  private async json(path: string, access?: string) {
    const response = await this.call(path,'GET',undefined,access);
    if (response.status !== 200) return httpFailure(response);
    return await response.json();
  }
  async user(access: string) {
    this.stage='authorization_info';
    const grant = await this.json('/oauth2/@me',access);
    this.stage='identity_info';
    const user = await this.json('/users/@me',access);
    this.stage='authorization_app';if(grant?.application?.id!==this.config.app)fail();
    const grantScopes=requiredScopes(grant.scopes);
    this.stage='authorization_scopes_'+grantScopes;if(grantScopes!=='valid')fail();
    this.stage='authorization_expiry';if(!Number.isFinite(Date.parse(grant.expires))||Date.parse(grant.expires)<=Date.now())fail();
    this.stage='identity_match';if(!snowflake(user?.id)||user.id!==grant.user?.id||user.bot===true||grant.user?.bot===true)fail();
    return user.id as string;
  }
  async roleCheck() {
    this.stage='bot_application';
    const app = await this.json('/oauth2/applications/@me');
    if (app?.id !== this.config.app) fail();
    this.stage='guild_identity';
    const guild = await this.json('/guilds/'+this.config.guild);
    if (guild?.id !== this.config.guild || guild.unavailable === true) fail();
    this.stage='role_inventory';
    const roles: Role[] = await this.json('/guilds/'+this.config.guild+'/roles');
    if (!Array.isArray(roles) || roles.some(r=>!snowflake(r?.id)||!Number.isInteger(r.position)||typeof r.permissions!=='string'||!/^\d+$/.test(r.permissions))) fail();
    this.stage='role_target';
    const target = roles.find(r=>r.id===this.config.role);
    if (target?.name !== 'Member' || target.managed !== false || target.permissions !== '0' || target.position <= 0) fail();
    const bot = await this.member(this.config.app);
    this.stage='bot_membership';
    if (!bot || bot.user.bot !== true) fail();
    this.stage='role_hierarchy';
    const botRoles = roles.filter(r=>r.id===this.config.guild || bot.roles.includes(r.id));
    if (!botRoles.some(r=>r.id===this.config.guild) || !bot.roles.every(id=>botRoles.some(r=>r.id===id)) || !botRoles.some(r=>r.position>target.position)) fail();
    this.stage='bot_permissions';
    const permissions = botRoles.reduce((bits,r)=>bits|BigInt(r.permissions),0n);
    const admin = (permissions&8n)!==0n;
    if (!admin && (!(permissions&1n) || !(permissions&(1n<<28n)) || !(permissions&(4n|(1n<<7n))))) fail();
  }
  async notBanned(user: string) {
    this.stage='ban_lookup';
    const response = await this.call('/guilds/'+this.config.guild+'/bans/'+user);
    if (response.status === 200) return false;
    // Exact Unknown Ban (10026) only; permission/missing guild/rate failures are not clearance.
    if(response.status!==404)return httpFailure(response);
    if((await response.json())?.code!==10026)fail();
    return true;
  }
  async member(user: string): Promise<Member|null> {
    this.stage='membership_lookup';
    const response = await this.call('/guilds/'+this.config.guild+'/members/'+user);
    if (response.status === 404 && (await response.json())?.code===10007) return null;
    if (response.status !== 200) return httpFailure(response);
    const member = await response.json();
    if (member?.user?.id !== user || !Array.isArray(member.roles) || !member.roles.every(snowflake)) fail();
    return member;
  }
  async join(user: string, access: string) {
    this.stage='guild_join';
    const response = await this.call('/guilds/'+this.config.guild+'/members/'+user,'PUT',{ access_token:access });
    if (response.status !== 201 && response.status !== 204) return httpFailure(response);
    // Never send role, mute, nick, or screening overrides in the join request.
  }
  async grant(user: string,onVerifiedMemberGrant?:GrantHook,now=Date.now) {
    // Fresh role & ban checks followed by a fresh membership screening check.
    await this.roleCheck();
    if (!await this.notBanned(user)) return 'denied';
    const member = await this.member(user);
    if (!member || member.user.bot === true) fail();
    if (member.pending !== false) return 'pending';
    if (!member.roles.includes(this.config.role)) {
      this.stage='role_grant';
      const response = await this.call('/guilds/'+this.config.guild+'/members/'+user+'/roles/'+this.config.role,'PUT');
      if (response.status!==204) return httpFailure(response);
      const verified = await this.member(user);
      this.stage='role_confirmation';
      if (!verified || verified.user.bot===true || verified.pending!==false || !verified.roles.includes(this.config.role)) fail();
      // Only a newly applied, confirmed role grant may produce a welcome event.
      // No OAuth tokens, request context, or historical member data are passed.
      if(onVerifiedMemberGrant){
        const event:VerifiedGrant={kind:'verified-member-grant',appId:this.config.app,guildId:this.config.guild,roleId:this.config.role,memberId:user,confirmedAt:now(),newGrant:true};
        setImmediate(()=>{void Promise.resolve().then(()=>onVerifiedMemberGrant(event)).catch(()=>{console.warn('Verified member welcome notification failed.');});});
      }
    }
    return 'success';
  }
}

const messages: Record<Result,{title:string;description:string}> = {
  success:{title:'You’re in.',description:'Your Member access is ready. Open Discord to continue into the community.'},
  pending:{title:'One more step in Discord.',description:'Finish the server’s membership screening in Discord, then return here and authorize again. No Member role has been granted by this attempt.'},
  denied:{title:'Access unavailable.',description:'We could not approve access for this account. Contact server staff if you think this is a mistake.'},
  failed:{title:'Could not finish verification.',description:'No further action will be retried automatically. You may have joined the server without access. Return here to start a fresh verification.'},
};
const style = `*{box-sizing:border-box}body{margin:0;background:#0d0d0d;color:#ededed;font:16px/1.6 system-ui,sans-serif;min-height:100vh;display:grid;place-items:center;padding:20px}main{width:min(100%,580px);padding:clamp(22px,5vw,44px);border:2px solid #262626;border-bottom-color:#050505;border-right-color:#050505;border-left:4px solid #de843e;background:#141414;box-shadow:inset 0 1px #323232}small{color:#de843e;letter-spacing:.12em;font:700 13px ui-monospace,monospace}h1{font-size:clamp(30px,7vw,46px);line-height:1.05;letter-spacing:-.035em;margin:22px 0 18px}p{color:#d1d1d1}ul{padding:16px 20px 16px 38px;background:#0d0d0d;border:2px solid #050505;border-bottom-color:#262626;border-right-color:#262626}li+li{margin-top:10px}li::marker{color:#34e0b4}main .brass-button{min-height:48px;padding:12px 18px;font-size:14px;margin:12px 0}a:focus-visible{outline:2px solid #f6a657;outline-offset:3px}a{color:#de843e}footer{margin-top:22px;border-top:2px solid #262626;padding-top:16px;color:#aaa;font:13px ui-monospace,monospace}`;
function page(res: Response, title: string, body: string, status=200) {
  res.status(status).type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Brass</title><style>${style}</style><link rel="stylesheet" href="/brass-buttons.css"><main><small>BRASS / WE CREATE SMP</small><h1>${title}</h1>${body}<footer>OmniBot · Community access</footer></main></html>`);
}
function cookie(req: Request) {
  const matches = (req.headers.cookie||'').split(';').map(part=>part.trim()).filter(part=>part.startsWith(COOKIE+'='));
  if (matches.length!==1) return '';
  const value=matches[0].slice(COOKIE.length+1);
  return isNonce(value)?value:'';
}
function setCookie(res: Response,id: string) {
  res.cookie(COOKIE,id,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:TTL});
}
function clearCookie(res: Response) {
  res.clearCookie(COOKIE,{httpOnly:true,secure:true,sameSite:'lax',path:'/'});
}

export function registerJoinGate(app: Express, options: Options = {}) {
  const config=loadConfig(options.env??process.env);
  const transport=options.fetch??fetch, now=options.now??Date.now;
  const max=options.maxSessions??500, rate=options.ratePerMinute??20;
  const sessions=new Map<string,Session>(), codes=new Map<string,number>(), rates=new Map<string,{expires:number;count:number}>();
  const usersInFlight=new Set<string>();
  let active=0;
  const prune=()=>{
    for(const [key,value] of sessions)if(value.expires<=now())sessions.delete(key);
    for(const [key,value] of codes)if(value<=now())codes.delete(key);
    for(const [key,value] of rates)if(value.expires<=now())rates.delete(key);
  };
  const router=express.Router();
  app.use('/join',router);
  router.use((req,res,next)=>{
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'self' 'unsafe-inline'; form-action 'self' https://discord.com; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','X-Robots-Tag':'noindex, nofollow'});
    if(!config)return page(res,'Access setup in progress.','<p>The join gate is not configured yet.</p>',503);
    prune();
    // Never trust arbitrary X-Forwarded-For: without a trusted reverse proxy
    // all traffic shares that proxy IP and the limiter errs conservatively.
    const ip=req.socket.remoteAddress||'unknown', window=rates.get(ip);
    if((window&&window.count>=rate)||(!window&&rates.size>=max)) {res.set('Retry-After','60');return page(res,'Slow down.','<p>Please try again in a minute.</p>',429);}
    if(window)window.count++;else rates.set(ip,{expires:now()+60_000,count:1});
    next();
  });
  router.get('/',(req,res)=>{
    // Native form navigation must retain its same-origin Origin header.
    // no-referrer can serialize it to null in Firefox; keep that stricter
    // policy on callbacks/results, which may contain OAuth parameters.
    res.set('Referrer-Policy','origin');
    const previous=cookie(req);if(previous)sessions.delete(previous);
    if(sessions.size>=max)return page(res,'Try again soon.','<p>Verification is busy. Please retry in a few minutes.</p>',503);
    const id=nonce(),csrf=nonce();
    sessions.set(id,{csrf,expires:now()+TTL});setCookie(res,id);
    return page(res,'Enter the server.',`<p>Connect your Discord account to access the We Create SMP community.</p><ul><li>OmniBot requests your Discord identity and permission to join <strong>this one server</strong>.</li><li>It may assign the Member role only after Discord screening is complete.</li><li>We do not keep your access or refresh token or rejoin you automatically later. Discord authorization remains in your Authorized Apps until you revoke it yourself. OmniBot does not use it again. Removing this shared authorization may also affect YingID sign-in.</li></ul><p>Continuing sends you to Discord’s consent screen. You can decline there.</p><form method="post" action="/join/start"><input type="hidden" name="csrf" value="${csrf}"><button class="brass-button brass-button--primary" type="submit">Authorize OmniBot &amp; join</button></form>`);
  });
  router.post('/start',express.urlencoded({extended:false,limit:'1kb',parameterLimit:2}),(req,res)=>{
    const id=cookie(req),session=sessions.get(id);
    if(!config||req.headers.origin!==config.redirect.origin||!req.is('application/x-www-form-urlencoded')||!session||session.state||session.result||Object.keys(req.body||{}).length!==1||!same(req.body?.csrf,session.csrf))return page(res,'Verification expired.','<p>Open the join page and try again.</p><a href="/join">Return to join</a>',403);
    // Rotate the session identifier at initiation, then single-use state + PKCE.
    sessions.delete(id);
    const next=nonce(),state=nonce(),verifier=nonce();
    sessions.set(next,{csrf:'',state,verifier,expires:now()+TTL});setCookie(res,next);
    const url=new URL(DISCORD+'/oauth2/authorize');
    url.search=new URLSearchParams({response_type:'code',client_id:config.app,scope:SCOPE.join(' '),state,redirect_uri:config.redirect.href,prompt:'consent',code_challenge_method:'S256',code_challenge:digest(verifier)}).toString();
    res.redirect(303,url.href);
  });
  router.get('/callback',async(req,res)=>{
    if(req.method!=='GET')return res.sendStatus(405);
    const id=cookie(req),session=sessions.get(id);
    if(!config||!session?.state||!session.verifier||!same(req.query.state,session.state)||req.query.iss!==DISCORD)return page(res,'Verification expired.','<p>Open the join page and start again.</p><a href="/join">Return to join</a>',403);
    sessions.delete(id); // consume before the first await
    let incident:string|undefined;
    const finish=(result: Result)=>{
      if(sessions.size>=max){clearCookie(res);return page(res,messages[result].title,`<p>${messages[result].description}</p><a href="/join">Return to join</a>`);}
      const resultId=nonce();sessions.set(resultId,{expires:now()+TTL,csrf:'',result,incident});setCookie(res,resultId);
      return res.redirect(303,'/join/result'); // clean code/state from the URL
    };
    if(req.query.error==='access_denied')return finish('denied');
    if(req.query.error||typeof req.query.code!=='string'||!req.query.code||req.query.code.length>512)return finish('failed');
    const hashed=digest(req.query.code);
    if(codes.has(hashed)||codes.size>=max||active>=8)return finish('failed');
    codes.set(hashed,now()+TTL);active++;
    let access='',user='',locked=false,result:Result='failed',ready=false;
    const discord=new DiscordJoin(config,transport,AbortSignal.timeout(45_000));
    const reportFailure=(error:unknown)=>{
      incident=randomBytes(6).toString('hex');
      const event:Diagnostic={event:'join_gate_failed',incident,stage:discord.stage,...(error instanceof GateFailure&&error.status!==undefined?{status:error.status}:{}),...(error instanceof GateFailure&&error.code!==undefined?{code:error.code}:{})};
      try { if(options.diagnostic)options.diagnostic(event);else console.warn(JSON.stringify(event)); } catch { /* Diagnostics must not change access decisions. */ }
    };
    try {
      const token=await discord.exchange(req.query.code,session.verifier);
      if(typeof token?.access_token==='string'&&token.access_token.length>0)access=token.access_token;
      discord.stage='token_shape';
      if(!access||token.token_type?.toLowerCase()!=='bearer')fail();
      const tokenScopes=requiredScopes(token.scope);
      discord.stage='token_scopes_'+tokenScopes;if(tokenScopes!=='valid')fail();
      user=await discord.user(access);
      if(usersInFlight.has(user))fail();
      usersInFlight.add(user);locked=true;
      await discord.roleCheck();
      if(!await discord.notBanned(user))result='denied';
      else {
        const member=await discord.member(user);
        if(!member)await discord.join(user,access);
        const verified=await discord.member(user);
        if(!verified||verified.user.bot===true)fail();
        if(verified.pending!==false)result='pending';
        else ready=true;
      }
    } catch(error) { reportFailure(error);result='failed';ready=false; }
    // The same OAuth application is used by YingID/Keycloak. Revocation
    // could invalidate that separate sign-in. Discard the short-lived in-memory
    // access token here; never revoke, refresh, persist or reuse either token.
    access='';
    try { if(ready)result=await discord.grant(user,options.onVerifiedMemberGrant,now); }
    catch(error) { reportFailure(error);result='failed'; }
    finally { if(locked)usersInFlight.delete(user);active--; }
    return finish(result);
  });
  router.get('/result',(req,res)=>{
    const id=cookie(req),session=sessions.get(id);
    if(!session?.result)return res.redirect(303,'/join');
    sessions.delete(id);clearCookie(res);
    const message=messages[session.result];
    const link=session.result==='success'&&config?'<a class="action brass-button brass-button--secondary" href="https://discord.com/channels/'+config.guild+'">Open Discord</a>':'<a class="action brass-button brass-button--secondary" href="/join">Return to join</a>';
    const reference=session.incident?`<p>Support reference: <code>${session.incident}</code></p>`:'';
    return page(res,message.title,`<p>${message.description}</p>${reference}${link}`);
  });
  router.use((_req,res)=>page(res,'Not found.','<a href="/join">Return to join</a>',404));
}
