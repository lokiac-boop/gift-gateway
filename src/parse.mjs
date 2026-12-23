// Only the documented Telegram URL shapes used by these four free-giveaway sources.
// No payload is executed, sent to a provider, decoded as a prize, or written to a log.
export class InputError extends Error {}
export class RestrictedEntry extends InputError {}
const sources = {
  tuberg_game:      ['Tuberg',          'start',    /^gw_[A-Za-z0-9_-]+$/i],
  bestrandom:       ['@BestRandom',      'start',    /^lot_join[A-Za-z0-9_-]+$/i],
  fastgiveawaysbot: ['Fast Giveaways',  'start',    /^[A-Za-z0-9_-]+$/],
  'mrkt/app':       ['MRKT',            'startapp', /^[A-Za-z0-9_-]*giveaway[A-Za-z0-9_-]+$/i],
};
const slugPattern = /^[a-zA-Z][a-zA-Z0-9]{0,70}-[1-9]\d{0,11}$/;
const handle = /^@[A-Za-z][A-Za-z0-9_]{2,31}$/;
const linkPattern = /(?<![\w.@/:\\%-])(?:https:\/\/)?(?:t\.me|telegram\.me)\/[^\s<>"'`]+/giu;
const trimUrl = s => s.replace(/[.,!?\])}…。，]+$/u, '');

export function replaceTelegramLinks(text,replace) {
  return text.replace(linkPattern,raw=>replace(readLink(trimUrl(raw))));
}

export function readLink(raw) {
  if (typeof raw !== 'string' || raw.length > 900) return null;
  const url = raw.replace(/^(?=(?:t\.me|telegram\.me)\/)/i, 'https://');
  if (!/^https:\/\/(?:t\.me|telegram\.me)\/[A-Za-z0-9_/+-]+(?:\?[A-Za-z0-9_=&-]+)?$/i.test(url)) return null;
  const u = new URL(url);
  const path = u.pathname.slice(1).replace(/\/$/, '');
  const key = path.toLowerCase();
  if (Object.hasOwn(sources, key)) {
    const [name, param, valid] = sources[key];
    const p = u.searchParams;
    const id = p.get(param);
    if (!id || p.getAll(param).length !== 1 || id.length > (param === 'start' ? 64 : 512) || !valid.test(id)) return null;
    for (const k of p.keys()) {
      if (k === param) continue;
      if (param !== 'startapp' || k !== 'mode' || p.getAll(k).length !== 1 || !['compact','fullscreen'].includes(p.get(k))) return null;
    }
    return {kind: 'join', name, url, key: key + '?' + id};
  }
  if (u.search) return null;
  const gift = path.match(/^nft\/([^/]+)$/i)?.[1];
  if (gift && slugPattern.test(gift)) return {kind:'gift', slug:gift};
  const post = path.match(/^(?:s\/)?([a-zA-Z][a-zA-Z0-9_]{2,31})\/([1-9]\d{0,9})$/);
  if (post && !/^(?:nft|share|login|proxy|addstickers|invoice|joinchat)$/i.test(post[1])) {
    return {kind:'post', from:'@' + post[1], id:Number(post[2])};
  }
  if (handle.test('@' + path)) return {kind:'channel', value:'@' + path};
  return null;
}

