import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import { startBot, runAiSweep } from './bot/discord.js';
import { db } from './bot/db.js';
import { registerPortal } from './web/api.js';
const app=express();app.use(express.json({limit:'1mb'}));app.use(express.static('public'));registerPortal(app);
app.get('/health',(_,res)=>res.json({ok:true,service:'omnibot'}));
const server=createServer(app);const port=Number(process.env.PORT||3000);server.listen(port,()=>console.log(`OmniBot portal listening on ${port}`));
await startBot();setInterval(()=>void runAiSweep(),60_000);process.on('SIGINT',()=>{server.close();db.close();process.exit(0)});

