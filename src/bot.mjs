import {displayTime, giftAnswer, InputError, parseMessage, readLink, RestrictedEntry, subscriptions, timedDraft, timeZones} from './parse.mjs';
import {importPost} from './import.mjs';
import {isOwner, TelegramError} from './telegram.mjs';

const help = [
  '🎁 <b>Free gift announcements</b>',
  'Paste one Tuberg, BestRandom, Fast Giveaways or MRKT giveaway link for an illustrated post. Add a Telegram gift link for the actual collectible card.',
  'Already have the announcement? Tap Edit → Paste or forward a post. Send the original message, its caption or a public post link. Forwarding can keep the hidden gift link.',
  'Review the prize, times, entry rules and destination. Publish only if joining is completely free and no payment, wallet or purchase is required.',
  '/edit · Edit manually or import a post\n/import · Paste or forward a post\n/timezone · UTC, MSK or IST\n/preview · Latest draft\n/new · Start over\n/cancel · Cancel the current step or draft',
  'Optional dates can be sent directly, e.g. <code>End: 2027-01-24 20:00 MSK</code>.'
].join('\n\n');

const uncertain = 'Telegram did not confirm delivery. Check the channel first. If the post is visible, send /posted. Only if it is missing, send /unsent to unlock the draft. Nothing will be sent automatically.';
const escape = str => String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const cb = (text,action,rev) => ({text,callback_data:action+'|'+rev});
const joinRow = d => [{text:'❄️ Join Giveaway',url:d.join.url}];
const zoneRow = (zone,rev) => Object.keys(timeZones).map(z=>cb((z===zone?'✓ ':'')+z,'zone:'+z,rev));
const textLength = html => html.replace(/<[^>]*>/g,'').replace(/&(amp|lt|gt|quot);/g,'x').length;

function blockReason(d, now) {
  if (!d.join) return 'Paste a giveaway link from Tuberg, BestRandom, Fast Giveaways or MRKT.';
  if (d.slug && !d.gift) return 'Check the gift link and use /preview.';
  if (d.needsZone) return 'Choose UTC, MSK or IST below for the time without a zone.';
  if (d.end && d.end <= now) return 'This deadline has passed. Check the original giveaway.';
  // Without a zone, only reject a date once it has passed even in UTC−12.
  if (d.endDay && now>=d.endDay+36*3600000) return 'This end date has passed. Check the original giveaway.';
  if (d.start && d.end && d.start >= d.end) return 'The deadline must be after the start time.';
  return '';
}

export function makePost(d,channel,now,photo) {
  const giftUrl = d.gift && 'https://t.me/nft/' + d.gift.name;
  const body = [
    '🎁 <b>Gift Giveaway in ' + escape(d.join.name) + '</b>',
    '#gift #giveaway #подарок #розыгрыш', '',
    d.gift ? '🏆 <b>Prize</b>: <a href="'+giftUrl+'">' + escape(d.gift.label) + '</a>'
           : d.giftText ? '🏆 <b>Prize</b>: '+escape(d.giftText) : 'See the original giveaway for the prize and rules.',
  ];
  if (d.quantity) body.push('<b>Quantity</b>: '+escape(d.quantity));
  if (d.start) body.push((!d.startZone || d.start>now ? '<b>Starts at</b>: ' : '<b>Started at</b>: ') + displayTime(d.start,d.startZone));
  if (d.end) body.push('<b>Ends at</b>: ' + displayTime(d.end,d.endZone));
  if (d.endDay) body.push('<b>End date</b>: '+displayTime(d.endDay,'UTC').split(',')[0]);
  if (d.subscribe?.length) body.push('<b>Join</b>: ' + d.subscribe.map(escape).join(', '));
  if (d.rules) body.push('<b>Requirements</b>' + (d.rules.includes('\n')?'\n• '+escape(d.rules).replaceAll('\n','\n• '):': '+escape(d.rules)));
  if (d.note) body.push('📌 <b>Important</b>: '+escape(d.note));
  body.push('', 'Free entry · No purchase required');
  if (channel.startsWith('@')) body.push('', '❤️ <b>Follow ' + escape(channel) + ' for free gifts</b>');
  const base = {chat_id:channel,parse_mode:'HTML',reply_markup:{inline_keyboard:[joinRow(d)]}};
  const text=body.join('\n');
  if (!giftUrl && textLength(text)<=1024) return {...base,caption:text,show_caption_above_media:true,photo};
  return {...base,text,link_preview_options:giftUrl
    ? {url:giftUrl,prefer_large_media:true,show_above_text:false}
    : {is_disabled:true}};
}