export function giftSlug(s) {
  const parsed = readLink(s);
  if (parsed?.kind === 'gift') return parsed.slug;
  if (slugPattern.test(s)) return s;
  const match = s.match(/^([a-zA-Z][a-zA-Z0-9 '’.-]{0,70}?)\s*#\s*([1-9]\d{0,11})$/);
  if (!match) return null;
  const name = match[1].trim().split(/\s+/).map(x => x[0].toUpperCase() + x.slice(1)).join('').replace(/[^a-zA-Z0-9]/g,'');
  return name + '-' + match[2];
}

export const timeZones = Object.freeze({UTC:0, MSK:180, IST:330});

function zoneMinutes(zone) {
  if (Object.hasOwn(timeZones,zone)) return timeZones[zone];
  const offset=zone?.match(/^([+-])(\d{2}):(\d{2})$/);
  const minutes=Number(offset?.[3]);
  const total=Number(offset?.[2])*60+minutes;
  if (!offset || minutes>59 || total>840) {
    throw new InputError('Check the time zone. Use UTC, MSK, IST or an offset like +03:00.');
  }
  return offset[1]==='-' ? -total : total;
}

export function parseTime(s) {
  const m = s.match(/^(\d{4}|\d{2})[-./](\d{2})[-./](\d{2}|\d{4})[T, ]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(IST|MSK|МСК|Z|UTC|[+-]\d{2}:?\d{2})?$/iu);
  if (!m || m[1].length === m[3].length) throw new InputError('Use 2027-01-24 20:00 with UTC, MSK or IST.');
  const [y,mo,d] = (m[1].length === 4 ? [m[1],m[2],m[3]] : [m[3],m[2],m[1]]).map(Number);
  const [h,mi,sec] = [m[4],m[5],m[6] || 0].map(Number);
  const wall = Date.UTC(y,mo-1,d,h,mi,sec);
  if (y<2000 || mo<1 || mo>12 || d<1 || new Date(wall).getUTCDate()!==d || h>23 || mi>59 || sec>59) {
    throw new InputError('Check the date, time and time zone.');
  }
  const raw = m[7]?.toUpperCase();
  const zone = raw==='Z' ? 'UTC' : raw==='МСК' ? 'MSK' : raw?.replace(/^([+-]\d{2})(\d{2})$/,'$1:$2') || null;
  // Without a source zone, store the original clock reading until the owner chooses.
  return {ms:zone ? wall-zoneMinutes(zone)*60000 : wall,zone};
}

export function timeValue(s,preferred) {
  const {ms,zone}=parseTime(s);
  if (zone) return ms;
  if (!preferred) throw new InputError('Choose a time zone with /timezone.');
  return ms-zoneMinutes(preferred)*60000;
}

// Resolve both preview and publication from the original fields. Switching
// between zones never compounds offsets or alters a known instant.
export function timedDraft(draft,preferred) {
  const result={...draft};
  for (const k of ['start','end']) {
    if (!draft[k]) continue;
    const zoneKey=k+'Zone';
    // Earlier versions stored absolute timestamps and displayed them in IST.
    const source=Object.hasOwn(draft,zoneKey) ? draft[zoneKey] : 'IST';
    result[zoneKey]=preferred || source;
    if (!source && preferred) result[k]-=zoneMinutes(preferred)*60000;
    if (!result[zoneKey]) result.needsZone=true;
  }
  return result;
}

export function displayTime(ms,zone) {
  const t = new Date(ms + (zone ? zoneMinutes(zone)*60000 : 0));
  const mon = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[t.getUTCMonth()];
  const h = t.getUTCHours();
  const two = n => String(n).padStart(2,'0');
  const sec = t.getUTCSeconds() ? ':'+two(t.getUTCSeconds()) : '';
  return `${t.getUTCDate()} ${mon} ${t.getUTCFullYear()}, ${h%12 || 12}:${two(t.getUTCMinutes())}${sec} ${h<12?'AM':'PM'}${zone?' '+zone:''}`;
}

export function subscriptions(value,manual=false) {
  rejectPaid(value);
  const values = value.split(/[\s,;،，]+/u).filter(Boolean);
  if (!values.length) throw new InputError('Send channels together, e.g. @GardenClub t.me/ExampleClub.');
  const channels=new Map();
  for (const v of values) {
    const link=readLink(v);
    let channel=handle.test(v) ? v : link?.kind==='channel' ? link.value : null;
    if (manual && !channel && handle.test('@'+v)) channel='@'+v;
    if (channel && !/^@(nft|share|login|proxy|addstickers|invoice|joinchat|socks|boost|giftcode|addlist|addemoji|confirmphone|setlanguage)$/i.test(channel)) {
      if (!channels.has(channel.toLowerCase())) channels.set(channel.toLowerCase(),channel);
      continue;
    }
    // Only accept private invites in the owner's explicit Join reply. Never
    // extract one automatically from a forwarded message or a pasted block.
    const invite=manual && v.match(/^(?:https:\/\/)?(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([a-z0-9_-]{8,128})\/?$/i);
    if (invite && !/^\d+$/.test(invite[1])) {
      channels.set('+'+invite[1],'https://t.me/+'+invite[1]);
      continue;
    }
    throw new InputError(manual ? 'Send only channel usernames or Telegram channel links. Try again with the full list.' : 'Use public @channel names for Subscribe. Private invite links stay private.');
  }
  const list=[...channels.values()];
  if (list.join(', ').length>3000) throw new InputError('The list is too long for one post. Shorten it and send the full list again.');
  return list;
}

export function giftAnswer(value) {
  const text=value.trim();
  rejectPaid(text);
  const slug=giftSlug(text);
  if (slug) return {slug};
  if (!text || text.length>160 || /[<>\/\\@\p{Cc}]|\S\.\p{L}{2,}|\d+:[a-z0-9_-]{20,}|[\u202a-\u202e\u2066-\u2069]/iu.test(text)) {
    throw new InputError('Send a short gift name, a quantity like 500NFTs, or a t.me/nft/ link.');
  }
  return {giftText:text};
}

// Reject explicit paid-entry language. A text filter cannot verify the rules behind a link.
function rejectPaid(text) {
  const remaining = text.normalize('NFKC').toLowerCase()
    .replace(/\b(?:ticket price|entry fee|admission|price per ticket)\s*[:=–-]?\s*free\b|(?:цена|стоимость) билета\s*[:=–-]?\s*бесплатно/gu,'')
    .replace(/\bno (?:purchase|payment|deposit|entry fee) (?:needed|required)\b/g,'');
  if (/\b(?:ticket price|price per ticket|buy (?:a )?tickets?|entry (?:fee|cost|price)|paid entry|wager|betting|casino|deposit|pay to (?:join|enter)|purchase required|connect (?:your )?wallet|stake required|18\+)(?!\w)|(?:цена|стоимость) билета|(?:платный|платное) (?:вход|участие)|купить билет|взнос|депозит|подключ\p{L}* (?:свой )?кошел[её]к|казино|\d+(?:[.,]\d+)?\s*(?:TON|USDT|XTR|stars?\b|₽|\$|₹)(?!\w)/iu.test(remaining)) {
    throw new RestrictedEntry('Only free community gifts are supported. This text mentions a fee, payment or restricted activity. Any open draft has been closed.');
  }
}

// Keep offsets relative to the exact original text, including leading emoji.
export function messageLinks(msg) {
  const text = msg.text ?? msg.caption ?? '';
  const entities = msg.text != null ? msg.entities || [] : msg.caption_entities || [];
  const buttons = msg.reply_markup?.inline_keyboard?.flat() || [];
  rejectPaid([text,...buttons.map(b=>b.text)].join('\n'));
  const urls = [
    ...[...text.matchAll(linkPattern)].map(m => trimUrl(m[0])),
    ...entities.filter(e => e.type === 'text_link').map(e => e.url),
    ...buttons.map(b => b.url),
    msg.link_preview_options?.url
  ];
  const parsed = urls.map(readLink).filter(Boolean);
  const joins = new Map(parsed.filter(x=>x.kind==='join').map(x=>[x.key,x]));
  const gifts = parsed.filter(x=>x.kind==='gift').map(x=>x.slug);
  if (joins.size > 1) throw new InputError('I found several giveaway links. Send one giveaway per draft.');
  return {text,entities,buttons,join:[...joins.values()][0],gifts};
}

export function uniqueGift(gifts) {
  const slugs = new Map(gifts.map(s=>[s.toLowerCase(),s]));
  if (slugs.size > 1) throw new InputError('I found several different gifts. Choose one and send its exact gift link with the Join link.');
  return slugs.values().next().value;
}

export function plainDetail(text) {
  return text.length<=300 && !/[<>\/\\\p{Cc}\p{Cf}]|\S\.\p{L}{2,}|\d+:[a-z0-9_-]{20,}/iu.test(text);
}

export function parseMessage(msg, imported = Boolean(msg.forward_origin)) {
  const {text:raw,join,gifts}=messageLinks(msg);
  const text=raw.trim();
  const result = {};
  if (join) result.join = join;
  const post = readLink(text);
  if (post?.kind === 'post' && !imported) result.post = post;
  for (const line of text.split(/\r?\n/)) {
    const standalone = giftSlug(line.trim());
    if (standalone) { gifts.push(standalone); continue; }
    const m = line.trim().match(/^(?:[^\p{L}\d]+)?(prizes?|gift|prize pool|приз(?:ы)?|подарок|start(?:ed)?(?: at)?|начало|ends?(?: at)?|due to|deadline|окончание|subscribe|join|подписаться|requirements?|rules|условия|note|important|quantity)\s*[:：]\s*(.+)$/iu);
    if (!m) continue;
    const label = m[1].toLowerCase(), value = m[2].trim();
    const clear = !imported && value === '-';
    if (/^(?:prize|gift|приз|подарок)/u.test(label)) {
      const slug = giftSlug(value);
      if (slug) gifts.push(slug);
      else if (!imported && !gifts.length) result.giftText=clear?'':giftAnswer(value).giftText;
    } else if (/^(subscribe|join|подписаться)/u.test(label)) {
      // An announcement can label its giveaway button URL "Join" too.
      if (label==='join' && readLink(value)?.kind==='join') continue;
      try { result.subscribe = clear ? [] : subscriptions(value); }
      catch (e) { if (!imported) throw e; result.skipped = true; }
    } else if (label==='quantity') {
      if (imported) continue;
      if (!clear && !/^[1-9]\d{0,8}$/.test(value)) throw new InputError('Enter a positive number, e.g. Quantity: 5.');
      result.quantity=clear?'':value;
    } else if (/^(requirement|rules|условия|note|important)/u.test(label)) {
      // More detailed third-party text extraction is opt-in under Edit.
      if (imported) { result.skipped = true; continue; }
      if (!plainDetail(value)) throw new InputError('Use plain text without links, up to 300 characters.');
      result[label==='note' || label==='important'?'note':'rules'] = clear ? '' : value;
    } else {
      const k = /^(start|начало)/u.test(label) ? 'start' : 'end';
      try {
        const parsed=clear ? {ms:null,zone:null} : parseTime(value);
        result[k]=parsed.ms;
        result[k+'Zone']=parsed.zone;
      } catch (e) { if (!imported) throw e; result.skipped = true; }
    }
  }
  if (gifts.length) {
    result.slug=uniqueGift(gifts);
    delete result.giftText;
  }
  return result;
}
