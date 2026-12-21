import test from 'node:test';
import assert from 'node:assert/strict';
import {readLink,parseMessage,giftSlug,timeValue,displayTime,InputError,timedDraft,giftAnswer,subscriptions} from '../src/parse.mjs';

// Synthetic IDs with the same URL shapes as the four supplied examples.
const cases = [
  ['Tuberg','https://t.me/tuberg_game?start=gw_1000_example'],
  ['@BestRandom','https://t.me/bestrandom?start=lot_join9000p0123456789abcdef0123456789abcdef_test'],
  ['Fast Giveaways','https://t.me/FastGiveawaysBot?start=ExampleXyZ012345678910'],
  ['MRKT','https://t.me/mrkt/app?startapp=111111and222giveaway0123456789abcdef0123456789abcdef']
];
for (const [name,url] of cases) {
  test(name+' preserves its exact Join URL',()=>{
    const {join}=parseMessage({text:url});
    assert.equal(join.name,name);
    assert.equal(join.url,url);
    assert.equal(parseMessage({text:url.substring(8)}).join.url,url);
  });
}

test('MRKT recognizes only the giveaway route and keeps the display mode',()=>{
  const url=cases[3][1]+'&mode=compact';
  assert.equal(readLink(url).url,url);
  assert.equal(readLink(url).key,readLink(cases[3][1]).key);
  assert.equal(readLink('https://t.me/mrkt/app?startapp=profile'),null);
});
test('Reject unapproved sources, private invites and lookalike domains',()=>{
  for (const text of [
    'https://bad.t.me/tuberg_game?start=gw_test', 'http://t.me/tuberg_game?start=gw_test',
    'https://t.me.fake.example/tuberg_game?start=gw_test','https://t.me@bad.example/tuberg_game?start=gw_test',
    'https://bad.example/t.me/tuberg_game?start=gw_test','https://t.me/+abc','https://t.me/c/12345/555',
    'https://t.me/other?start=gw_test', 'https://t.me/bestrandom?start=account',
    cases[0][1]+'&start=gw_other',cases[0][1]+'#after',cases[0][1]+'&url=abc',
    'https://t.me/nft/ToyBear-10%2Fa','https://t.me/nft/ToyBear-0',
  ]) assert.deepEqual(parseMessage({text}),{},text);
});
test('Multiple giveaways and multiple gifts require an explicit choice',()=>{
  assert.throws(()=>parseMessage({text:cases.map(([,url])=>url).join('\n')}),InputError);
  assert.throws(()=>parseMessage({text:'t.me/nft/ToyBear-1 t.me/nft/ToyBear-2'}),InputError);
});
test('Gift name and ID come from the visible gift, never from a provider ID',()=>{
  for (const [,text] of cases) assert.equal(parseMessage({text}).slug,undefined);
  assert.equal(giftSlug('Toy Bear #11998'),'ToyBear-11998');
  assert.equal(giftSlug('ChillFlame-169393'),'ChillFlame-169393');
  assert.equal(giftSlug('t.me/nft/ToyBear-11998'),'ToyBear-11998');
  assert.equal(giftSlug('Toy Bear'),null);
});
test('Forwarded caption, hidden gift link, inline Join button and private invite',()=>{
  const msg={caption:'Prize\nPrizes: Toy Bear #11998\nStarted at: 20-12-2026 21:10:54\nDue to: 20-12-2026 21:27:58\nSubscribe: https://t.me/+privateExample',
    forward_origin:{type:'channel'},caption_entities:[{type:'text_link',url:'https://t.me/nft/ToyBear-11998'}],
    reply_markup:{inline_keyboard:[[{text:'Join Giveaway',url:cases[1][1]}]]}};
  const r=parseMessage(msg);
  assert.equal(r.slug,'ToyBear-11998');
  assert.equal(r.join.name,'@BestRandom');
  assert.equal(r.skipped,true);
  assert.equal(r.startZone,null);
  assert.equal(r.endZone,null);
  assert.equal(r.subscribe,undefined);
  assert.ok(timedDraft(r).needsZone);
  const resolved=timedDraft(r,'IST');
  assert.equal(displayTime(resolved.end,resolved.endZone),'20 Dec 2026, 9:27:58 PM IST');
  assert.equal(JSON.stringify(r).includes('privateExample'),false);
});
test('Screenshot style prize, subscribe, date and hidden Join in an entity',()=>{
  const fields=parseMessage({text:'🎁 Gift Giveaway in MRKT🎁\n#gift #giveaway #подарок #розыгрыш\nPrize\nStarted at: 20-12-2026 20:55:12\nDue to: 21-12-2026 20:55:12\nSubscribe: @SampleClub\n\nPrizes: ChillFlame-169393',
    entities:[{type:'text_link',url:cases[3][1]}]},true);
  assert.equal(fields.join.name,'MRKT');
  assert.equal(fields.slug,'ChillFlame-169393');
  assert.equal(fields.end-fields.start,86400000);
  assert.deepEqual(fields.subscribe,['@SampleClub']);
});
test('Russian labels and Telegram gift link preview metadata',()=>{
  const out=parseMessage({text:'🎁 Приз: Toy Bear #11998\nОкончание: 2028-02-29 20:00 UTC\nПодписаться: @SampleClub',
    link_preview_options:{url:'https://t.me/nft/ToyBear-11998'}},true);
  assert.equal(out.slug,'ToyBear-11998');
  assert.equal(displayTime(out.end,out.endZone),'29 Feb 2028, 8:00 PM UTC');
  assert.equal(displayTime(out.end,'IST'),'1 Mar 2028, 1:30 AM IST');
  assert.deepEqual(out.subscribe,['@SampleClub']);
});
test('Time zones, leap dates and missing seconds',()=>{
  assert.equal(timeValue('2027-01-24 20:00','IST'),timeValue('24-01-2027 14:30 UTC'));
  assert.equal(timeValue('2027-01-24 20:00 IST'),timeValue('2027-01-24T14:30:00Z'));
  assert.equal(displayTime(timeValue('2027-01-24 20:00 +03:00'),'IST'),'24 Jan 2027, 10:30 PM IST');
  for(const val of ['2027-02-29 10:00','2027-12-32 10:00','2027-01-01 24:01','2027-01-01 15:60','2027-01-01 10:00 +15:00','tomorrow']) {
    assert.throws(()=>timeValue(val),InputError);
  }
});
test('Do not relay paid or wallet-gated announcements',()=>{
  for (const txt of ['Entry fee: $5','💸 Ticket price: 1','Билет: платный вход','Deposit required','Connect your wallet','18+']) {
    assert.throws(()=>parseMessage({text:cases[0][1]+'\n'+txt}),InputError);
  }
  assert.equal(parseMessage({text:cases[0][1]+'\nTicket price: FREE'}).join.name,'Tuberg');
});
test('Only owner-entered plain text rules and public subscription names',()=>{
  assert.throws(()=>parseMessage({text:'Rules: <b>fake</b>'}),InputError);
  assert.throws(()=>parseMessage({text:'Subscribe: https://t.me/+test'}),InputError);
  assert.equal(parseMessage({text:'Rules: Go to https://example.com'},true).rules,undefined);
  assert.deepEqual(parseMessage({text:'Subscribe: @GardenClub, t.me/ExampleClub'}).subscribe,['@GardenClub','@ExampleClub']);
});

