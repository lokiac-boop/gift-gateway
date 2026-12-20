import test from 'node:test';
import assert from 'node:assert/strict';
import {channelAddress,connectTelegram,liveConfig,sameSecret,setupKey,SetupError} from '../src/connect.mjs';

const env={BOT_TOKEN:'901:'+'x'.repeat(32),SETUP_KEY:'testing-'+crypto.randomUUID()};
const url='https://gift-gateway.example.workers.dev/telegram';

test('Public and private post links identify the correct channel',()=>{
  for(const raw of ['@ExampleClub','ExampleClub','https://t.me/ExampleClub/22','t.me/ExampleClub/']) {
    assert.equal(channelAddress(raw),'@ExampleClub');
  }
  assert.equal(channelAddress('https://t.me/c/1234567890/54'),-1001234567890);
  assert.equal(channelAddress('https://t.me/c/1234567890/54/987?single'),-1001234567890);
  assert.equal(channelAddress('-1001234567890'),-1001234567890);
  assert.equal(channelAddress('https://t.me/c/123/98'),-1000000000123);
});
test('Setup rejects invites, other sites and giveaway URLs as destinations',()=>{
  for (const raw of ['https://t.me/+Invite','t.me/joinchat/example','https://example.org/c/1234/5','https://t.me/tuberg_game?start=gw_1','https://t.me/c/0/1','-2000000000000','']) {
    assert.throws(()=>channelAddress(raw),SetupError);
  }
});
test('The bot token cannot double as the setup key',()=>{
  assert.throws(()=>setupKey({...env,SETUP_KEY:env.BOT_TOKEN}),SetupError);
  assert.throws(()=>setupKey({...env,SETUP_KEY:'short'}),SetupError);
  assert.ok(sameSecret(setupKey(env),env.SETUP_KEY));
  assert.ok(!sameSecret(setupKey(env),'x'.repeat(env.SETUP_KEY.length)));
  assert.ok(!sameSecret(undefined,undefined));
});
function fake() {
  const state={};
  const storage={get:k=>state[k],put:(k,v)=>{state[k]=structuredClone(v)}};
  const sent=[];
  const api=async(method,params)=>{
    sent.push(method);
    switch(method){
      case 'getMe':return {id:901,username:'GiftExampleBot',is_bot:true};
      case 'getChat':return {id:params.chat_id,type:'channel',title:'Example private channel'};
      case 'getChatMember':return {status:'administrator',can_post_messages:true};
      case 'getChatAdministrators':return [{status:'administrator',user:{id:123}},{status:'creator',user:{id:654}}];
      case 'getWebhookInfo':return {url:state.url||''};
      case 'setWebhook':state.url=params.url;return true;
      default:throw new Error('Unexpected API request');
    }
  };
  return {storage,state,sent,api};
}
test('Private channel onboarding pins the destination and its creator without sending messages',async()=>{
  const {storage,state,sent,api}=fake();
  const result=await connectTelegram(api,storage,env,{address:'https://t.me/c/1234567890/10',url});
  assert.equal(result.channel,'Private channel');
  const cfg=liveConfig(env,state.connection);
  assert.equal(cfg.owner,654);
  assert.equal(cfg.targetId,-1001234567890);
  assert.equal(cfg.channel,'-1001234567890');
  assert.equal(state.url,url);
  assert.ok(!sent.some(k=>k.startsWith('send')));
  assert.ok(!JSON.stringify(result).includes(state.connection.secret));
  assert.ok(!JSON.stringify(state).includes(env.BOT_TOKEN));
});
test('A different existing webhook is preserved',async()=>{
  const {storage,state,sent,api}=fake();
  state.url='https://old.example/hook';
  await assert.rejects(connectTelegram(api,storage,env,{address:'-1001234567890',url}),/another URL/);
  assert.ok(!sent.includes('setWebhook'));
  assert.equal(state.connection,undefined);
  assert.equal(state.url,'https://old.example/hook');
});
test('Failed registration creates no active connection',async()=>{
  const {storage,state,api}=fake();
  const reject=(m,p)=>m==='setWebhook'?false:api(m,p);
  await assert.rejects(connectTelegram(reject,storage,env,{address:'-1001234567890',url}),SetupError);
  assert.equal(state.connection,undefined);
});
