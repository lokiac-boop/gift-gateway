import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';

const template = readFileSync(new URL('.env.example',import.meta.url),'utf8');
try {
  writeFileSync(new URL('.env',import.meta.url),template.replace('WEBHOOK_SECRET=', 'WEBHOOK_SECRET='+randomBytes(32).toString('hex')),{flag:'wx', mode:0o600});
  console.log('Created a private .env file. Set BOT_TOKEN, OWNER_ID and CHANNEL_ID. Keep WEBHOOK_SECRET as generated.');
} catch (e) {
  if (e.code!=='EEXIST') throw e;
  console.log('An .env file already exists. No settings were changed.');
}
