import {displayTime, InputError, parseMessage, RestrictedEntry} from './parse.mjs';
import {isOwner, TelegramError} from './telegram.mjs';

const help = [
  '🎁 <b>Free gift announcements</b>',
  'Paste one Tuberg, BestRandom, Fast Giveaways or MRKT giveaway link for an illustrated post. Add a Telegram gift link for the actual collectible card.',
  'You can also forward a public announcement or send its public post link. I’ll try to read the visible fields and Telegram links.',
  'Review the prize, times, entry rules and destination. Publish only if joining is completely free and no payment, wallet or purchase is required.',
  '/preview · Latest draft\n/edit · Add or change details\n/new · Clear and start over\n/cancel · Discard'
].join('\n\n');

const editHelp = [
  '✏️ <b>Edit your draft</b>',
  'Send just the lines you want to change, or paste the new Telegram gift link. Times without a zone are read as IST.',
  '<pre>Gift: Toy Bear #11998\nStart: 2027-01-24 17:00 IST\nEnd: 2027-01-24 20:00 IST\nSubscribe: @GardenClub\nRules: React to the original post</pre>',
  'Use a dash to clear a detail, e.g. <code>End: -</code>. For a different giveaway, use /new first.'
].join('\n\n');

const uncertain = 'Telegram did not confirm delivery. Check the channel first. If the post is visible, send /posted. Only if it is missing, send /unsent to unlock the draft. Nothing will be sent automatically.';
const escape = str => String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const cb = (text,action,rev) => ({text,callback_data:action+'|'+rev});
const joinRow = d => [{text:'❄️ Join Giveaway',url:d.join.url}];

function blockReason(d, now) {
  if (!d.join) return 'Paste a giveaway link from Tuberg, BestRandom, Fast Giveaways or MRKT.';
  if (d.slug && !d.gift) return 'Check the gift link and use /preview.';
  if (d.end && d.end <= now) return 'This deadline has passed. Check the original giveaway.';
  if (d.start && d.end && d.start >= d.end) return 'The deadline must be after the start time.';
  return '';
}

export function makePost(d,channel,now,photo) {
  const giftUrl = d.gift && 'https://t.me/nft/' + d.gift.name;
  const body = [
    '🎁 <b>Gift Giveaway in ' + escape(d.join.name) + '</b>',
    '#gift #giveaway #подарок #розыгрыш', '',
    d.gift ? '🏆 <b>Prize</b>: <a href="'+giftUrl+'">' + escape(d.gift.label) + '</a>'
           : 'See the original giveaway for the prize and rules.',
  ];
  if (d.start) body.push((d.start>now ? '<b>Starts at</b>: ' : '<b>Started at</b>: ') + displayTime(d.start));
  if (d.end) body.push('<b>Ends at</b>: ' + displayTime(d.end));
  if (d.subscribe?.length) body.push('<b>Subscribe</b>: ' + d.subscribe.map(escape).join(', '));
  if (d.rules) body.push('<b>Requirements</b>: ' + escape(d.rules));
  body.push('', 'Free entry · No purchase required');
  if (channel.startsWith('@')) body.push('', '❤️ <b>Follow ' + escape(channel) + ' for free gifts</b>');
  const base = {chat_id:channel,parse_mode:'HTML',reply_markup:{inline_keyboard:[joinRow(d)]}};
  if (!giftUrl) return {...base,caption:body.join('\n'),show_caption_above_media:true,photo};
  return {...base,text:body.join('\n'),
    link_preview_options:{url:giftUrl,prefer_large_media:true,show_above_text:false}};
}

