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
    click:(action='publish',d=state.prompt || state.draft,user=from)=>run({update_id:++id,callback_query:{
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
  await h.say('/timezone IST');
  await h.say('Start: 2026-12-24 17:00\nEnd: 2026-12-24 20:00\nRules: Like & comment');
  await h.click('edit');
  assert.match(h.last().text,/<b>Gift<\/b>/);
  await h.click('skip');
  assert.match(h.last().text,/<b>Join<\/b>/);
  await h.say('@GardenClub');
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
  assert.match(h.last().text,/Choose UTC, MSK or IST/);
  assert.equal(findButton(h.last(),'publish'),undefined);
  await h.click('zone:MSK');
  assert.ok(findButton(h.last(),'publish'));
  assert.match(h.last().text,/8:00 PM MSK/);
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
  await h.say(both+'\nStart: 2026-12-24 21:00 UTC\nEnd: 2026-12-24 20:00 UTC');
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
  await h.say(source+'\nSubscribe: '+handles+'\nRules: '+'R'.repeat(220)+'\nEnd: 2027-12-20 21:00 MSK');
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
  assert.match(h.last().text,/Choose UTC, MSK or IST/);
  await h.say('End: 2026-12-24 21:00 IST');
  assert.doesNotMatch(h.last().text,/Choose UTC, MSK or IST/);
  assert.ok(findButton(h.last(),'publish'));
});

test('Edit takes exactly two replies, replaces a collectible and preserves the giveaway URL',async()=>{
  const h=harness();
  await h.say(both);
  const original=h.state().draft;
  await h.click('edit');
  const first=h.state().prompt;
  assert.match(h.last().text,/<b>Gift<\/b>/);
  await h.say('500NFTs');
  assert.match(h.last().text,/<b>Join<\/b>/);
  await h.click('publish',original);
  await h.click('skip',first);
  assert.equal(h.state().prompt.step,'join');
  await h.say('@GardenClub, https://t.me/ExampleClub\nBareClub @gardenclub');
  assert.match(h.last().caption,/500NFTs/);
  assert.match(h.last().caption,/@GardenClub, @ExampleClub, @BareClub/);
  assert.ok(findButton(h.last(),'publish'));
  assert.equal(h.state().prompt,undefined);
  assert.equal(h.state().draft.slug,undefined);
  assert.equal(h.state().draft.gift,undefined);
  assert.equal(h.channel().length,0);
  await h.click();
  const [post]=h.channel();
  assert.match(post.caption,/<b>Prize<\/b>: 500NFTs/);
  assert.match(post.caption,/<b>Join<\/b>: @GardenClub, @ExampleClub, @BareClub/);
  assert.doesNotMatch(post.caption,/Toy Bear|t\.me\/nft|Private draft/);
  assert.deepEqual(post.reply_markup.inline_keyboard,[[{text:'❄️ Join Giveaway',url:join}]]);
  assert.equal(h.calls.filter(c=>c.method==='getUniqueGift').length,1);
});

test('Editing can be canceled at either step and bad replies stay on the current step',async()=>{
  const h=harness();
  await h.say(both+'\nSubscribe: @OriginalClub');
  await h.say('/edit');
  await h.say('https://example.org/notagift');
  assert.equal(h.state().prompt.step,'gift');
  await h.say('/cancel');
  assert.equal(h.last().link_preview_options.url,gift);
  await h.click('edit');
  await h.say('Candy & Stars');
  await h.say('@ExampleClub https://example.org/abc');
  assert.match(h.last().text,/full list/);
  assert.equal(h.state().prompt.step,'join');
  await h.click('undo');
  assert.equal(h.last().link_preview_options.url,gift);
  assert.deepEqual(h.state().draft.subscribe,['@OriginalClub']);
  await h.click('edit');
  await h.say('Candy & Stars');
  await h.say('https://t.me/+PrivateDemoLink @ExampleClub');
  assert.match(h.last().caption,/Candy &amp; Stars/);
  assert.match(h.last().caption,/Everyone who sees/);
  await h.click('edit');
  await h.say(gift);
  await h.click('clear');
  assert.equal(h.last().link_preview_options.url,gift);
  assert.doesNotMatch(h.last().text,/PrivateDemoLink|ExampleClub|Candy/);
  await h.click('edit');
  await h.click('clear');
  await h.click('skip');
  assert.doesNotMatch(h.last().caption,/Toy Bear/);
  assert.equal(h.channel().length,0);
});

test('A long Join list stays complete even when it exceeds the photo caption limit',async()=>{
  const h=harness();
  const names=Array.from({length:70},(_,i)=>'@ExampleCommunity'+i);
  await h.say(join);
  await h.click('edit');
  await h.say('Toy Bear');
  await h.say(names.join('\n'));
  assert.equal(h.last().method,'sendMessage');
  assert.ok(findButton(h.last(),'publish'));
  await h.click();
  assert.ok(h.channel()[0].text.includes(names.join(', ')));
  assert.equal(h.calls.some(c=>c.method==='getUniqueGift'),false);
});

test('Paid conditions during either question close the draft and invalidate its buttons',async()=>{
  for(const step of ['gift','join']){
    const h=harness();
    await h.say(join);
    const old=h.state().draft;
    await h.click('edit');
    if(step==='join')await h.say('500NFTs');
    await h.say('Pay to enter');
    assert.equal(h.state().draft,undefined);
    assert.equal(h.state().prompt,undefined);
    await h.click('publish',old);
    assert.equal(h.channel().length,0);
  }
});

test('A labelled time keeps its original zone by default and can switch across midnight',async()=>{
  const h=harness();
  await h.say(join+'\nEnd: 2026-12-24 22:30 UTC');
  const original=h.state().draft;
  assert.match(h.last().caption,/24 Dec 2026, 10:30 PM UTC/);
  await h.click('zone:MSK');
  assert.match(h.last().caption,/25 Dec 2026, 1:30 AM MSK/);
  await h.click('zone:IST');
  assert.match(h.last().caption,/25 Dec 2026, 4:00 AM IST/);
  assert.equal(h.state().draft.end,original.end);
  await h.click('publish',original);
  assert.equal(h.channel().length,0);
  await h.click();
  assert.match(h.channel()[0].caption,/25 Dec 2026, 4:00 AM IST/);
  await h.say('t.me/tuberg_game?start=gw_sample\nEnd: 2026-12-24 19:00 MSK');
  assert.match(h.last().caption,/9:30 PM IST/);
  await h.say('/timezone auto');
  assert.equal(h.state().zone,undefined);
  assert.match(h.last().caption,/7:00 PM MSK/);
});

test('Unlabelled times wait for a choice, keep the clock reading and check the chosen deadline',async()=>{
  const h=harness();
  await h.say(both+'\nEnd: 2026-12-24 16:00');
  assert.match(h.last().text,/Choose UTC, MSK or IST/);
  assert.equal(findButton(h.last(),'publish'),undefined);
  await h.click('zone:IST');
  assert.match(h.last().text,/4:00 PM IST/);
  assert.match(h.last().text,/deadline has passed/);
  await h.click('zone:MSK');
  assert.match(h.last().text,/4:00 PM MSK/);
  assert.ok(findButton(h.last(),'publish'));
  h.setTime('2026-12-24T13:00:00Z');
  await h.click();
  assert.equal(h.channel().length,0);
  assert.match(h.last().text,/deadline has passed/);
});

test('The owner can save a zone before a draft, change it or go back without extra Edit questions',async()=>{
  const h=harness();
  await h.say('/timezone');
  for(const zone of ['UTC','MSK','IST'])assert.ok(findButton(h.last(),'zone:'+zone));
  await h.click('zone:UTC');
  assert.equal(h.state().zone,'UTC');
  await h.say(join);
  await h.click('zones');
  await h.click('undo');
  assert.equal(h.state().zone,'UTC');
  await h.say('/new');
  await h.say(join+'\nEnd: 2026-12-24 16:00');
  assert.match(h.last().caption,/4:00 PM UTC/);
  await h.say('/tz bad');
  assert.equal(h.state().zone,'UTC');
  await h.say('/tz msk');
  assert.match(h.last().caption,/4:00 PM MSK/);
  await h.click('edit');
  await h.say('500NFTs');
  await h.say('none');
  assert.match(h.last().caption,/4:00 PM MSK/);
  assert.equal(h.state().prompt,undefined);
  assert.ok(findButton(h.last(),'publish'));
});

test('Edit → import a forwarded caption → preview the exact collectible → approve once',async()=>{
  const source='https://t.me/tuberg_game?start=gw_100_example';
  const h=harness({getUniqueGift:({name})=>{
    assert.equal(name,'MoodPack-12345');
    return {name,base_name:'Mood Pack',number:12345};
  }});
  const caption='🥂1 место - Mood Pack\nУ С Л О В И Я\n☃️Подписка на @SampleGarden\n🩵Поставить реакции, нажать кнопку «участвую»\n☃️Итоги сегодня во второй половине дня!';
  await h.say(source);
  assert.match(h.last().caption,/Want to edit/);
  const old=h.state().draft;
  await h.click('edit');
  assert.ok(findButton(h.last(),'import'));
  await h.click('import');
  assert.match(h.last().text,/Paste or forward a post/);
  assert.equal(findButton(h.last(),'publish'),undefined);
  const prompt=h.state().prompt;
  await h.say(undefined,{
    caption,caption_entities:[{type:'text_link',url:'https://t.me/nft/MoodPack-12345',offset:caption.indexOf('Mood Pack'),length:9}],
    video:{file_id:'never-publish-the-original'},forward_origin:{type:'channel'},
    reply_markup:{inline_keyboard:[[{text:'Участвую!',url:source}]]}
  });
  assert.equal(h.state().prompt,undefined);
  assert.equal(h.last().link_preview_options.url,'https://t.me/nft/MoodPack-12345');
  assert.match(h.last().text,/Mood Pack #12345/);
  assert.match(h.last().text,/@SampleGarden/);
  assert.match(h.last().text,/No exact deadline/);
  assert.ok(findButton(h.last(),'restore'));
  assert.ok(findButton(h.last(),'publish'));
  assert.ok(!JSON.stringify(h.state()).includes('never-publish-the-original'));
  await h.click('publish',old);
  await h.click('undo',prompt);
  assert.equal(h.channel().length,0);
  await Promise.all([h.click(),h.click()]);
  assert.equal(h.channel().length,1);
  const [post]=h.channel();
  assert.match(post.text,/Mood Pack #12345/);
  assert.match(post.text,/<b>Join<\/b>: @SampleGarden/);
  assert.match(post.text,/Поставить реакции, нажать кнопку «участвую»/);
  assert.match(post.text,/Итоги сегодня во второй половине дня/);
  assert.doesNotMatch(post.text,/Ends at|Private draft|No exact deadline|Imported|Quantity|Check the/);
  assert.deepEqual(post.reply_markup.inline_keyboard,[[{text:'❄️ Join Giveaway',url:source}]]);
  assert.equal(h.calls.filter(x=>x.method==='getUniqueGift').length,1);
  assert.equal(h.state().draft,undefined);
});

test('Pasting an announcement keeps its deadline, allows corrections and supports undo',async()=>{
  const h=harness();
  await h.say('/tz MSK');
  await h.say(both+'\nSubscribe: @OldClub');
  await h.say('/import');
  await h.say('Prize: 500NFTs\nEnds: 24.12.2026 16:30 UTC\nRequirements:\n• Subscribe to @ExampleClub\n• React & reply\n• Tag a friend\nImportant: Claim within 48 hours');
  assert.match(h.last().caption,/500NFTs/);
  assert.match(h.last().caption,/7:30 PM MSK/);
  assert.match(h.last().caption,/React &amp; reply\n• Tag a friend/);
  assert.match(h.last().caption,/Claim within 48 hours/);
  assert.doesNotMatch(h.last().caption,/Toy Bear|OldClub/);
  const imported=h.state().draft;
  await h.say('Note: -\nRules: Like and reply\nEnd: 24-12-2026 19:00 MSK');
  assert.doesNotMatch(h.last().caption,/Claim within 48 hours|Tag a friend/);
  assert.match(h.last().caption,/Like and reply/);
  assert.match(h.last().caption,/7:00 PM MSK/);
  await h.click('restore');
  assert.equal(h.last().link_preview_options.url,gift);
  assert.match(h.last().text,/@OldClub/);
  assert.doesNotMatch(h.last().text,/500NFTs|Like and reply|Ends at/);
  assert.equal(findButton(h.last(),'restore'),undefined);
  await h.click('publish',imported);
  assert.equal(h.channel().length,0);
});

test('A failed import can be retried or cancelled and never changes the owner’s Join button',async()=>{
  const h=harness();
  await h.say(join+'\nGift: 10 NFTs');
  const draft=h.state().draft;
  await h.click('edit');
  await h.click('import');
  await h.say('Prize: Cartoon Bear\nhttps://t.me/bestrandom?start=lot_join1000_other');
  assert.match(h.last().text,/different giveaway/);
  assert.deepEqual(h.state().draft,draft);
  await h.say(undefined,{forward_origin:{type:'channel'},photo:[{file_id:'photo'}]});
  assert.match(h.last().text,/couldn’t find details/);
  await h.say('/new',{forward_origin:{type:'channel'}});
  assert.deepEqual(h.state().draft,draft);
  await h.say('Prize: Chill Flame #222');
  assert.match(h.last().text,/did not match/);
  assert.equal(h.state().prompt.step,'import');
  assert.deepEqual(h.state().draft,draft);
  await h.click('undo');
  assert.match(h.last().caption,/10 NFTs/);
  assert.equal(h.channel().length,0);
  await h.click('edit');
  await h.say('1 место - Mood Pack\nПодписка на @GardenClub',{forward_origin:{type:'channel'}});
  assert.match(h.last().caption,/Mood Pack/);
  assert.match(h.last().caption,/@GardenClub/);
  assert.equal(h.last().reply_markup.inline_keyboard[0][0].url,join);
});

test('A public post link in the import prompt is read privately and dates still block expired drafts',async()=>{
  const h=harness({forwardMessage:args=>{
    assert.deepEqual(args,{chat_id:cfg.owner,from_chat_id:'@ExampleClub',message_id:87,disable_notification:true});
    return {caption:'Prize: Toy Bear\nQuantity: 3\nDeadline: 24-12-2026 16:00\nJoin: @ExampleClub\nNote: One per person'};
  }});
  await h.say(join);
  await h.say('/import');
  await h.say('https://t.me/ExampleClub/87');
  assert.equal(findButton(h.last(),'publish'),undefined);
  await h.click('zone:IST');
  assert.match(h.last().caption,/deadline has passed/);
  await h.click('zone:UTC');
  assert.ok(findButton(h.last(),'publish'));
  await h.say('Quantity: 4');
  await h.click();
  assert.match(h.channel()[0].caption,/Quantity<\/b>: 4/);
  assert.match(h.channel()[0].caption,/4:00 PM UTC/);
  assert.match(h.channel()[0].caption,/One per person/);
  assert.equal(h.channel()[0].reply_markup.inline_keyboard[0][0].url,join);
});

test('The import path rejects restricted entries and never accepts another account’s input',async()=>{
  const h=harness();
  await h.say(join);
  const old=h.state().draft;
  await h.say('/import');
  await h.say('Prize: Toy Bear',{from:{id:321}});
  assert.equal(h.state().prompt.step,'import');
  assert.equal(h.state().draft.giftText,undefined);
  await h.say('Prize: Toy Bear\nRules: Pay to join',{forward_origin:{type:'channel'}});
  assert.equal(h.state().prompt,undefined);
  assert.equal(h.state().draft,undefined);
  await h.click('publish',old);
  assert.equal(h.channel().length,0);
});

test('Importing only an end date replaces a clock without guessing an hour',async()=>{
  const h=harness();
  await h.say(join+'\nEnd: 26-12-2026 16:45 UTC');
  await h.say('/import');
  await h.say('Prize: 500 NFTs\nEnd date: 31.12.2026');
  await h.say('/tz IST');
  assert.match(h.last().caption,/<b>End date<\/b>: 31 Dec 2026/);
  assert.doesNotMatch(h.last().caption,/Ends at|16:45|12:00 AM/);
  await h.say('End: -');
  assert.doesNotMatch(h.last().caption,/31 Dec 2026/);
  await h.say('/import');
  await h.say('End date: 18 December 2026');
  assert.match(h.last().caption,/end date has passed/);
  assert.equal(findButton(h.last(),'publish'),undefined);
});
