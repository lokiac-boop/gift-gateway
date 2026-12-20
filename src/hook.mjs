import {config, isOwner} from './telegram.mjs';

export function webhookSecret(env) {
  const value = env.WEBHOOK_SECRET;
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(value)) throw new Error('Set WEBHOOK_SECRET to 32–128 random URL-safe characters.');
  return value;
}

export async function handleHook(request, env) {
  const path = new URL(request.url).pathname;
  if (path === '/health' && request.method === 'GET') {
    try {
      config(env);
      webhookSecret(env);
      if (env.GATEWAY) return new Response('gift-gateway ready');
    } catch {}
    return new Response('Setup incomplete',{status:503});
  }
  if (path !== '/telegram' || request.method !== 'POST') return new Response('Not found',{status:404});
  let cfg, secret;
  try { cfg=config(env); secret=webhookSecret(env); }
  catch { return new Response('Setup incomplete',{status:503}); }
  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return new Response('Forbidden',{status:403});
  let update;
  try { update=await request.json(); }
  catch { return new Response('Bad request',{status:400}); }
  if (isOwner(update,cfg.owner)) {
    try { await env.GATEWAY.getByName(cfg.scope).accept(update); }
    catch { return new Response('Retry later',{status:503}); }
  }
  return new Response('OK');
}
