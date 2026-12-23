// Only used when the owner chooses to import a post. Extract a few fields
// locally. Never fetch a URL in the source or retain the original message.
import {giftAnswer, giftSlug, InputError, messageLinks, parseTime, plainDetail,
  readLink, replaceTelegramLinks, RestrictedEntry, subscriptions, uniqueGift} from './parse.mjs';

const prizeLine=/^(?:(?:prizes?|gifts?|prize pool|призы?|подар(?:ок|ки))\s*[:：–—-]\s*|(?:\d+\s*(?:st|nd|rd|th)?\s*(?:place|место)|first place)\s*[:：–—-]?\s*)(.+)$/iu;
const quantityLine=/^(?:quantity|qty|количество(?: подарков)?)\s*[:：–—-]?\s*([1-9]\d{0,8})(?:\s+(?:nfts?|gifts?|подарк\p{L}*))?$/iu;
const giftCount=/(?<![#\p{L}\d])([1-9]\d{0,8})\s*(?:nfts?|нфт|gifts?|подар(?:ок|ка|ков))(?![\p{L}\d])/iu;
const dateLine=/^(?:(?:giveaway|contest|розыгрыш)\s+)?(start(?:s|ed)?|начало|ends?|ending|deadline|due to|until|closing date|окончание|конец|завершение|завершится|дедлайн|до)(?!\p{L})\s*(?:date|time|розыгрыша)?\s*(?:at|on|в)?\s*[:：–—-]?\s*(.+)$/iu;
const results=/^(?:results?|winners?|draw date|итоги|результаты|победител[ьи])(?:\s|[:：–—-]|$)/iu;
const important=/^(?:important|please note|notes?|reminder|warning|важно|внимание|обратите внимание|примечание)(?!\p{L})[!！:：\s–—-]*/iu;
const rulesHeader=/^(?:requirements?|conditions?|rules|how to (?:participate|enter|join)|условия(?: участия)?|как (?:принять участие|участвовать)|требования)(?!\p{L})[:：\s–—-]*/iu;
const membership=/^(?:(?:you (?:must|need to)|please|must)\s+)?(?:subscribe|subscriptions?|join|follow|be (?:a member|subscribed)|required channels?|channels?|подпис\p{L}*|быть подписан\p{L}*|вступ\p{L}*|канал[ыа]?)(?!\p{L})/iu;
const action=/(?:\b(?:react|leave a reaction|like|comment|press|tap|click|tag|repost|share|invite|send|answer|write|vote)\b|реакци|постав|наж[ам]|коммент|отмет|приглас|сдела|репост|перешл|отправ|напис|ответ|проголос)/iu;
const footer=/^(?:follow .+ for free gifts|subscribe .+ (?:aggregator|free gift giveaway)|giveaway created by|started gift giveaway|participants can|free entry|good luck|sponsors?|organizers?|advertising|contacts?|for help|support|удачи|организатор|реклама|спонсор|контакт|поддержка)(?!\p{L})/iu;
const handles=/(?<![\p{L}\d_.@/])@[A-Za-z][A-Za-z0-9_]{2,31}(?![\p{L}\d_])/gu;
const unsafe=/[<>\uFFFC]|\p{Cf}|(?:https?|tg):|(?:^|\s)\+\d[\d ()-]{7,}|\b(?:password|passcode|login code|seed phrase|private key)\b|код входа|парол[ья]/iu;
const clean=s=>s.replace(/^[^\p{L}\d@#\uFFFC]+/u,'').replace(/\s+/g,' ').trim();
const stripDecoration=s=>s.replace(/[\s\p{Extended_Pictographic}\uFE0F\p{Emoji_Modifier}]+$/u,'');

// Telegram offsets, like JS string indices, count UTF-16 code units. Replace
// from the end so an emoji or a shorter label cannot shift subsequent spans.
function sourceLines({text,entities},fields) {
  const links=entities.filter(e=>e.type==='text_link').sort((a,b)=>b.offset-a.offset);
  let limit=text.length;
  for(const e of links) {
    const link=readLink(e.url);
    const end=e.offset+e.length;
    if (!Number.isInteger(e.offset) || !Number.isInteger(e.length) ||
        e.offset<0 || e.length<=0 || end>limit || text.slice(e.offset,end).includes('\n')) {
      if (link?.kind!=='gift' && link?.kind!=='join') fields.skipped=true;
      continue;
    }
    const replacement=link?.kind==='channel' ? ' '+link.value+' ' :
      link?.kind==='gift' ? text.slice(e.offset,end) : link?.kind==='join' ? '' : '\uFFFC';
    text=text.slice(0,e.offset)+replacement+text.slice(end);
    limit=e.offset;
  }
  return replaceTelegramLinks(text,link=>link?.kind==='channel' ? link.value :
    link?.kind==='gift' || link?.kind==='join' ? '' : '\uFFFC')
    .split(/\r?\n|(?:,\s*|\s+(?:and|и)\s+)(?=(?:subscribe|join|follow|подпис|вступ))/iu);
}

const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec',
  'янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
function readDate(value) {
  let s=stripDecoration(value).toLowerCase().replace(/[()]/g,'').replace(/,/g,' ').replace(/\s+/g,' ').trim();
  s=s.replace(/^([a-z]+) (\d{1,2}) (\d{4})/,'$2 $1 $3')
     .replace(/^(\d{1,2}) (\p{L}{3,})\.? (\d{4})/u,(all,day,month,year)=>{
       const index=months.indexOf(month.slice(0,3));
       return index<0 ? all : year+'-'+String(index%12+1).padStart(2,'0')+'-'+day.padStart(2,'0');
     })
     .replace(/ (?:at|в) /,' ').replace(/\s+по\s+мск$/,' мск')
     .replace(/ (\d{1,2})\s*([ap])m\b/,' $1:00 $2m')
     .replace(/(\d{1,2}):(\d{2})\s*([ap])m\b/,(all,h,m,p)=>
        +h<1 || +h>12 ? all : (+h%12+(p==='p'?12:0))+':'+m);
  // A calendar day has no time of day. Only validate the date components here.
  if (/^\d{2,4}[-./]\d{2}[-./]\d{2,4}$/.test(s)) return {day:parseTime(s+' 00:00 UTC').ms};
  return parseTime(s);
}

function addLine(fields,key,value) {
  if (!value || value==='-') return;
  if (!plainDetail(value) || unsafe.test(value) || /[@#]/.test(value)) {
    fields.skipped=true;
    return;
  }
  const lines=fields[key]?.split('\n') || [];
  if (lines.includes(value)) return;
  const combined=[...lines,value].join('\n');
  if (combined.length>500) fields.skipped=true;
  else fields[key]=combined;
}

function addPrize(fields,gifts,value) {
  value=stripDecoration(value);
  const slug=giftSlug(value);
  if (slug) { gifts.push(slug); return; }
  const count=value.match(giftCount);
  const multiplier=value.match(/^([1-9]\d{0,8})\s*[xх×]\s*(.+)$/iu);
  if (multiplier) {
    fields.quantity=multiplier[1];
    value=multiplier[2];
  } else if (count && gifts.length) fields.quantity=count[1];
  if (gifts.length || !value) return;
  if (unsafe.test(value)) { fields.skipped=true; return; }
  try {
    const answer=giftAnswer(value);
    if (answer.slug) gifts.push(answer.slug);
    else if (!fields.giftText || fields.giftText===answer.giftText) fields.giftText=answer.giftText;
    else fields.skipped=true;
  } catch(e) {
    if (!(e instanceof InputError) || e instanceof RestrictedEntry) throw e;
    fields.skipped=true;
  }
}

export function importPost(msg) {
  const source=messageLinks(msg);
  const {gifts,join,buttons}=source;
  const fields={};
  const channels=new Set();
  let section='';
  for (const raw of sourceLines(source,fields)) {
    let line=clean(raw).replace(/^\d{1,2}[.)]\s+/u,'');
    if (!line || line.startsWith('#')) continue;
    if (footer.test(line)) { section=''; continue; }
    if (line.includes('\uFFFC')) fields.skipped=true;
    const header=stripDecoration(line).replace(/\s+/g,'').replace(/[:：]$/,'');
    if (/^(?:условия|requirements|conditions|rules|howtoenter)$/iu.test(header)) {
      section='rules';
      continue;
    }
    const prize=line.match(prizeLine);
    const quantity=line.match(quantityLine);
    if (quantity) { fields.quantity=quantity[1]; section=''; continue; }
    if (prize) { addPrize(fields,gifts,prize[1]); section=''; continue; }
    if (/^(?:prizes?|gifts?|призы?|подарки)[:：]?$/iu.test(line)) { section='gift'; continue; }
    const date=line.match(dateLine);
    if (date) {
      section='';
      const key=/^(?:start|начало)/iu.test(date[1])?'start':'end';
      let parsed;
      try {
        parsed=readDate(date[2]);
      } catch(e) {
        if (!(e instanceof InputError)) throw e;
        fields.skipped=true;
        addLine(fields,'note',line);
        continue;
      }
      if (parsed.day && key==='start') {
        addLine(fields,'note',line);
        continue;
      }
      if ((fields[key] && (fields[key]!==parsed.ms || fields[key+'Zone']!==parsed.zone)) ||
          (key==='end' && fields.endDay && fields.endDay!==parsed.day)) {
        throw new InputError('I found conflicting dates. Paste the announcement with one start and one deadline.');
      }
      if (parsed.day) fields.endDay=parsed.day;
      else {
        fields[key]=parsed.ms;
        fields[key+'Zone']=parsed.zone;
      }
      continue;
    }
    if (results.test(line)) { addLine(fields,'note',line); section=''; continue; }
    if (important.test(line) || /^[\s*•-]*[⚠‼❗]/u.test(raw)) {
      section='note';
      line=line.replace(important,'');
      if (!line) continue;
    }
    if (rulesHeader.test(line)) {
      section='rules';
      line=clean(line.replace(rulesHeader,''));
      if (!line) continue;
    }
    const members=membership.test(line);
    const names=[...line.matchAll(handles)].map(m=>m[0]);
    if (members || (line.startsWith('@') && names.length && (section==='channels' || section==='rules'))) {
      for (const name of names) channels.add(name);
      if (members) section='channels';
      if (names.length) {
        // Preserve an extra task on the same line as a subscription.
        const rest=line.slice(line.lastIndexOf(names.at(-1))+names.at(-1).length)
          .replace(/^[\s,.;:!&+–—-]+/,'').replace(/^(?:and|и)\s+/iu,'');
        if (action.test(rest)) addLine(fields,'rules',rest);
        continue;
      }
      if (/^(?:channels?|subscribe(?: to)?|join|каналы|подписка на)[:：]?$/iu.test(line)) continue;
      if (!/^(join giveaway|join now|участвовать)[! ]*$/iu.test(line)) addLine(fields,'rules',line);
      continue;
    }
    if (giftSlug(line) || section==='gift') {
      addPrize(fields,gifts,line);
      section='';
      continue;
    }
    if (section==='note') addLine(fields,'note',line);
    else if (section==='rules' || section==='channels' || action.test(line)) addLine(fields,'rules',line);
    else {
      const count=line.match(giftCount);
      if (count) addPrize(fields,gifts,count[0]);
    }
  }

  for (const b of buttons) {
    if (!membership.test(clean(b.text || ''))) continue;
    const link=readLink(b.url);
    if (link?.kind==='channel') channels.add(link.value);
    else if (b.url && !link) fields.skipped=true;
  }
  if (channels.size) fields.subscribe=subscriptions([...channels].join(' '));
  if (gifts.length) {
    fields.slug=uniqueGift(gifts);
    delete fields.giftText;
  }
  if (!Object.keys(fields).some(k=>k!=='skipped')) {
    throw new InputError('I couldn’t find details to import. Forward the original post with its caption, paste the text, or use /cancel. An image alone has no readable caption.');
  }
  if (join) fields.join=join;
  return fields;
}
