import test from 'node:test';
import assert from 'node:assert/strict';
import {importPost} from '../src/import.mjs';
import {InputError, RestrictedEntry, timedDraft, displayTime} from '../src/parse.mjs';

const gift='https://t.me/nft/MoodPack-12345';
const hidden=(text,label,url)=>({type:'text_link',offset:text.indexOf(label),length:label.length,url});
const caption=[
  '   ❄️ Ф А С Т  Н А  Н Ф Т', '✨ 🥂1 место - Mood Pack', 'У С Л О В И Я',
  '✨ ☃️Подписка на @SampleGarden', '✨ 🩵Поставить реакции, нажать кнопку «участвую»',
  '✨ ☃️Итоги сегодня во второй половине дня!'
].join('\n\n');

test('Russian video caption with a linked gift, a channel and an imprecise results note',()=>{
  const fields=importPost({caption,caption_entities:[hidden(caption,'Mood Pack',gift)],
    forward_origin:{type:'channel'}, video:{file_id:'unused'}});
  assert.deepEqual(fields,{
    slug:'MoodPack-12345',subscribe:['@SampleGarden'],
    rules:'Поставить реакции, нажать кнопку «участвую»',
    note:'Итоги сегодня во второй половине дня!'
  });
  const paste=importPost({text:caption});
  assert.equal(paste.giftText,'Mood Pack');
  assert.equal(paste.slug,undefined);
  assert.equal(paste.quantity,undefined);
  assert.equal(paste.end,undefined);
});

test('Hidden channel links map to the right lines after emoji and skip promotion',()=>{
  const text='  🎁 Prize: Mood Pack\n📢 Join our club and friends\nReact to this post\n❤️ Follow @OurFeed for free gifts\nSponsor: @Advertiser';
  const entities=[hidden(text,'our club','https://t.me/FirstClub'),hidden(text,'friends','https://t.me/SecondClub'),hidden(text,'Mood Pack',gift)];
  const out=importPost({text,entities,reply_markup:{inline_keyboard:[
    [{text:'Subscribe',url:'https://t.me/firstclub'}],[{text:'💌 Subscribe to news',url:'https://t.me/ThirdClub'}],
    [{text:'Visit sponsor',url:'https://t.me/IgnoreMe'}]
  ]}});
  assert.deepEqual(out.subscribe,['@FirstClub','@SecondClub','@ThirdClub']);
  assert.equal(out.slug,'MoodPack-12345');
  assert.equal(out.rules,'React to this post');
  assert.doesNotMatch(JSON.stringify(out),/OurFeed|Advertiser|IgnoreMe/);
});

test('English copy, quantity, inline subscription and a date in the original zone',()=>{
  const out=importPost({text:'Prize: 500NFTs\nEnds on 24 Dec 2026 at 8:30 PM MSK\nRequirements:\n1. Subscribe to t.me/GardenClub & @SecondClub and react to this post\n2. Tag two friends\nImportant: Claim within 24 hours.'});
  assert.equal(out.giftText,'500NFTs');
  assert.equal(out.quantity,undefined);
  assert.deepEqual(out.subscribe,['@GardenClub','@SecondClub']);
  assert.equal(out.rules,'react to this post\nTag two friends');
  assert.equal(out.note,'Claim within 24 hours.');
  assert.equal(out.endZone,'MSK');
  assert.equal(out.end,Date.parse('2026-12-24T17:30:00Z'));
  assert.equal(displayTime(out.end,timedDraft(out,'IST').endZone),'24 Dec 2026, 11:00 PM IST');
});

