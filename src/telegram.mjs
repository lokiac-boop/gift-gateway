// Errors never include a request URL (the Bot API token is part of it).
export class TelegramError extends Error {
  constructor(method, code = 0, retry = 0) {
    super(`Telegram ${method} failed (${code || 'unconfirmed'}).`);
    this.code = code;
    this.retry = retry;
    this.rejected = code >= 400 && code < 500;
  }
}

export function config(env) {
  const token = String(env.BOT_TOKEN || '').trim();
  const owner = String(env.OWNER_ID || '').trim();
  const channel = String(env.CHANNEL_ID || '').trim();
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('Set BOT_TOKEN using BotFather.');
  if (!/^[1-9]\d{1,15}$/.test(owner) || !Number.isSafeInteger(Number(owner))) throw new Error('Set OWNER_ID to your numeric Telegram user ID.');
  if (!/^(@[a-zA-Z][a-zA-Z0-9_]{2,31}|-1\d{12})$/.test(channel)) throw new Error('Set CHANNEL_ID to @yourchannel or the full numeric channel ID.');
  return {token, owner:Number(owner), channel, scope:[token.split(':')[0],owner,channel.toLowerCase()].join('_')};
}

export function telegram(token, request = fetch, artwork) {
  return async function call(method, payload = {}) {
    let data;
    let body = JSON.stringify(payload);
    const upload = method==='sendPhoto' && !payload.photo;
    if (upload) {
      if (!artwork) throw new Error('The gift box image is missing.');
      body = new FormData();
      for (const [k,v] of Object.entries(payload)) {
        if (v != null) body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
      body.append('photo',new Blob([artwork],{type:'image/png'}),'gift-box.png');
    }
    const abort = new AbortController();
    const timer = setTimeout(()=>abort.abort(), method==='getUpdates' ? 45000 : upload ? 20000 : 8500);
    try {
      const response = await request(`https://api.telegram.org/bot${token}/${method}`, {
        method:'POST', headers:upload ? {} : {'content-type':'application/json'},
        body, redirect:'error', signal:abort.signal,
      });
      data = await response.json();
    } catch { throw new TelegramError(method); }
    finally { clearTimeout(timer); }
    if (data?.ok !== true) throw new TelegramError(method, data?.error_code, data?.parameters?.retry_after);
    return data.result;
  };
}

export async function checkChannel(api, channel) {
  const chat = await api('getChat', {chat_id:channel});
  if (chat.type !== 'channel') throw new Error('CHANNEL_ID must identify a Telegram channel.');
  const bot = await api('getMe');
  const member = await api('getChatMember', {chat_id:chat.id, user_id:bot.id});
  if (!member.can_post_messages) throw new Error('Allow the bot to post messages in this channel.');
  return chat;
}

export const allowed = ['message','callback_query'];
export function isOwner(update, owner) {
  const q = update?.callback_query;
  const msg = q ? q.message : update?.message;
  const from = q ? q.from : msg?.from;
  return Number.isSafeInteger(update?.update_id) && msg?.chat?.type === 'private' &&
    msg.chat.id === owner && from?.id === owner && !from.is_bot && !msg.business_connection_id;
}