async function lookup(api,slug) {
  let item;
  try { item = await api('getUniqueGift',{name:slug}); }
  catch (e) {
    if (e instanceof TelegramError && e.code===400) throw new InputError('Telegram did not recognize that gift. Send its exact t.me/nft/ link.');
    throw new InputError('I could not check the gift with Telegram. Try /preview again shortly.');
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
  if (fields.slug && fields.slug !== d.slug) delete d.gift;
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
  const cmd = update.message?.text?.trim().match(/^\/([a-z]+)(?:@\w+)?$/i)?.[1]?.toLowerCase();
  const safeAnswer = text => api('answerCallbackQuery',{callback_query_id:q.id, ...(text ? {text} : {})}).catch(()=>{});
  const clean = d => d?.previewId && api('editMessageReplyMarkup',{
    chat_id:cfg.owner, message_id:d.previewId, reply_markup:{inline_keyboard:[]}
  }).catch(()=>{});

  async function preview() {
    const d=s.draft;
    if (!d) return tell('No active draft. Paste a giveaway link to get started.');
    if (d.join && s.published?.includes(d.join.key)) {
      delete s.draft;
      return tell('That giveaway link has already been published.');
    }
    if (d.slug && !d.gift) d.gift = await lookup(api,d.slug);
    const issue = blockReason(d,now);
    const rev = crypto.randomUUID().slice(0,18);
    const controls = [[cb('✏️ Edit','edit',rev),cb('✖ Cancel','cancel',rev)]];
    const notes = ['<b>Private draft → '+escape(cfg.channel)+'</b>'];
    if (d.join) notes.push('Join link · <code>'+escape(d.join.url)+'</code>');
    if (d.startAssumed || d.endAssumed) notes.push('⚠️ The source left out a time zone. Check the IST times.');
    if (d.skipped) notes.push('Check the original rules. Some details could not be imported.');
    let response;
    if (!d.join) {
      if (d.gift) notes.push('🏆 '+escape(d.gift.label));
      notes.push('',issue);
      response=await tell(notes.join('\n'),controls);
    } else {
      const post = makePost(d,cfg.channel,now,s.artworkId);
      if (!d.gift) notes.push('Using the gift box. For the actual card, forward the announcement or send its gift link.');
      if (issue) notes.push('⚠️ '+issue);
      else {
        notes.push('Check the link and rules. Confirm only if entry is free.');
        controls.unshift([cb('✅ Confirm free & publish','publish',rev)]);
      }
      post.chat_id=cfg.owner;
      post.reply_markup={inline_keyboard:[joinRow(d),...controls]};
      const header = notes.join('\n')+'\n\n';
      if (d.gift) {
        post.text=header+post.text;
        response=await api('sendMessage',post);
      } else {
        // Keep the caption below Telegram's 1024 character limit for long links.
        if ((header+post.caption).replace(/<[^>]*>/g,'').length>1024) {
          await tell(header);
          post.caption='<b>Private draft</b>\n\n'+post.caption;
        } else post.caption=header+post.caption;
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
    const issue = blockReason(d,now);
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
    const payload = {...makePost(d,cfg.channel,now,s.artworkId),chat_id:target.id};
    s.pending=d.join.key;
    await save(); // A restarted process must not resend an unconfirmed channel post.
    let sent;
    try {
      sent = await api(d.gift?'sendMessage':'sendPhoto',payload);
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
    return tell('✅ Published '+escape(d.gift?.label || d.join.name+' giveaway')+' in '+escape(cfg.channel)+'.',
      link ? [[{text:'View post ↗',url:link}]] : undefined);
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
      if (!rev || rev!==d?.rev || q.message.message_id!==d.previewId) return safeAnswer('Outdated draft. Use /preview.');
      await safeAnswer();
      if (action==='publish') return publish(d);
      if (action==='edit') return tell(editHelp);
      if (action==='cancel') {
        delete s.draft;
        await clean(d);
        return tell('Draft discarded.');
      }
      return;
    }
    if (cmd==='help' || cmd==='start') return tell(help);
    if (cmd==='preview') return preview();
    if (cmd==='edit') return tell(editHelp);
    if (cmd==='cancel' || cmd==='new') {
      const d=s.draft;
      delete s.draft;
      await clean(d);
      return tell(cmd==='new'?'Paste one free giveaway link or forward the announcement.':'Draft discarded.');
    }
    if (cmd) return tell('Use /help to see all commands.');
    let fields = parseMessage(update.message);
    if (fields.post) {
      // Telegram returns a Message, including any forwardable text, links and caption.
      // Only forward the requested public post to the owner's own private chat.
      let original;
      try {
        original = await api('forwardMessage',{chat_id:cfg.owner,from_chat_id:fields.post.from,
          message_id:fields.post.id,disable_notification:true});
      } catch {
        return tell('Telegram could not forward that post. Send the public giveaway and gift links directly.');
      }
      fields = parseMessage(original,true);
    }
    if (!Object.keys(fields).some(k => k!=='skipped')) {
      return tell('Send a supported giveaway link or a Telegram gift link. Forwarded buttons can be missing. You can paste the Join URL separately. Use /help for details.');
    }
    if (!s.draft && !fields.join && !fields.slug) return tell('Start by sending the giveaway link or a Telegram gift.');
    const old = s.draft;
    s.draft = combine({...old},fields);
    await clean(old);
    return preview();
  }
  try { await handle(); }
  catch (err) {
    if (!(err instanceof InputError)) throw err;
    if (err instanceof RestrictedEntry && s.draft) {
      const closed=s.draft;
      delete s.draft;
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
