// Pure view model for the current-guild ticket inbox.
export interface TicketRow {
  id:string;guild_id?:string;channel_id?:string;category_name?:string;creator_id?:string;topic?:string;
  status:string;claimed_by?:string|null;ai_takeover?:number|boolean;ai_replied_at?:number|null;
  last_user_message_at?:number;last_staff_message_at?:number|null;created_at?:number;closed_at?:number|null;
}
export function needsStaff(ticket:TicketRow){
  return ticket.status==='open'&&!ticket.claimed_by&&!ticket.ai_takeover;
}
export function filterTickets(tickets:TicketRow[],filter:string,query:string){
  const needle=query.trim().toLowerCase();
  return tickets.filter(t=>{
    if(filter==='unclaimed'&&!needsStaff(t))return false;
    if(filter==='ai'&&!t.ai_replied_at)return false;
    if((filter==='open'||filter==='closed')&&t.status!==filter)return false;
    return !needle||[t.id,t.category_name,t.topic,t.creator_id,t.channel_id,t.claimed_by].join(' ').toLowerCase().includes(needle);
  });
}
export function lastTicketActivity(ticket:TicketRow){
  return Math.max(0,...[ticket.created_at,ticket.last_user_message_at,ticket.last_staff_message_at,ticket.ai_replied_at,ticket.closed_at].filter((x):x is number=>typeof x==='number'&&Number.isFinite(x)));
}
export function ticketChannelUrl(ticket:TicketRow){
  const id=/^\d{17,20}$/;
  return ticket.guild_id&&ticket.channel_id&&id.test(ticket.guild_id)&&id.test(ticket.channel_id)
    ? `https://discord.com/channels/${ticket.guild_id}/${ticket.channel_id}` : undefined;
}
