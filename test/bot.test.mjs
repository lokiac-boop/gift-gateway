import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {processUpdate,serial} from '../src/bot.mjs';
import {TelegramError,config,telegram,checkChannel} from '../src/telegram.mjs';
import {handleHook} from '../src/hook.mjs';

const env = {
  OWNER_ID:'456', CHANNEL_ID:'@GiftGarden', BOT_TOKEN:'9000:'+'x'.repeat(32), WEBHOOK_SECRET:'y'.repeat(52),
};
const cfg=config(env);
const join='https://t.me/bestrandom?start=lot_join1000pabc123_synthetic';
const gift='https://t.me/nft/ToyBear-11998';
const both=join+'\n'+gift;
const chat={id:cfg.owner,type:'private'};
const from={id:cfg.owner,is_bot:false};
const message=(text,id=1)=>({update_id:id,message:{chat,from,text}});
const pubId=-1001234567890;
const findButton=(p,act)=>p?.reply_markup?.inline_keyboard?.flat().find(b=>b.callback_data?.startsWith(act+'|'));
function harness(custom={},config=cfg) {
  let state, id=0, mid=10;
  let clock=Date.parse('2026-12-24T12:00:00Z');
  const calls=[];
  const store={
    read:()=>structuredClone(state),
    write:s=>{state=structuredClone(s);}
  };
  const api=async(method,args)=>{
    calls.push({method,...structuredClone(args)});
    if(custom[method]) {
      const override=await custom[method](args);
      if(override!==undefined) return override;
    }
    switch(method) {
      case 'sendMessage': return {message_id:++mid};
      case 'sendPhoto': return {message_id:++mid,photo:[{file_id:'thumb'},{file_id:'box-image'}]};
      case 'getUniqueGift': return {base_name:'Toy Bear',number:11998,name:'ToyBear-11998'};
      case 'getChat': return {type:'channel',id:pubId,username:'GiftGarden'};
      case 'answerCallbackQuery': case 'editMessageReplyMarkup': return true;
      default: throw new Error('Unexpected Telegram call '+method);
    }
  };
  const run=serial(u=>processUpdate(u,config,store,api,clock));
  return {
    run, calls, setTime:t=>{clock=Date.parse(t);},state:()=>structuredClone(state),
    last:()=>calls.filter(c=>/^send(Message|Photo)$/.test(c.method) && c.chat_id===cfg.owner).at(-1),
    channel:()=>calls.filter(c=>/^send(Message|Photo)$/.test(c.method) && c.chat_id===pubId),
    say:(text,extra={})=>run({update_id:++id,message:{chat,from,text,...extra}}),
    click:(action='publish',d=state.draft,user=from)=>run({update_id:++id,callback_query:{
      id:'q'+id,from:user,message:{chat,message_id:d.previewId},data:action+'|'+d.rev
    }})
  };
}