test('Explicit gift quantity and Russian formats use the same clock settings as a manual draft',()=>{
  const out=importPost({text:'🎁 Приз: Mood Pack #12345\nКоличество подарков: 7\nОкончание: 25.12.2026 в 14:30 (МСК)\nУсловия:\nПодписаться на @ExampleClub\nПоставить реакцию\nВажно: Победителям ответить за сутки'});
  assert.equal(out.quantity,'7');
  assert.equal(out.slug,'MoodPack-12345');
  assert.equal(out.endZone,'MSK');
  assert.equal(out.end,Date.parse('2026-12-25T11:30:00Z'));
  assert.deepEqual(out.subscribe,['@ExampleClub']);
  assert.equal(out.rules,'Поставить реакцию');
  assert.equal(out.note,'Победителям ответить за сутки');
  const other=importPost({text:'1st place — 3 × Toy Bear\nДо 25 декабря 2026 в 20:00'});
  assert.equal(other.giftText,'Toy Bear');
  assert.equal(other.quantity,'3');
  assert.ok(timedDraft(other).needsZone);
  assert.equal(timedDraft(other,'MSK').end,Date.parse('2026-12-25T17:00:00Z'));
});

test('Pasted gift counts do not require a link. Date-only information stays readable.',()=>{
  assert.equal(importPost({text:'🎉 Giving away 500 NFTs!'}).giftText,'500 NFTs');
  const partial=importPost({text:'Разыгрываем 10 подарков!\nДедлайн: 31.12.2026\nВнимание!\nБудьте на связи'});
  assert.equal(partial.giftText,'10 подарков');
  assert.equal(partial.end,undefined);
  assert.equal(partial.endDay,Date.UTC(2026,11,31));
  assert.equal(partial.note,'Будьте на связи');
  assert.equal(importPost({text:'🏆 Prize: Toy Bear\nEnd: 2027-02-29 22:20 UTC'}).end,undefined);
});

test('Skip private invites, outside links, account secrets and unsafe text in imported fields',()=>{
  const text='Prize: Toy Bear\nRequirements:\nSubscribe to https://t.me/+PrivateLinkSample\nJoin this group\nVisit https://bad.example\nReact & comment\nImportant: <b>Do this</b>\nNote: use login code 12345\nContact @SomeOtherAccount';
  const out=importPost({text,entities:[hidden(text,'this group','https://t.me/+AnOtherPrivateLink')]});
  assert.equal(out.giftText,'Toy Bear');
  assert.equal(out.subscribe,undefined);
  assert.equal(out.rules,'React & comment');
  assert.equal(out.skipped,true);
  assert.doesNotMatch(JSON.stringify(out),/PrivateLink|SomeOtherAccount|bad\.example|<b>|12345/);
});

test('No fabricated prize for an image, an unrelated post or an ambiguous list',()=>{
  for (const msg of [{photo:[{file_id:'unused'}]},{text:'Hello there!'},{text:gift+'\nhttps://t.me/nft/ToyBear-11998'},
    {text:'https://t.me/tuberg_game?start=gw_demo\nhttps://t.me/tuberg_game?start=gw_second'}]){
    assert.throws(()=>importPost(msg),InputError);
  }
});
test('Payment and wallet requirements trigger the existing free-entry guard before extraction',()=>{
  for (const line of ['Buy a ticket','Условие: подключите кошелёк','Deposit required','Цена билета: 100 ₽']) {
    assert.throws(()=>importPost({caption:'Prize: Toy Bear\n'+line}),RestrictedEntry);
  }
  assert.throws(()=>importPost({text:'Prize: Toy Bear',reply_markup:{inline_keyboard:[[{text:'Connect your wallet'}]]}}),RestrictedEntry);
});

test('The contact is not a required channel, and a requested reaction keeps its emoji',()=>{
  const {subscribe,rules,end}=importPost({text:'Requirements: React with 🔥 and subscribe to @GiftPal\nFor help message @ContactPerson\nGiveaway ends: 24 December 2026, 9 PM MSK'});
  assert.deepEqual(subscribe,['@GiftPal']);
  assert.equal(rules,'React with 🔥');
  assert.equal(end,Date.parse('2026-12-24T18:00:00Z'));
  assert.throws(()=>importPost({text:'Ends: 25 Dec 2026 10:00 UTC\nDeadline: 25 Dec 2026 12:00 UTC'}),/conflicting dates/);
});
