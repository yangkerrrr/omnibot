import React, { useState } from 'react';
import { Check, MessagesSquare, Terminal, Users, Radio } from 'lucide-react';
import './minecraft.css';

export type MinecraftState = {
  configured: boolean; connected: boolean; lastSync: number; linked: number;
  status: { online: number; max: number; motd: string } | null;
  consoleReady: boolean; chatReady: boolean;
};

type Props = {
  bridge: MinecraftState;
  channels: {id: string; name: string; type?: number}[];
  roles: {id: string; name: string}[];
  settings: Record<string,string>;
  save: (patch: Record<string,string>) => Promise<boolean>;
};

export function MinecraftPage({bridge, channels, roles, settings, save}: Props) {
  const [edits, setEdits] = useState<Record<string,string>>({});
  const [saving, setSaving] = useState(false);
  const get = (key: string) => edits[key] ?? settings[key] ?? '';
  const edit = (key: string, value: string) => setEdits(previous => ({...previous, [key]:value}));
  const consoleId = get('mc_console_channel_id');
  const chatId = get('mc_chat_channel_id');
  const text = channels.filter(c => c.type === 0);
  const state = bridge.connected ? 'Connected' : bridge.configured ? 'Waiting for server' : 'Setup required';
  const submit = async () => {
    setSaving(true);
    try { if (await save(edits)) setEdits({}); } finally { setSaving(false); }
  };
  return <div className="mc-page">
    <section className="panel mc-server">
      <div><div className="eyebrow"><i className={bridge.connected?'green-dot':'gray-dot'}/>{state}</div>
        <h3>{bridge.status?.motd || 'WE Create SMP'}</h3>
        <small>{!bridge.configured ? 'Set the same bridge key on OmniBot and the Minecraft server to connect.'
          : bridge.lastSync ? 'Last update ' + new Date(bridge.lastSync).toLocaleTimeString() : 'Start the dedicated server with the OmniBot hook installed.'}</small>
      </div>
      <div><Users size={16}/><strong>{bridge.status ? bridge.status.online + ' / ' + bridge.status.max : '—'}</strong><small>Players online</small></div>
      <div><MessagesSquare size={16}/><strong>{bridge.linked}</strong><small>Linked accounts</small></div>
    </section>
    <div className="community-grid">
      <section className="panel">
        <div className="panel-head"><h3>Chat and presence</h3><Radio size={17}/></div>
        <label className="field">Minecraft chat
          <select value={chatId} onChange={e=>edit('mc_chat_channel_id',e.target.value)}>
            <option value="">Chat relay off</option>
            {text.map(c=><option key={c.id} disabled={c.id===consoleId} value={c.id}>#{c.name}</option>)}
          </select>
          <small>In-game chat appears here. Linked members can reply from Discord.</small>
        </label>
        {settings.mc_chat_channel_id && !bridge.chatReady && <p className="mc-warning">OmniBot needs permission to view and send messages in the chat channel.</p>}
        <label className="switch-row"><span><b>Rotate bot status</b><small>Alternate player count and the server MOTD every 15 seconds.</small></span>
          <input type="checkbox" checked={get('mc_presence')!=='false'} onChange={e=>edit('mc_presence',String(e.target.checked))}/>
        </label>
        <div className="mc-help"><b>Link a character</b>
          <p>Run <code>/omnilink</code> in Minecraft. Enter the private code in Discord with <code>/minecraft link</code> within five minutes.</p>
          <p>Use <code>/minecraft status</code> to check the link or <code>/minecraft unlink</code> to remove it.</p>
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><h3>Private console</h3><Terminal size={17}/></div>
        <label className="field">Live server log
          <select value={consoleId} onChange={e=>{edit('mc_console_channel_id',e.target.value);if(!e.target.value)edit('mc_commands','false')}}>
            <option value="">Server log off</option>
            {text.map(c=><option key={c.id} disabled={c.id===chatId} value={c.id}>#{c.name}</option>)}
          </select>
          <small>Choose a staff channel hidden from @everyone. Anyone who can see it can read the log.</small>
        </label>
        {settings.mc_console_channel_id && !bridge.consoleReady && <p className="mc-warning">Console paused. Check channel privacy and OmniBot permissions.</p>}
        <label className="switch-row"><span><b>Allow ! commands</b><small>Run commands enabled by the Minecraft server.</small></span>
          <input type="checkbox" disabled={!consoleId} checked={get('mc_commands')==='true'} onChange={e=>edit('mc_commands',String(e.target.checked))}/>
        </label>
        <label className="field">Who can run commands
          <select value={get('mc_operator_role_id')} onChange={e=>edit('mc_operator_role_id',e.target.value)}>
            <option value="">Administrators only</option>
            {roles.map(r=><option key={r.id} value={r.id}>Administrators and {r.name}</option>)}
          </select>
          <small>The selected role also needs access to this channel in Discord.</small>
        </label>
        <div className="mc-help"><b>Example command</b><p><code>!give yangk copper_ingot 2</code></p>OmniBot replies to the command with the server’s response.</div>
      </section>
    </div>
    <button className="primary" onClick={submit} disabled={saving || !Object.keys(edits).length}><Check size={15}/>{saving?'Saving…':'Save Minecraft settings'}</button>
  </div>;
}
