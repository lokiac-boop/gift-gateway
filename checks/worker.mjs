// Run the actual Wrangler bundle in workerd. All Telegram traffic stays in this simulator.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync,readdirSync} from 'node:fs';
import {Miniflare,Response,convertV4MiniflareOptions} from 'miniflare';

const settings=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
const root=resolve('.wrangler/rehearsal');
const origin='https://gift-gateway.example.workers.dev';
const token='9000:'+'x'.repeat(32);
const key='sample-only-'+crypto.randomUUID();
const id=-1001234567890;
const source='https://t.me/tuberg_game?start=gw_1_demo';
let url='',secret='',canPost=false,owner=true;
let control,photoSize=0,count=0;
const posts=[];
const apiCalls=[];
const ok=result=>Response.json({ok:true,result});
async function mockTelegram(req) {
  const uri=new URL(req.url);
  assert.equal(uri.hostname,'api.telegram.org');
  const method=uri.pathname.split('/').pop();
  apiCalls.push(method);
  let args;
  if (req.headers.get('content-type').includes('multipart')) {
    args=Object.fromEntries(await req.formData());
    photoSize=args.photo.size;
    args.reply_markup=JSON.parse(args.reply_markup);
  } else args=await req.json();
  switch (method) {
    case 'getMe': return ok({is_bot:true,id:9000,username:'TestGatewayBot'});
    case 'getChat': return ok({type:'channel',id,title:'Example',username:'ExampleClub'});
    case 'getChatMember': return ok(args.user_id===9000?{status:'administrator',can_post_messages:canPost}:{status:owner?'creator':'member'});
    case 'getChatAdministrators': return ok(owner?[{status:'creator',user:{id:456,is_bot:false}}]:[]);
    case 'getWebhookInfo': return ok({url});
    case 'setWebhook':
      url=args.url;
      secret=args.secret_token;
      assert.equal(args.drop_pending_updates,false);
      return ok(true);
    case 'sendMessage':
    case 'sendPhoto': {
      const message_id=++count;
      if (Number(args.chat_id)===id) posts.push(args);
      else if (args.reply_markup?.inline_keyboard) {
        const buttons=args.reply_markup.inline_keyboard.flat().filter(b=>b.callback_data);
        if(buttons.length)control={message_id,buttons};
      }
      return ok({message_id,photo:[{file_id:'reusable-art-id'}]});
    }
    case 'getUniqueGift': return ok({name:'ToyBear-11998',base_name:'Toy Bear',number:11998});
    case 'answerCallbackQuery':
    case 'editMessageReplyMarkup': return ok(true);
    default: throw new Error('Unexpected method '+method);
  }
}

