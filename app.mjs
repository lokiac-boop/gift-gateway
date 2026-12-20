import {mkdir, readFile, writeFile, rename} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomInt} from 'node:crypto';
import {allowed, checkChannel, config, telegram, TelegramError} from './src/telegram.mjs';
import {webhookSecret} from './src/hook.mjs';
import {processUpdate} from './src/bot.mjs';

async function storeFor(scope) {
  const dir = new URL('./state/',import.meta.url);
  await mkdir(dir,{recursive:true,mode:0o700});
  const path = new URL(scope+'.json',dir);
  const temp = new URL(scope+'.tmp',dir);
  return {
    async read() {
      try { return JSON.parse(await readFile(path,'utf8')); }
      catch (e) { if (e.code==='ENOENT') return undefined; throw e; }
    },
    async write(state) {
      await writeFile(temp,JSON.stringify(state),{mode:0o600,flush:true});
      await rename(temp,path);
    },
  };
}

async function requirePolling(api) {
  const info=await api('getWebhookInfo');
  if (info.url) throw new Error('This bot has a webhook. Use a new bot or intentionally disconnect the existing webhook before polling.');
}

async function identify(api) {
  await requirePolling(api);
  const me=await api('getMe');
  const challenge='/id '+randomInt(100000,1000000);
  console.log(`Send this in a private Telegram chat to @${me.username} within two minutes: ${challenge}`);
  const deadline=Date.now()+120000;
  let offset;
  while (Date.now()<deadline) {
    const updates = await api('getUpdates',{offset,timeout:20,allowed_updates:allowed});
    for (const u of updates) {
      const m=u.message;
      if (m?.chat?.type==='private' && !m.from?.is_bot && m.from?.id===m.chat.id && m.text===challenge) {
        console.log('Set OWNER_ID='+m.from.id+' in .env');
        return;
      }
      offset=u.update_id+1;
    }
  }
  throw new Error('No matching private message received. Run the command again for a fresh code.');
}

async function poll(api,cfg) {
  await requirePolling(api);
  const store=await storeFor(cfg.scope);
  let offset;
  let failures=0;
  console.log('Listening for private owner messages. Stop with Ctrl+C.');
  for (;;) {
    try {
      const updates=await api('getUpdates',{offset,timeout:30,allowed_updates:allowed});
      for (const u of updates) {
        await processUpdate(u,cfg,store,api);
        offset=u.update_id+1;
      }
      failures=0;
    } catch (err) {
      if (!(err instanceof TelegramError) || err.code===401 || err.code===409) throw err;
      const wait=err.retry || Math.min(30,2**(++failures));
      console.warn('Telegram request failed. Retrying in '+wait+'s. Code '+err.code);
      await sleep(wait*1000);
    }
  }
}

async function register(api,base) {
  const secret=webhookSecret(process.env);
  if (!/^https:\/\/[A-Za-z0-9.-]+\.workers\.dev\/?$/.test(base||'')) {
    throw new Error('Pass the deployed Worker root, e.g. npm run webhook -- https://gift-gateway.YOUR-SUBDOMAIN.workers.dev');
  }
  const url = new URL('/telegram',base).href;
  const info = await api('getWebhookInfo');
  if (info.url && info.url!==url) throw new Error('A different webhook already exists. No change was made.');
  const check = await fetch(new URL('/health',base),{redirect:'error',signal:AbortSignal.timeout(8000)});
  if (!check.ok || (await check.text())!=='gift-gateway ready') throw new Error('Worker is not ready. Check its URL, secrets and binding.');
  await api('setWebhook',{url,secret_token:secret,allowed_updates:allowed,max_connections:1,drop_pending_updates:false});
  if ((await api('getWebhookInfo')).url!==url) throw new Error('Telegram did not confirm the webhook address.');
  console.log('Webhook registered. Send /start to your bot in Telegram.');
}

async function main() {
  const task=process.argv[2];
  const token = process.env.BOT_TOKEN?.trim() || '';
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('Set BOT_TOKEN in .env first.');
  const api=telegram(token,fetch,await readFile(new URL('./src/gift-box.png',import.meta.url)));
  if (task==='find-id') return identify(api);
  const cfg=config(process.env);
  const channel=await checkChannel(api,cfg.channel);
  console.log('Channel and posting permission checked for '+channel.title);
  if (task==='check') return;
  if (task==='poll') return poll(api,cfg);
  if (task==='webhook') return register(api,process.argv[3]);
  throw new Error('Choose check, find-id, poll or webhook.');
}
main().catch(e=>{
  console.error(e.message);
  process.exitCode=1;
});
