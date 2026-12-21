import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import { client, startBot } from './bot/discord.js';
import { registerMinecraft } from './bot/minecraft.js';
import { db } from './bot/db.js';
import { registerPortal } from './web/api.js';
import { registerLauncherSupportApi } from './bot/launcher-support.js';
const app=express();app.use(express.json({limit:'1mb'}));app.use(express.static('public'));registerPortal(app);
registerLauncherSupportApi(app);
registerMinecraft(app,client);
app.get('/health',(_,res)=>res.json({ok:true,service:'omnibot'}));
const server=createServer(app);const host=process.env.HOST||'0.0.0.0';const port=Number(process.env.PORT||3000);server.listen(port,host,()=>console.log(`OmniBot portal listening on ${host}:${port}`));
await startBot();process.on('SIGINT',()=>{server.close();db.close();process.exit(0)});