test('Gift accepts names, quantities or specific collectibles',()=>{
  assert.deepEqual(giftAnswer(' Toy Bear '),{giftText:'Toy Bear'});
  assert.deepEqual(giftAnswer('500NFTs'),{giftText:'500NFTs'});
  assert.deepEqual(giftAnswer('Chill Flame #169393'),{slug:'ChillFlame-169393'});
  assert.deepEqual(giftAnswer('t.me/nft/ToyBear-11998'),{slug:'ToyBear-11998'});
  assert.deepEqual(parseMessage({text:'Gift: 500NFTs'}),{giftText:'500NFTs'});
  for (const bad of ['','<b>Gift</b>','fake.example','https://t.me/another','@Somebody','A\nB','x'.repeat(161),'9000:'+'x'.repeat(32)]) {
    assert.throws(()=>giftAnswer(bad),InputError);
  }
});

test('Join normalizes handles, preserves invite case and rejects unrelated destinations',()=>{
  const fields=parseMessage({text:'Join: '+cases[0][1]+'\nJoin: @ExampleClub'});
  assert.equal(fields.join.url,cases[0][1]);
  assert.deepEqual(fields.subscribe,['@ExampleClub']);
  assert.deepEqual(subscriptions('GardenClub @gardenclub, t.me/NextClub\nhttps://telegram.me/joinchat/ABCDefgH t.me/+ABCDefgH',true),
    ['@GardenClub','@NextClub','https://t.me/+ABCDefgH']);
  assert.throws(()=>subscriptions('t.me/+PrivateDemoLink'),InputError);
  for(const bad of ['https://t.me/+12345678901','https://t.me/Club/87','https://t.me/nft/ToyBear-11998',
    't.me/ExampleClub?start=anything','https://bad.example/Club','https://t.me@bad.example/Club',cases[0][1],'@login','@Name!']){
    assert.throws(()=>subscriptions(bad,true),InputError,bad);
  }
});

test('Explicit and inferred source zones stay distinct, even with mixed dates and legacy drafts',()=>{
  const fields=parseMessage({text:'Start: 2027-01-24 12:00 МСК\nEnd: 2027-01-24 16:00'});
  assert.equal(fields.startZone,'MSK');
  assert.equal(fields.endZone,null);
  const view=timedDraft(fields,'UTC');
  assert.equal(displayTime(view.start,view.startZone),'24 Jan 2027, 9:00 AM UTC');
  assert.equal(displayTime(view.end,view.endZone),'24 Jan 2027, 4:00 PM UTC');
  const legacy=timedDraft({end:fields.start},'MSK');
  assert.equal(legacy.end,fields.start);
  assert.equal(displayTime(legacy.end,legacy.endZone),'24 Jan 2027, 12:00 PM MSK');
  assert.throws(()=>timeValue('2027-01-24 20:00'),InputError);
  assert.throws(()=>timeValue('2027-01-24 20:00 +14:01'),InputError);
  assert.throws(()=>timeValue('2027-01-24 20:00 -01:60'),InputError);
  const numeric=parseMessage({text:'End: 2027-01-24 20:45 -0200'});
  assert.equal(displayTime(numeric.end,numeric.endZone),'24 Jan 2027, 8:45 PM -02:00');
});