async function lookup(api,slug) {
  let item;
  try { item = await api('getUniqueGift',{name:slug}); }
  catch (e) {
    if (e instanceof TelegramError && e.code===400) throw new InputError('Telegram did not recognize that gift. Send its exact t.me/nft/ link.');
    throw new InputError('I could not check the gift with Telegram. Please send the gift again shortly.');
  }
  if (!item || item.name?.toLowerCase() !== slug.toLowerCase() || !item.base_name ||
      !Number.isSafeInteger(item.number) || String(item.number)!==slug.split('-').at(-1)) {
    throw new InputError('The returned gift did not match the link. Check the exact gift URL.');
  }
  if (item.is_burned) throw new InputError('Telegram lists that gift as unavailable. Check the announcement.');
  return {name:item.name,label:item.base_name+' #'+item.number};
}

function remember(s,key) {
  s.published = [...(s.published || []),key].slice(-100);
  delete s.pending;
  delete s.draft;
}

function combine(d,fields) {
  if (fields.join && d.join && fields.join.url !== d.join.url) {
    throw new InputError('This draft has a different Join link. Use /new before starting another giveaway.');
  }
  if (fields.slug || fields.giftText!==undefined) delete d.quantity;
  if (fields.end!==undefined) delete d.endDay;
  if (fields.endDay) { delete d.end; delete d.endZone; }
  if (fields.slug) {
    delete d.giftText;
    if (fields.slug !== d.slug) delete d.gift;
  } else if (fields.giftText !== undefined) {
    delete d.gift;
    delete d.slug;
  }
  Object.assign(d,fields);
  delete d.rev;
  delete d.previewId;
  return d;
}

