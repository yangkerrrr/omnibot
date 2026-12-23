import { createConnection, isIP } from 'node:net';

const MAX_PACKET=64*1024,MIN_INTERVAL=60_000,TIMEOUT=3000;
type Target={host:string;port:number};
type Values={online:number;max:number;version:string};
export type GameStatus={responded:true;checkedAt:number;online:number;max:number;version:string}|{responded:false;checkedAt?:number};
const UNKNOWN:GameStatus=Object.freeze({responded:false});

function configuredTarget(env:NodeJS.ProcessEnv):Target|null{
 if(env.COMMUNITY_CARDS_GAME_STATUS_ENABLED!=='true')return null;
 const host=env.COMMUNITY_CARDS_GAME_STATUS_HOST??'',portRaw=env.COMMUNITY_CARDS_GAME_STATUS_PORT??'';
 // Only an operator-pinned literal IP or ordinary DNS name; no URL, SRV,
 // arbitrary request parameters, credentials, whitespace or embedded port.
 const dns=host.length<=253&&host.split('.').every(label=>/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
 if(!host||(!isIP(host)&&!dns)||!/^\d{1,5}$/.test(portRaw))return null;
 const port=Number(portRaw);if(!Number.isInteger(port)||port<1||port>65535)return null;
 return {host,port};
}
function varInt(input:number):Buffer{
 let v=input>>>0;const bytes:number[]=[];
 do{let b=v&0x7f;v>>>=7;if(v)b|=0x80;bytes.push(b);}while(v);
 return Buffer.from(bytes);
}
function readVarInt(buffer:Buffer,offset:number):{value:number;end:number}|null{
 let value=0;
 for(let i=0;i<5;i++){
  const pos=offset+i;if(pos>=buffer.length)return null;
  const byte=buffer[pos];if(i===4&&(byte&0xf0))throw Error('Invalid VarInt');
  value+=(byte&0x7f)*2**(7*i);
  if(!(byte&0x80))return {value,end:pos+1};
 }
 throw Error('Invalid VarInt');
}
const frame=(payload:Buffer)=>Buffer.concat([varInt(payload.length),payload]);
function requestBytes(target:Target){
 const host=Buffer.from(target.host,'utf8'),port=Buffer.alloc(2);port.writeUInt16BE(target.port);
 // Java handshake, protocol -1 (status probe), next state 1 (Status),
 // followed only by empty Server List Status Request (packet ID 0).
 return Buffer.concat([frame(Buffer.concat([varInt(0),varInt(-1),varInt(host.length),host,port,varInt(1)])),frame(varInt(0))]);
}
function parsePacket(buffer:Buffer):Values|null{
 const length=readVarInt(buffer,0);if(!length)return null;
 if(length.value<2||length.value>MAX_PACKET)throw Error('Invalid status packet size');
 const end=length.end+length.value;
 if(buffer.length<end)return null;
 if(buffer.length!==end)throw Error('Unexpected trailing status data');
 const id=readVarInt(buffer,length.end);if(!id||id.value!==0)throw Error('Unexpected status packet ID');
 const size=readVarInt(buffer,id.end);if(!size||size.value<2||size.value>MAX_PACKET||size.end+size.value!==end)throw Error('Invalid status JSON size');
 const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(size.end,end)));
 const online=value?.players?.online,max=value?.players?.max,version=value?.version?.name,protocol=value?.version?.protocol;
 if(!Number.isSafeInteger(online)||online<0||online>1_000_000||!Number.isSafeInteger(max)||max<online||max>1_000_000||typeof version!=='string'||!(/^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,47}$/).test(version)||!Number.isSafeInteger(protocol))throw Error('Invalid Minecraft status fields');
 // Deliberately never return or log descriptions, samples, player names, icons,
 // mod metadata, endpoint addresses, raw JSON, or any other response fields.
 return {online,max,version};
}
async function queryStatus(target:Target):Promise<Values>{
 return await new Promise<Values>((resolve,reject)=>{
  const socket=createConnection({host:target.host,port:target.port});
  let complete=false,total=0;const buffer=Buffer.alloc(MAX_PACKET+5);
  const done=(error?:Error,value?:Values)=>{if(complete)return;complete=true;clearTimeout(timer);socket.destroy();if(error||!value)reject(Error('Minecraft status unavailable'));else resolve(value);};
  const timer=setTimeout(()=>done(Error('Timeout')),TIMEOUT);
  socket.once('connect',()=>socket.write(requestBytes(target)));
  socket.on('data',(chunk:Buffer)=>{
   if(complete)return;
   total+=chunk.length;if(total>MAX_PACKET+5)return done(Error('Oversized status packet'));
   try{chunk.copy(buffer,total-chunk.length);const value=parsePacket(buffer.subarray(0,total));if(value)done(undefined,value);}
   catch{done(Error('Malformed status response'));}
  });
  socket.once('error',()=>done(Error('Connection failed')));
  socket.once('end',()=>done(Error('Incomplete status response')));
  socket.once('close',()=>done(Error('Closed connection')));
 });
}
export function freshGameStatus(value:GameStatus|undefined,now=Date.now()):GameStatus{
 if(!value?.responded||!Number.isFinite(value.checkedAt)||value.checkedAt>now||now-value.checkedAt>=MIN_INTERVAL)return UNKNOWN;
 if(!Number.isSafeInteger(value.online)||value.online<0||!Number.isSafeInteger(value.max)||value.max<value.online||value.max>1_000_000||typeof value.version!=='string'||!(/^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,47}$/).test(value.version))return UNKNOWN;
 return {responded:true,checkedAt:value.checkedAt,online:value.online,max:value.max,version:value.version};
}
/** Construct once from protected process environment. Callers can only observe,
 * never pass a destination. At most one status attempt per minute, including failures. */
export function createMinecraftStatusReader(env:NodeJS.ProcessEnv=process.env,now:()=>number=Date.now){
 const target=configuredTarget(env);let lastAttempt:number|undefined,latest:GameStatus=UNKNOWN,inFlight:Promise<GameStatus>|undefined;
 return {
  async observe():Promise<GameStatus>{
   if(!target)return UNKNOWN;
   if(inFlight)return inFlight;
   const time=now();
   if(lastAttempt!==undefined&&time-lastAttempt<MIN_INTERVAL)return freshGameStatus(latest,time);
   lastAttempt=time;
   inFlight=(async()=>{
    try{const values=await queryStatus(target);latest={responded:true,checkedAt:now(),...values};}
    catch{latest=UNKNOWN;}
    finally{inFlight=undefined;}
    return freshGameStatus(latest,now());
   })();
   return inFlight;
  }
 };
}
