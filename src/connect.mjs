// Browser setup is optional. The bot token never goes through the setup form.
import {allowed,config,TelegramError} from './telegram.mjs';

export class SetupError extends Error {}

export function channelAddress(input) {
  const text=String(input || '').trim();
  const web=text.replace(/^(?:https:\/\/)?t\.me\//i,'').replace(/\/$/,'');
  const privatePost=web.match(/^c\/([1-9]\d{0,11})\/(?:[1-9]\d*\/)?[1-9]\d*(?:\?[^#\s]*)?$/);
  if (privatePost && Number(privatePost[1])<=997852516352) return -(1000000000000+Number(privatePost[1]));
  if (/^-\d{13}$/.test(text) && +text>=-1997852516352 && +text<=-1000000000001) return Number(text);
  const pub=web.match(/^@?([a-z][a-z0-9_]{2,31})(?:\/[1-9]\d*)?$/i);
  if (pub && !/^(?:joinchat|nft|login|share|proxy|addstickers)$/i.test(pub[1])) return '@'+pub[1];
  throw new SetupError('Use the channel’s @username or copy a post link from inside a private channel. Invite links do not identify the channel.');
}

export function botToken(env) {
  const token=String(env.BOT_TOKEN || '').trim();
  if (!/^\d+:[a-zA-Z0-9_-]{20,}$/.test(token)) throw new SetupError('Check the BOT_TOKEN secret in Cloudflare. Copy the full token from BotFather.');
  return token;
}

export function setupKey(env) {
  const key=String(env.SETUP_KEY || '').trim();
  if (key.length<20 || key.length>128 || key===env.BOT_TOKEN || /^\d+:/.test(key)) {
    throw new SetupError('Save SETUP_KEY as a separate secret in Cloudflare. Use a unique password of 20 to 128 characters.');
  }
  return key;
}

export function sameSecret(a,b) {
  if (typeof a!=='string' || typeof b!=='string' || !a || a.length!==b.length) return false;
  if (!crypto.subtle.timingSafeEqual) return a===b; // Node.js test runner
  const encoder=new TextEncoder(), left=encoder.encode(a), right=encoder.encode(b);
  return left.length===right.length && crypto.subtle.timingSafeEqual(left,right);
}

export function liveConfig(env,link) {
  const cfg=config({BOT_TOKEN:botToken(env),CHANNEL_ID:link.channel,OWNER_ID:link.owner});
  return {...cfg,targetId:link.targetId,scope:link.owner+'_'+link.targetId};
}

export async function connectTelegram(api,storage,env,{address,url}) {
  const chat_id=channelAddress(address);
  const token=botToken(env);
  let stage='Check BOT_TOKEN in Cloudflare and make sure the token is active.';
  try {
    const me=await api('getMe');
    if (!me.is_bot || String(me.id)!==token.split(':')[0] || !/^[A-Za-z0-9_]+$/.test(me.username)) {
      throw new SetupError('Telegram could not identify your bot. Check BOT_TOKEN in Cloudflare.');
    }
    const bot='@'+me.username;
    stage='Check the channel address and add '+bot+' as an administrator with Post Messages enabled.';
    const chat=await api('getChat',{chat_id});
    if (chat.type!=='channel' || !Number.isSafeInteger(chat.id)) throw new SetupError('This address must belong to a Telegram channel.');
    const membership=await api('getChatMember',{chat_id:chat.id,user_id:me.id});
    if (membership.status!=='administrator' || !membership.can_post_messages) throw new SetupError(stage);
    stage='Telegram could not identify the channel owner. Check the bot’s administrator access and try again.';
    const admins=await api('getChatAdministrators',{chat_id:chat.id});
    const owner=admins.find(member=>member.status==='creator')?.user;
    if (!owner || owner.is_bot || !Number.isSafeInteger(owner.id) || owner.id<1) throw new SetupError(stage);
    const prior=await storage.get('connection');
    const link={
      targetId:chat.id,channel:chat.username ? '@'+chat.username : String(chat.id),
      owner:owner.id,secret:prior?.secret || (crypto.randomUUID()+crypto.randomUUID()).replaceAll('-',''),
    };
    liveConfig(env,link); // Validate the final routing information before changing Telegram.
    stage='Could not check the Telegram connection. Try again in a moment.';
    const current=await api('getWebhookInfo');
    if (current.url && current.url!==url) {
      throw new SetupError('This bot is connected to another URL. Its existing connection was left alone. Create a dedicated bot in BotFather.');
    }
    stage='Telegram did not confirm the connection. Check the deployed workers.dev address and try again.';
    const installed=await api('setWebhook',{url,secret_token:link.secret,allowed_updates:allowed,
      max_connections:1,drop_pending_updates:false});
    if (!installed) throw new SetupError(stage);
    // The Durable Object serializes setup and incoming updates, even while awaiting Telegram.
    await storage.put('connection',link);
    if ((await api('getWebhookInfo')).url!==url) throw new SetupError(stage);
    return {bot:me.username,title:chat.title,channel:chat.username ? '@'+chat.username : 'Private channel'};
  } catch (e) {
    if (e instanceof SetupError) throw e;
    if (e instanceof TelegramError && e.retry) throw new SetupError('Telegram is busy. Try again in '+e.retry+' seconds.');
    throw new SetupError(stage);
  }
}
