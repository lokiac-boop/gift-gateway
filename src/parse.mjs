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
const uniq = list => [...new Set(list)];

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

// Owner-entered local times default to India. Explicit offsets take precedence.
export function timeValue(s) {
  const m = s.match(/^(\d{4}|\d{2})[-./](\d{2})[-./](\d{2}|\d{4})[T, ]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(IST|Z|UTC|[+-]\d{2}:?\d{2})?$/i);
  if (!m || m[1].length === m[3].length) throw new InputError('Use 2027-01-24 20:00 IST or 24-01-2027 14:30 UTC.');
  const [y,mo,d] = (m[1].length === 4 ? [m[1],m[2],m[3]] : [m[3],m[2],m[1]]).map(Number);
  const [h,mi,sec] = [m[4],m[5],m[6] || 0].map(Number);
  const wall = Date.UTC(y,mo-1,d,h,mi,sec);
  const zone = (m[7] || 'IST').toUpperCase().replace(':','');
  const z = zone === 'IST' ? '+0530' : /^(Z|UTC)$/.test(zone) ? '+0000' : zone;
  const zh = Number(z.slice(1,3)), zm = Number(z.slice(3));
  if (y<2000 || mo<1 || mo>12 || d<1 || new Date(wall).getUTCDate()!==d || h>23 || mi>59 || sec>59 ||
      zm>59 || zh*60+zm>840) throw new InputError('Check the date, time and time zone.');
  return wall - (z[0]==='-' ? -1 : 1) * (zh*60+zm)*60000;
}

export function displayTime(ms) {
  const t = new Date(ms + 330*60000);
  const mon = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[t.getUTCMonth()];
  const h = t.getUTCHours();
  const two = n => String(n).padStart(2,'0');
  const sec = t.getUTCSeconds() ? ':'+two(t.getUTCSeconds()) : '';
  return `${t.getUTCDate()} ${mon} ${t.getUTCFullYear()}, ${h%12 || 12}:${two(t.getUTCMinutes())}${sec} ${h<12?'AM':'PM'} IST`;
}

function subscriptions(value) {
  const values = value.split(/[\s,]+/).filter(Boolean);
  if (!values.length || values.length>8) throw new InputError('Enter up to eight public @channel names.');
  return uniq(values.map(v => {
    if (handle.test(v)) return v;
    const c = readLink(v);
    if (c?.kind === 'channel') return c.value;
    throw new InputError('Use public @channel names for Subscribe. Private invite links stay private.');
  }));
}

// Reject explicit paid-entry language. A text filter cannot verify the rules behind a link.
function rejectPaid(text) {
  const remaining = text.normalize('NFKC').toLowerCase()
    .replace(/\b(?:ticket price|entry fee|admission|price per ticket)\s*[:=–-]?\s*free\b|(?:цена|стоимость) билета\s*[:=–-]?\s*бесплатно/gu,'')
    .replace(/\bno (?:purchase|payment|deposit|entry fee) (?:needed|required)\b/g,'');
  if (/\b(?:ticket price|price per ticket|buy (?:a )?tickets?|entry (?:fee|cost|price)|paid entry|wager|betting|casino|deposit|pay to (?:join|enter)|purchase required|connect (?:your )?wallet|stake required|18\+)(?!\w)|(?:цена|стоимость) билета|(?:платный|платное) (?:вход|участие)|купить билет|взнос|депозит|\d+(?:[.,]\d+)?\s*(?:TON|USDT|XTR|stars?|₽|\$|₹)\b/iu.test(remaining)) {
    throw new RestrictedEntry('Only free community gifts are supported. This text mentions a fee, payment or restricted activity. Any open draft has been closed.');
  }
}

export function parseMessage(msg, imported = Boolean(msg.forward_origin)) {
  const text = (msg.text ?? msg.caption ?? '').trim();
  const entities = msg.entities || msg.caption_entities || [];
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
  const result = {};
  if (joins.size) result.join = [...joins.values()][0];
  const post = readLink(text);
  if (post?.kind === 'post' && !imported) result.post = post;
  for (const line of text.split(/\r?\n/)) {
    const standalone = giftSlug(line.trim());
    if (standalone) { gifts.push(standalone); continue; }
    const m = line.trim().match(/^(?:[^\p{L}\d]+)?(prizes?|gift|prize pool|приз(?:ы)?|подарок|start(?:ed)?(?: at)?|начало|ends?(?: at)?|due to|deadline|окончание|subscribe|подписаться|requirements?|rules|условия)\s*[:：]\s*(.+)$/iu);
    if (!m) continue;
    const label = m[1].toLowerCase(), value = m[2].trim();
    const clear = !imported && value === '-';
    if (/^(?:prize|gift|приз|подарок)/u.test(label)) {
      const slug = giftSlug(value);
      if (slug) gifts.push(slug);
      else if (!imported && !gifts.length && !entities.length) throw new InputError('Send a gift link or a name and number, e.g. Toy Bear #11998.');
    } else if (/^(subscribe|подписаться)/u.test(label)) {
      try { result.subscribe = clear ? [] : subscriptions(value); }
      catch (e) { if (!imported) throw e; result.skipped = true; }
    } else if (/^(requirement|rules|условия)/u.test(label)) {
      // Never copy arbitrary third-party links or instructions into a public post.
      if (imported) { result.skipped = true; continue; }
      if (value.length>220 || /[<>\/\\]|\S\.\p{L}{2,}|\p{Cf}/u.test(value)) throw new InputError('Use a short plain-text rule without links, up to 220 characters.');
      result.rules = clear ? '' : value;
    } else {
      const k = /^(start|начало)/u.test(label) ? 'start' : 'end';
      try {
        result[k] = clear ? null : timeValue(value);
        result[k+'Assumed'] = imported && !/(IST|Z|UTC|[+-]\d{2}:?\d{2})$/i.test(value);
      } catch (e) { if (!imported) throw e; result.skipped = true; }
    }
  }
  const slugs = new Map(gifts.map(s=>[s.toLowerCase(),s]));
  if (slugs.size > 1) throw new InputError('I found several different gifts. Choose one and send its exact gift link with the Join link.');
  if (slugs.size) result.slug = [...slugs.values()][0];
  return result;
}