test('Paste, supply missing gift, edit, approve, verify the public Telegram payload',async()=>{
  const h=harness();
  await h.say(join);
  assert.match(h.last().caption,/@BestRandom/);
  assert.match(h.last().caption,/gift link/);
  assert.ok(findButton(h.last(),'publish'));
  await h.say('Toy Bear #11998');
  const prev=h.last();
  assert.equal(prev.link_preview_options.url,gift);
  assert.ok(findButton(prev,'publish'));
  assert.equal(prev.reply_markup.inline_keyboard[0][0].url,join);
  await h.click('edit');
  assert.match(h.last().text,/Edit your draft/);
  await h.say('Start: 2026-12-24 17:00\nEnd: 2026-12-24 20:00\nSubscribe: @GardenClub\nRules: Like & comment');
  assert.equal(h.channel().length,0);
  await h.click();
  assert.equal(h.channel().length,1);
  const p=h.channel()[0];
  assert.match(p.text,/Toy Bear #11998/);
  assert.match(p.text,/24 Dec 2026, 5:00 PM IST/);
  assert.match(p.text,/24 Dec 2026, 8:00 PM IST/);
  assert.match(p.text,/@GardenClub/);
  assert.match(p.text,/Like &amp; comment/);
  assert.match(p.text,/@GiftGarden/);
  assert.doesNotMatch(p.text,/Private draft|Confirm free|Join link|synthetic/);
  assert.deepEqual(p.link_preview_options,{url:gift,prefer_large_media:true,show_above_text:false});
  assert.deepEqual(p.reply_markup.inline_keyboard,[[{text:'❄️ Join Giveaway',url:join}]]);
  assert.equal(h.state().draft,undefined);
  assert.equal(h.state().published.length,1);
  assert.equal(h.calls.filter(c=>c.method==='getUniqueGift').length,1);
});
test('A public post is forwarded only to owner and its fields are imported',async()=>{
  const h=harness({forwardMessage:({chat_id,from_chat_id,message_id})=>{
    assert.equal(chat_id,cfg.owner);
    assert.equal(from_chat_id,'@GardenClub');
    assert.equal(message_id,42);
    return {text:'🎁 Prizes: Toy Bear #11998\nDue to: 24-12-2026 20:00:00\nSubscribe: @ExampleClub',
      reply_markup:{inline_keyboard:[[{text:'Participate',url:join}]]}};
  }});
  await h.say('https://t.me/GardenClub/42');
  assert.ok(findButton(h.last(),'publish'));
  assert.match(h.last().text,/Check the IST times/);
  assert.equal(h.last().link_preview_options.url,gift);
  assert.equal(h.channel().length,0);
});
test('An inaccessible public post leaves existing data intact',async()=>{
  const h=harness({forwardMessage:()=>{throw new TelegramError('forwardMessage',400);}});
  await h.say(join);
  await h.say('t.me/ExampleChannel/123');
  assert.equal(h.state().draft.join.url,join);
  assert.match(h.last().text,/could not forward/);
});
test('No access from other users, groups, channel posts, or callbacks from other users',async()=>{
  const h=harness();
  await h.say(both,{from:{id:99}});
  await h.say(both,{chat:{id:456,type:'group'}});
  await h.say(both,{from:{id:456,is_bot:true}});
  await h.run({update_id:400,channel_post:{text:both}});
  assert.equal(h.calls.length,0);
  await h.say(both);
  await h.click('publish',h.state().draft,{id:88});
  assert.equal(h.channel().length,0);
});
test('An old preview after an edit or cancellation cannot publish',async()=>{
  const h=harness();
  await h.say(both);
  const old=h.state().draft;
  await h.say('Subscribe: @NewChannel');
  await h.click('publish',old);
  assert.equal(h.channel().length,0);
  const latest=h.state().draft;
  await h.click('cancel');
  await h.click('publish',latest);
  assert.equal(h.channel().length,0);
  assert.equal(h.state().draft,undefined);
});
test('Webhook replay, parallel clicks and a second paste cannot repost',async()=>{
  const h=harness();
  await h.run(message(both,42));
  await h.run(message(both,42));
  assert.equal(h.calls.filter(c=>c.method==='sendMessage').length,1);
  const d=h.state().draft;
  await Promise.all([h.click('publish',d),h.click('publish',d)]);
  await h.say(both);
  assert.equal(h.channel().length,1);
  assert.match(h.last().text,/already been published/);
});
test('Errors and unavailable or mismatched gifts cannot produce a publish button',async()=>{
  for(const getUniqueGift of [
    ()=>({name:'ToyBear-11998',base_name:'Toy Bear',number:11998,is_burned:true}),
    ()=>({name:'ToyBear-111',base_name:'Toy Bear',number:111}),
    ()=>{throw new TelegramError('getUniqueGift',400);},
    ()=>{throw new TelegramError('getUniqueGift',500);}
  ]){
    const h=harness({getUniqueGift});
    await h.say(both);
    assert.equal(findButton(h.last(),'publish'),undefined);
    assert.equal(h.channel().length,0);
    assert.equal(h.state().draft.gift,undefined);
  }
});
test('Expired or backward times disable publication, even after showing a valid preview',async()=>{
  const h=harness();
  await h.say(both+'\nStart: 2026-12-24 21:00\nEnd: 2026-12-24 20:00');
  assert.equal(findButton(h.last(),'publish'),undefined);
  await h.say('Start: -');
  assert.ok(findButton(h.last(),'publish'));
  h.setTime('2026-12-25T00:00:00Z');
  await h.click();
  assert.match(h.last().text,/passed/);
  assert.equal(h.channel().length,0);
});
test('A different source cannot inherit a pending gift',async()=>{
  const h=harness();
  await h.say(both);
  await h.say('https://t.me/tuberg_game?start=gw_example');
  assert.match(h.last().text,/different Join link/);
  assert.equal(h.state().draft.join.url,join);
  await h.say('/new');
  await h.say('https://t.me/tuberg_game?start=gw_example');
  assert.equal(h.state().draft.gift,undefined);
});
test('Unknown delivery is held until a manual check',async()=>{
  const h=harness({sendMessage:p=>{if(p.chat_id===pubId)throw new TelegramError('sendMessage');}});
  await h.say(both);
  const d=h.state().draft;
  await h.click();
  assert.ok(h.state().pending);
  await h.click('publish',d);
  await h.say('/cancel');
  assert.equal(h.channel().length,1);
  assert.match(h.last().text,/check the channel/i);
  await h.say('/posted');
  assert.equal(h.state().pending,undefined);
  assert.equal(h.state().draft,undefined);
  assert.equal(h.state().published.length,1);
});
test('Unsent unlocks the draft with a new preview, not another automatic send',async()=>{
  const h=harness({sendMessage:p=>{if(p.chat_id===pubId)throw new TelegramError('sendMessage',502);}});
  await h.say(both);
  const d=h.state().draft;
  await h.click();
  await h.say('/unsent');
  assert.ok(findButton(h.last(),'publish'));
  await h.click('publish',d);
  assert.equal(h.channel().length,1);
});
test('An explicit Telegram rejection permits a deliberate retry',async()=>{
  let fail=true;
  const h=harness({sendMessage:p=>{if(p.chat_id===pubId && fail)throw new TelegramError('sendMessage',403);}});
  await h.say(both);
  await h.click();
  assert.match(h.last().text,/rejected/);
  assert.equal(h.state().pending,undefined);
  fail=false;
  await h.say('/preview');
  await h.click();
  assert.equal(h.state().published.length,1);
});
test('Numeric channels do not leak a private ID in public text',async()=>{
  const h=harness({},config({...env,CHANNEL_ID:String(pubId)}));
  await h.say(both); await h.click();
  assert.ok(!h.channel()[0].text.includes(String(pubId)));
  assert.doesNotMatch(h.channel()[0].text,/Follow/);
});
test('Webhook accepts authenticated private owner updates only',async()=>{
  const seen=[];
  const cloud={...env,GATEWAY:{getByName:n=>{
    assert.equal(n,cfg.scope);
    return {accept:u=>seen.push(u)};
  }}};
  const send=(data,token=env.WEBHOOK_SECRET)=>handleHook(new Request('https://fake.example/telegram',{
    method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':token},body:JSON.stringify(data)
  }),cloud);
  assert.equal((await send(message(both),'fake')).status,403);
  assert.equal((await send({})).status,200);
  assert.deepEqual(seen,[]);
  assert.equal((await send(message(both))).status,200);
  assert.equal(seen.length,1);
  assert.equal((await handleHook(new Request('https://fake.example/health'),cloud)).status,200);
  assert.equal((await handleHook(new Request('https://fake.example/health'),{})).status,503);
});
test('Bot API transport hides credentials, uses only Telegram and handles rate limits',async()=>{
  const api=telegram(cfg.token,async(url,options)=>{
    assert.equal(new URL(url).hostname,'api.telegram.org');
    assert.equal(options.redirect,'error');
    return Response.json({ok:false,error_code:429,parameters:{retry_after:20}});
  });
  await assert.rejects(api('getMe'),e=>e.retry===20 && e.rejected && !e.message.includes(cfg.token));
  await assert.rejects(telegram(cfg.token,async url=>{throw Error(url);})('getMe'),e=>!e.message.includes(cfg.token));
});
test('Setup checks channel permissions and rejects invalid IDs',async()=>{
  for(const bad of [{OWNER_ID:'0'},{CHANNEL_ID:'123'},{BOT_TOKEN:'abc'}])assert.throws(()=>config({...env,...bad}));
  function api(canPost){return async m=>({getChat:{id:pubId,type:'channel'},getChatMember:{can_post_messages:canPost},getMe:{id:9000}}[m]);}
  await assert.rejects(checkChannel(api(false),cfg.channel),/Allow/);
  assert.equal((await checkChannel(api(true),cfg.channel)).id,pubId);
});

for (const [name,source] of [
  ['@BestRandom',join],['Tuberg','https://t.me/tuberg_game?start=gw_100_sample'],
  ['MRKT','https://t.me/mrkt/app?startapp=123and123giveawayexample'],
  ['Fast Giveaways','https://t.me/FastGiveawaysBot?start=SyntheTic_example']
]){
  test(name+' accepts a single link, previews the artwork and posts after approval',async()=>{
    const h=harness();
    await h.say(source);
    const draft=h.last();
    assert.equal(draft.method,'sendPhoto');
    assert.ok(draft.caption.includes(name));
    assert.doesNotMatch(draft.caption,/Toy Bear|Chill Flame|Ends at/);
    assert.equal(draft.show_caption_above_media,true);
    assert.equal(h.channel().length,0);
    await h.click();
    const [post]=h.channel();
    assert.equal(post.method,'sendPhoto');
    assert.equal(post.photo,'box-image');
    assert.equal(post.reply_markup.inline_keyboard[0][0].url,source);
    assert.equal(post.reply_markup.inline_keyboard.length,1);
    assert.ok(post.caption.includes(name));
    assert.doesNotMatch(post.caption,/Private draft|Join link|Confirm|Using the gift box/);
  });
}
test('Photo upload uses a real PNG multipart form once. File IDs then use JSON.',async()=>{
  const bytes=await readFile(new URL('../src/gift-box.png',import.meta.url));
  assert.equal(bytes.readUInt32BE(0),0x89504e47);
  assert.ok(bytes.length<3*1024*1024);
  const seen=[];
  const api=telegram(cfg.token,async(url,o)=>{
    assert.match(url,/\/sendPhoto$/);
    seen.push(o);
    return Response.json({ok:true,result:{message_id:1}});
  },bytes);
  const payload={chat_id:456,caption:'Example',show_caption_above_media:true,reply_markup:{inline_keyboard:[]}};
  await api('sendPhoto',payload);
  const form=seen[0].body;
  assert.equal(form.get('photo').type,'image/png');
  assert.equal(form.get('photo').size,bytes.length);
  assert.equal(form.get('show_caption_above_media'),'true');
  assert.deepEqual(JSON.parse(form.get('reply_markup')),payload.reply_markup);
  await api('sendPhoto',{...payload,photo:'box-image'});
  assert.equal(JSON.parse(seen[1].body).photo,'box-image');
});
test('A very long source and large rule still produce a legal caption',async()=>{
  const h=harness();
  const source='https://t.me/mrkt/app?startapp=giveaway'+'x'.repeat(500);
  const handles=Array.from({length:8},(_,i)=>'@'+ 'A'.repeat(29)+i).join(' ');
  await h.say(source+'\nSubscribe: '+handles+'\nRules: '+'R'.repeat(220)+'\nEnd: 2027-12-20 21:00');
  assert.equal(h.last().method,'sendPhoto');
  assert.ok(h.last().caption.length<=1024);
  await h.click();
  assert.ok(h.channel()[0].caption.length<=1024);
});

test('Paid conditions in a follow-up invalidate any previous preview',async()=>{
  const h=harness();
  await h.say(join);
  const original=h.state().draft;
  await h.say('Ticket price: paid');
  assert.equal(h.state().draft,undefined);
  await h.click('publish',original);
  assert.equal(h.channel().length,0);
});
test('Owner can send an unlabelled gift name on the next line, then adjust dates',async()=>{
  const h=harness();
  await h.say(join+'\nToy Bear #11998\nStarted at: 2026-12-24 17:00\nEnds at: 2026-12-24 20:00',{forward_origin:{type:'channel'}});
  assert.equal(h.last().link_preview_options.url,gift);
  await h.say('Start: 2026-12-24 16:00 IST');
  assert.match(h.last().text,/Check the IST times/);
  await h.say('End: 2026-12-24 21:00 IST');
  assert.doesNotMatch(h.last().text,/Check the IST times/);
});
