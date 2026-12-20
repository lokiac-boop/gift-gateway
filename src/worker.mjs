import {DurableObject} from 'cloudflare:workers';
import {processUpdate, serial} from './bot.mjs';
import {config, telegram, isOwner} from './telegram.mjs';
import {handleHook} from './hook.mjs';
import {botToken,connectTelegram,liveConfig,sameSecret,SetupError,setupKey} from './connect.mjs';
import artwork from './gift-box.png';
import page from './setup.html';

const manual = env => Boolean(env.OWNER_ID && env.CHANNEL_ID && env.WEBHOOK_SECRET);
const baseHeaders={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(value,status=200)=>Response.json(value,{status,headers:baseHeaders});
const fail=(error,status=400)=>json({error},status);

export class Gateway extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.api=telegram(botToken(env),fetch,artwork);
    this.queue=serial(job=>job());
  }

  async pairTelegram(input) {
    return this.queue(async()=>{
      try { return await connectTelegram(this.api,this.ctx.storage,this.env,input); }
      catch (e) {
        return {error:e instanceof SetupError ? e.message : 'Could not connect. Check your settings and try again.'};
      }
    });
  }

  async ready() { return Boolean(await this.ctx.storage.get('connection')); }

  async accept(update,secret) {
    return this.queue(async()=>{
      let cfg, record;
      if (manual(this.env)) {
        cfg=config(this.env);
        record='session';
      } else {
        const link=await this.ctx.storage.get('connection');
        if (!link || !sameSecret(link.secret,secret)) return false;
        if (!isOwner(update,link.owner)) return true;
        cfg=liveConfig(this.env,link);
        record='session:'+cfg.scope;
      }
      const store={
        read:()=>this.ctx.storage.get(record),
        write:value=>this.ctx.storage.put(record,value),
      };
      await processUpdate(update,cfg,store,this.api);
      return true;
    });
  }
}

function showPage(env) {
  let state='connect';
  if (manual(env)) state='manual';
  else {
    try { botToken(env); setupKey(env); }
    catch { state='secrets'; }
  }
  const nonce=crypto.randomUUID();
  return new Response(page.replaceAll('__NONCE__',nonce).replace('__STAGE__',state),{
    headers:{...baseHeaders,'Content-Type':'text/html; charset=UTF-8',
      'Content-Security-Policy':`default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      'X-Frame-Options':'DENY'}
  });
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if (url.pathname==='/' && request.method==='GET') return showPage(env);
    // Support existing four-variable installations using the CLI registration script.
    if (manual(env)) return handleHook(request,env);

    const connect=url.pathname==='/connect' && request.method==='POST';
    const hook=url.pathname==='/telegram' && request.method==='POST';
    const health=url.pathname==='/health' && request.method==='GET';
    if (!connect && !hook && !health) return fail('Not found',404);
    let token;
    try { token=botToken(env); }
    catch (e) { return fail(e.message,503); }
    if (!env.GATEWAY) return fail('Storage is missing. Deploy the complete repository with Wrangler.',503);
    const gateway=()=>env.GATEWAY.getByName('bot:'+token.split(':')[0]);
    if (health) {
      return await gateway().ready() ? new Response('gift-gateway ready',{headers:baseHeaders}) : fail('Setup incomplete',503);
    }
    const header=request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    if (hook && !/^[a-f0-9]{64}$/.test(header||'')) return fail('Forbidden',403);
    if (connect && (url.protocol!=='https:' || !/^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/i.test(url.hostname) ||
        url.port || request.headers.get('Origin')!==url.origin)) {
      return fail('Open the live workers.dev address in your browser to connect.',403);
    }
    if (!/^application\/json\b/i.test(request.headers.get('Content-Type')||'')) return fail('Expected JSON',415);
    const limit=connect?2048:262144;
    if (Number(request.headers.get('content-length'))>limit) return fail('Too large',413);
    let body;
    try {
      const raw=await request.text();
      if (raw.length>limit) return fail('Too large',413);
      body=JSON.parse(raw);
    } catch { return fail('Invalid input'); }
    try {
      if (connect) {
        const key=setupKey(env);
        if (!sameSecret(key,body?.key)) return fail('Check the setup key you saved in Cloudflare and try again.',403);
        const result=await gateway().pairTelegram({address:body.channel,url:url.origin+'/telegram'});
        return json(result,result.error?400:200);
      }
      const accepted=await gateway().accept(body,header);
      return accepted?new Response('OK'):fail('Forbidden',403);
    } catch (e) {
      return fail(e instanceof SetupError ? e.message : 'Please try again shortly.',503);
    }
  }
};