const modules=[{type:'ESModule',path:resolve(root,'worker.js')}];
for (const name of readdirSync(root)) {
  if (name.endsWith('.png')) modules.push({type:'Data',path:resolve(root,name)});
  if (name.endsWith('.html')) modules.push({type:'Text',path:resolve(root,name)});
}
const mf=new Miniflare(convertV4MiniflareOptions({
  compatibilityDate:settings.compatibility_date,compatibilityFlags:settings.compatibility_flags,
  modules,modulesRoot:root,cf:false,
  durableObjects:{GATEWAY:{className:'Gateway',useSQLite:true}},
  bindings:{BOT_TOKEN:token,SETUP_KEY:key},outboundService:mockTelegram,
}));
const send=(path,data,headers={})=>mf.dispatchFetch(origin+path,{
  method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...headers},body:JSON.stringify(data)
});
const connect=(password=key)=>send('/connect',{key:password,channel:'@ExampleClub'});
let seq=0;
const deliver=(event,auth=secret)=>send('/telegram',{update_id:++seq,...event},{'X-Telegram-Bot-Api-Secret-Token':auth});
const say=(text,who=456)=>deliver({message:{from:{id:who},chat:{type:'private',id:who},text}});
const tap=(action='publish')=>{
  const button=control.buttons.find(b=>b.callback_data.startsWith(action+'|'));
  assert.ok(button,'Missing Telegram action '+action);
  return deliver({callback_query:{id:'q'+seq,from:{id:456},message:{chat:{type:'private',id:456},message_id:control.message_id},data:button.callback_data}});
};
try {
  const html=await (await mf.dispatchFetch(origin+'/')).text();
  assert.match(html,/data-stage="connect"/);
  assert.ok(!html.includes(token) && !html.includes(key));
  assert.equal((await connect('wrong')).status,403);
  assert.equal((await send('/connect',{key,channel:'@ExampleClub'},{Origin:'https://wrong.example'})).status,403);
  assert.equal(apiCalls.length,0);
  assert.match((await (await connect()).json()).error,/Post Messages/);
  canPost=true;
  owner=false;
  assert.match((await (await connect()).json()).error,/owner/);
  owner=true;
  url='https://other.example/webhook';
  assert.match((await (await connect()).json()).error,/another URL/);
  assert.ok(!apiCalls.includes('setWebhook'));
  url='';
  const success=await (await connect()).json();
  assert.equal(success.bot,'TestGatewayBot');
  assert.equal(url,origin+'/telegram');
  assert.match(secret,/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(success).includes(secret));
  assert.equal((await mf.dispatchFetch(origin+'/health')).status,200);
  assert.equal((await deliver({},'0'.repeat(64))).status,403);
  await say(source,333);
  assert.equal(count,0);
  await say(source);
  assert.ok(control);
  assert.ok(photoSize>10000);
  assert.equal(posts.length,0);
  await Promise.all([tap(),tap()]);
  assert.equal(posts.length,1);
  assert.equal(posts[0].reply_markup.inline_keyboard[0][0].url,source);
  assert.equal(posts[0].photo,'reusable-art-id');
  await say('https://t.me/FastGiveawaysBot?start=sample\nt.me/nft/ToyBear-11998');
  owner=false;
  await tap();
  assert.equal(posts.length,1);
  owner=true;
  await tap();
  assert.equal(posts[1].link_preview_options.url,'https://t.me/nft/ToyBear-11998');
  await say('/timezone');
  await tap('zone:MSK');
  const nextSource='https://t.me/tuberg_game?start=gw_2_demo';
  await say(nextSource+'\nEnd: 2099-12-24 21:30 UTC');
  await tap('edit');
  await say('500NFTs');
  await say('@GardenClub t.me/ExampleClub');
  assert.equal(posts.length,2);
  await tap();
  assert.equal(posts.length,3);
  assert.match(posts[2].caption,/500NFTs/);
  assert.match(posts[2].caption,/25 Dec 2099, 12:30 AM MSK/);
  assert.match(posts[2].caption,/@GardenClub, @ExampleClub/);
  assert.equal(posts[2].reply_markup.inline_keyboard[0][0].url,nextSource);
  const importedSource='https://t.me/tuberg_game?start=gw_3_demo';
  await say(importedSource);
  await tap('edit');
  await tap('import');
  const caption='🥂1 место - Toy Bear\n☃️Подписка на @ExampleGarden\nПоставить реакции, нажать кнопку «участвую»\nОкончание: 25.12.2099 в 13:00 (МСК)\nВажно: Один приз на человека';
  const event={message:{from:{id:456},chat:{type:'private',id:456},forward_origin:{type:'channel'},
    caption,caption_entities:[{type:'text_link',offset:caption.indexOf('Toy Bear'),length:8,url:'https://t.me/nft/ToyBear-11998'}]}};
  assert.equal((await deliver(event)).status,200);
  assert.equal(posts.length,3);
  await tap('restore');
  await say('/import');
  await deliver(event);
  await tap();
  assert.equal(posts.length,4);
  assert.match(posts[3].text,/Toy Bear #11998/);
  assert.match(posts[3].text,/@ExampleGarden/);
  assert.match(posts[3].text,/Поставить реакции/);
  assert.match(posts[3].text,/Один приз на человека/);
  assert.match(posts[3].text,/25 Dec 2099, 1:00 PM MSK/);
  assert.equal(posts[3].link_preview_options.url,'https://t.me/nft/ToyBear-11998');
  assert.equal(posts[3].reply_markup.inline_keyboard[0][0].url,importedSource);
  console.log('Cloudflare runtime checks passed. All Telegram calls were simulated.');
} finally { await mf.dispose(); }