export async function processUpdate(update, cfg, store, api, now=Date.now()) {
  if (!isOwner(update,cfg.owner)) return;
  const s = await store.read() || {};
  if (s.seen?.includes(update.update_id)) return;
  const save = async () => store.write(s);
  const tell = (text,keys) => api('sendMessage',{
    chat_id:cfg.owner, text, parse_mode:'HTML', link_preview_options:{is_disabled:true},
    ...(keys ? {reply_markup:{inline_keyboard:keys}} : {})
  });
  const q = update.callback_query;
  const text = update.message?.text?.trim() || '';
  const command = update.message?.forward_origin ? null : text.match(/^\/([a-z]+)(?:@\w+)?(?:\s+(.+))?$/i);
  const cmd = command?.[1].toLowerCase();
  const safeAnswer = text => api('answerCallbackQuery',{callback_query_id:q.id, ...(text ? {text} : {})}).catch(()=>{});
  const clean = d => d?.previewId && api('editMessageReplyMarkup',{
    chat_id:cfg.owner, message_id:d.previewId, reply_markup:{inline_keyboard:[]}
  }).catch(()=>{});

  function revised(fields) {
    const d=combine({...s.draft},fields);
    if (d.join) {
      const post=makePost(timedDraft(d,s.zone),cfg.channel,now,s.artworkId);
      if (post.text && textLength(post.text)>4096) throw new InputError('This would be too long for one post. Shorten the channel list, requirements or note and try again.');
    }
    return d;
  }

  async function preview() {
    const d=s.draft;
    if (!d) return tell('No active draft. Paste a giveaway link to get started.');
    if (d.join && s.published?.includes(d.join.key)) {
      delete s.draft;
      return tell('That giveaway link has already been published.');
    }
    if (d.slug && !d.gift) d.gift = await lookup(api,d.slug);
    const view=timedDraft(d,s.zone);
    const issue = blockReason(view,now);
    const rev = crypto.randomUUID().slice(0,18);
    const actions=[cb('✏️ Edit','edit',rev)];
    if (!d.start && !d.end) actions.push(cb('🕒 '+(s.zone || 'Time zone'),'zones',rev));
    actions.push(cb('✖ Cancel','cancel',rev));
    const controls=[actions];
    const notes = ['<b>Private draft → '+escape(cfg.channel)+'</b>'];
    if (d.join) notes.push('Join link · <code>'+escape(d.join.url)+'</code>');
    if (d.start || d.end) controls.unshift(zoneRow(s.zone,rev));
    if (d.subscribe?.some(c=>c.startsWith('https://'))) notes.push('⚠️ Everyone who sees the post can use the invite links.');
    if (d.beforeImport) {
      controls.push([cb('↩ Undo import','restore',rev)]);
      notes.push('📥 Imported · Check the details against the original post.');
      if (d.giftText && !d.gift) notes.push('Text prize only. Send the exact gift link if you want a collectible card.');
      if (d.endDay) notes.push('The source lists a date only. Check the closing time before publishing.');
      else if (d.note && !d.end) notes.push('No exact deadline was set. Check any timing in the note.');
      notes.push('Send <code>Rules:</code>, <code>Note:</code>, <code>Quantity:</code> or <code>End:</code> with a correction. Use a dash to clear it.');
    }
    if (d.skipped) notes.push('⚠️ Some details could not be imported. Check dates, links and rules before publishing.');
    let response;
    if (!d.join) {
      if (d.gift || d.giftText) notes.push('🏆 '+escape(d.gift?.label || d.giftText));
      notes.push('',issue);
      response=await tell(notes.join('\n'),controls);
    } else {
      const post = makePost(view,cfg.channel,now,s.artworkId);
      if (!d.gift && !d.giftText) notes.push('Want to edit? Tap Edit to import a post or enter the gift and channels. You can also paste a gift link.');
      if (!d.gift && post.text) notes.push('This list needs a text post to fit every channel.');
      if (issue) notes.push('⚠️ '+issue);
      else {
        notes.push('Check the link and rules. Confirm only if entry is free.');
        controls.unshift([cb('✅ Confirm free & publish','publish',rev)]);
      }
      post.chat_id=cfg.owner;
      post.reply_markup={inline_keyboard:[joinRow(d),...controls]};
      const header = notes.join('\n')+'\n\n';
      const field=post.text?'text':'caption';
      if (textLength(header+post[field])>(post.text?4096:1024)) await tell(header);
      else post[field]=header+post[field];
      if (post.text) {
        response=await api('sendMessage',post);
      } else {
        try { response=await api('sendPhoto',post); }
        catch (err) {
          if (err.code!==400 || !post.photo) throw err;
          delete post.photo;
          response=await api('sendPhoto',post);
        }
        s.artworkId=response.photo?.at(-1)?.file_id;
      }
    }
    d.rev = rev;
    d.previewId = response.message_id;
  }

  async function publish(d) {
    const view=timedDraft(d,s.zone);
    const issue = blockReason(view,now);
    if (issue) return tell(issue);
    if (s.published?.includes(d.join.key)) return tell('Already published.');
    // Pin the destination to its numeric ID and verify this is a channel.
    let target;
    try {
      target=await api('getChat',{chat_id:cfg.targetId ?? cfg.channel});
      if (cfg.targetId) {
        const owner=await api('getChatMember',{chat_id:cfg.targetId,user_id:cfg.owner});
        if (owner.status!=='creator' || target.id!==cfg.targetId ||
            (cfg.channel.startsWith('@') && ('@'+target.username).toLowerCase()!==cfg.channel.toLowerCase())) {
          return tell('The channel owner or username has changed. Reconnect the channel on the setup page. No post was sent.');
        }
      }
    } catch { return tell('I cannot verify the destination. Check my admin rights and reconnect the channel, then use /preview.'); }
    if (target.type !== 'channel') return tell('The destination must be a channel. No post was sent.');
    const payload = {...makePost(view,cfg.channel,now,s.artworkId),chat_id:target.id};
    s.pending=d.join.key;
    await save(); // A restarted process must not resend an unconfirmed channel post.
    let sent;
    try {
      sent = await api(payload.text?'sendMessage':'sendPhoto',payload);
      if (!Number.isSafeInteger(sent?.message_id)) throw new Error('No message ID');
    } catch (e) {
      if (!(e instanceof TelegramError && e.rejected)) return tell(uncertain);
      delete s.pending;
      await save();
      return tell(e.retry ? 'Telegram asked us to wait '+e.retry+' seconds. Use /preview later.'
                          : 'Telegram rejected the post. Check the channel admin permission to post messages, then use /preview.');
    }
    remember(s,d.join.key);
    await save();
    await clean(d);
    const link = target.username ? 'https://t.me/'+target.username+'/'+sent.message_id : null;
    return tell('✅ Published '+escape(d.gift?.label || d.giftText || d.join.name+' giveaway')+' in '+escape(cfg.channel)+'.',
      link ? [[{text:'View post ↗',url:link}]] : undefined);
  }

  // The two replies are staged separately from the draft until Join is complete.
  // Each prompt has its own callback revision, including when there is no draft.
  async function ask(step,changes={}) {
    const d=s.draft;
    const rev=crypto.randomUUID().slice(0,18);
    const buttons=[];
    let question;
    if (step==='zone') {
      question='<b>Time zone</b>\nCurrent setting · '+(s.zone || 'Keep the original zone')+
        '\nI’ll remember this for future drafts. If the original has no zone, I’ll use the one you choose without changing the clock time.';
      buttons.push(zoneRow(s.zone,rev),[cb('Keep original zone','zone:AUTO',rev)]);
    } else if (step==='import') {
      if (!d?.join) return tell('Paste the giveaway link first, then use /import.');
      question='📥 <b>Paste or forward a post</b>\nSend one original announcement with its caption, paste the text or send a public post link.\n\nForwarding can keep hidden gift links. I’ll keep your Join Giveaway button and show you a private preview.';
    } else {
      if (!d) return tell('Paste a giveaway link first, then tap Edit.');
      const gift=step==='gift';
      const current=gift ? d.gift?.label || d.giftText : d.subscribe?.join(', ');
      question=gift
        ? '🎁 <b>Gift</b>\nSend a name, gift link or quantity like <code>500NFTs</code> to edit manually.'+(d.join?' Have the original post? Use the import button below.':'')
        : '📢 <b>Join</b>\nSend all required channels together, separated by spaces, commas or new lines.\n<code>@GardenClub t.me/ExampleClub</code>\nPrivate invites you enter will be visible in the post.';
      if (current) question+='\n\nCurrent · '+escape(current);
      if (gift && d.join) buttons.push([cb('📥 Paste or forward a post','import',rev)]);
      const row=[cb(current?'Keep current':'Skip','skip',rev)];
      if (current || (gift && d.slug)) row.push(cb('Clear','clear',rev));
      buttons.push(row);
    }
    buttons.push([cb(step==='zone'?'Cancel':'Cancel edit','undo',rev)]);
    const [sent]=await Promise.all([tell(question,buttons),clean(s.prompt || d)]);
    s.prompt={step,changes,rev,previewId:sent.message_id};
  }

  async function refresh() {
    const oldId=(s.prompt || s.draft)?.previewId;
    delete s.prompt;
    await Promise.all([preview(),clean({previewId:oldId})]);
  }

  async function chooseZone(value) {
    const zone=value.toUpperCase();
    if (zone!=='AUTO' && !Object.hasOwn(timeZones,zone)) {
      return tell('Choose UTC, MSK or IST. Use /timezone auto to keep the original zone.');
    }
    if (zone==='AUTO') delete s.zone;
    else s.zone=zone;
    if (s.draft) return refresh();
    await clean(s.prompt);
    delete s.prompt;
    return tell(s.zone ? '✅ Saved '+s.zone+' for this channel.' : '✅ I’ll keep the original time zone.');
  }

  async function answerEdit(answer) {
    const {step,changes}=s.prompt;
    const skip=answer===null || /^skip$/i.test(answer);
    const clear=answer==='-' || (step==='join' && /^none$/i.test(answer));
    if (step==='gift') {
      const fields=skip?{}:clear?{giftText:''}:giftAnswer(answer);
      if (fields.slug) {
        const d=s.draft;
        fields.gift=fields.slug===d.slug && d.gift ? d.gift : await lookup(api,fields.slug);
      }
      return ask('join',fields);
    }
    if (!skip) changes.subscribe=clear ? [] : subscriptions(answer,true);
    s.draft=revised(changes);
    return refresh();
  }

  async function publicPost(post) {
    // Forward only the requested public message to the owner's own private chat.
    try {
      return await api('forwardMessage',{chat_id:cfg.owner,from_chat_id:post.from,
        message_id:post.id,disable_notification:true});
    } catch {
      throw new InputError('Telegram could not forward that post. Paste the announcement text or send the original message.');
    }
  }

  async function importAnnouncement() {
    const post=!update.message.forward_origin && readLink(text);
    const message=post?.kind==='post' ? await publicPost(post) : update.message;
    const fields=importPost(message);
    const original=s.draft;
    if (fields.join && fields.join.key!==original.join.key) {
      throw new InputError('This post links to a different giveaway. Send the matching post or use /cancel. Your original draft is unchanged.');
    }
    delete fields.join; // Only the event URL supplied by the owner may be published.
    if (fields.slug) fields.gift=fields.slug===original.slug && original.gift ? original.gift : await lookup(api,fields.slug);
    const next=revised({skipped:false,...fields});
    // Keep one undo point. Repeated imports must not grow the stored session.
    next.beforeImport={...original};
    delete next.beforeImport.beforeImport;
    s.draft=next;
    return refresh();
  }

  async function handle() {
    if (s.pending) {
      if (q) await safeAnswer('Check delivery first.');
      if (cmd==='posted') {
        remember(s,s.pending);
        await save();
        return tell('Marked as posted. No message was sent to the channel.');
      }
      if (cmd==='unsent') {
        delete s.pending;
        if (s.draft) delete s.draft.rev;
        await save();
        return preview();
      }
      return tell(uncertain);
    }
    if (q) {
      const [action,rev] = String(q.data).split('|');
      const d=s.draft;
      const active=s.prompt || d;
      if (!rev || rev!==active?.rev || q.message.message_id!==active.previewId) return safeAnswer('This button is out of date.');
      await safeAnswer();
      if (s.prompt && action==='undo') return refresh();
      if (s.prompt && s.prompt.step!=='zone') {
        if (s.prompt.step==='gift' && action==='import') return ask('import');
        if (s.prompt.step==='import') return;
        if (action==='skip' || action==='clear') return answerEdit(action==='skip'?null:'-');
        return;
      }
      if (action.startsWith('zone:')) return chooseZone(action.slice(5));
      if (s.prompt) return;
      if (action==='publish') return publish(d);
      if (action==='restore' && d.beforeImport) {
        const current=d.previewId;
        s.draft=d.beforeImport;
        s.draft.previewId=current;
        return refresh();
      }
      if (action==='edit') return ask('gift');
      if (action==='zones') return ask('zone');
      if (action==='cancel') {
        delete s.draft;
        await clean(d);
        return tell('Draft discarded.');
      }
      return;
    }
    if (cmd==='help' || cmd==='start') return tell(help);
    if (cmd==='preview' || (cmd==='cancel' && s.prompt)) return refresh();
    if (cmd==='edit') return ask('gift');
    if (cmd==='import') return ask('import');
    if (cmd==='timezone' || cmd==='tz') {
      if (s.prompt && s.prompt.step!=='zone') return tell('Finish the edit first, or use /cancel to go back.');
      return command[2] ? chooseZone(command[2]) : ask('zone');
    }
    if (cmd==='cancel' || cmd==='new') {
      const d=s.prompt || s.draft;
      delete s.prompt;
      delete s.draft;
      await clean(d);
      return tell(cmd==='new'?'Paste one free giveaway link or forward the announcement.':'Draft discarded.');
    }
    if (['gift','join'].includes(s.prompt?.step) && cmd==='skip') return answerEdit(null);
    if (cmd) return tell('Use /help to see all commands.');
    if (s.prompt) {
      if (s.prompt.step==='import' || (s.prompt.step==='gift' && s.draft.join &&
          (update.message.forward_origin || update.message.caption || text.includes('\n') || readLink(text)?.kind==='post'))) {
        return importAnnouncement();
      }
      if (!text || update.message.forward_origin) return tell('Please type or paste your reply directly, or use /cancel to go back.');
      if (s.prompt.step==='zone') return chooseZone(text);
      return answerEdit(text);
    }
    let fields = parseMessage(update.message);
    if (fields.post) fields = parseMessage(await publicPost(fields.post),true);
    if (!Object.keys(fields).some(k => k!=='skipped')) {
      return tell('Send a supported giveaway link or a Telegram gift link. Forwarded buttons can be missing. You can paste the Join URL separately. Use /help for details.');
    }
    if (!s.draft && !fields.join && !fields.slug && !fields.giftText) return tell('Start by sending the giveaway link or a Telegram gift.');
    const old = s.draft;
    s.draft = revised(fields);
    return Promise.all([preview(),clean(old)]);
  }
  try { await handle(); }
  catch (err) {
    if (!(err instanceof InputError)) throw err;
    if (err instanceof RestrictedEntry && s.draft) {
      const closed=s.prompt || s.draft;
      delete s.draft;
      delete s.prompt;
      await save();
      await clean(closed);
    }
    await tell(escape(err.message));
  }
  s.seen = [...(s.seen||[]),update.update_id].slice(-128);
  await save();
}

// A single serial queue for all owner updates, including rapid double taps.
export function serial(handler) {
  let tail = Promise.resolve();
  return (...args) => {
    const next = tail.then(()=>handler(...args));
    tail = next.catch(()=>{});
    return next;
  };
}
