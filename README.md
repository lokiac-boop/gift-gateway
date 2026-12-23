# gift-gateway
#testingphase

Turn a free Telegram giveaway link into a private preview. The channel owner approves each announcement. This guide works on a phone. You can leave the code as it is.

| What you send the bot | What appears in the draft |
| --- | --- |
| One supported Join link | The provider name, a [gift-box illustration](src/gift-box.png) and the original Join button |
| Join link and a Telegram gift link | The collectible’s name and number and a request for a native Telegram gift card |
| A giveaway link, then **Edit → Paste or forward a post** | A private preview with the prize, quantity, deadline, public channels, requirements and important notes found in the announcement |

[See a sample post](docs/post-mockup.png) · [Posting instructions](#make-a-post) · [Troubleshooting](#troubleshooting)

## Host it on Cloudflare from your phone

You need Telegram, your GitHub account and a Cloudflare account. The Worker runs on Cloudflare after setup, even when your phone is off. Its built-in storage fits the Workers Free plan, subject to Cloudflare’s [usage limits](https://developers.cloudflare.com/durable-objects/platform/pricing/).

### 1. Create your Telegram bot

1. Open the official [@BotFather](https://t.me/BotFather) and tap **Start**. Send `/newbot`.
2. Choose a name and an available username ending in `bot`. Save the token privately. Anyone who has the token can control the bot.
3. Open the Telegram channel you own. Tap its name, then the pencil or **Edit** icon. Under **Administrators → Add Admin**, select the bot by its username.
4. Enable **Post Messages** and save. Gift Gateway needs no permission to add admins or manage subscribers.

### 2. Connect GitHub to Cloudflare

1. Open [Cloudflare Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages). Choose **Create application → GitHub** or **Import a repository**. Select **Workers** if asked for your project type.
2. Sign in to GitHub when prompted. Give the **Cloudflare Workers & Pages** app access to `lokiac-boop/gift-gateway` and select that repository.
3. Check the settings below. Leave the other options at their defaults, then tap **Save and Deploy**.

| Cloudflare field | What to enter |
| --- | --- |
| Worker or project name | `gift-gateway` |
| Production branch | `main` |
| Root directory | Leave the repository root selected |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |

Cloudflare installs the tools and creates the bot’s storage automatically. If prompted, choose an available `workers.dev` subdomain. Wait for a successful deployment. A green check means the code is running. The next step connects it to your bot.

### 3. Save two secrets

1. In the Worker’s **Overview**, tap **Visit** or open the live address ending in `.workers.dev`. The page should say **Save two secrets**.
2. Tap **Copy setup key**. Keep this exact key in your password manager. The suggestion changes if you reload the page.
3. Return to the Worker in your Cloudflare dashboard. Open **Settings → Variables and Secrets → Add**. Choose the type **Secret** for both entries below. These are Worker runtime secrets. Leave the Build settings alone.

| Name | Value |
| --- | --- |
| `BOT_TOKEN` | The full token from BotFather |
| `SETUP_KEY` | The private key you just copied from the Worker page |

4. Tap **Deploy** to apply the secrets. Keep the values out of GitHub, chat and screenshots. You do not need to find a Telegram user ID, create a database or enter a webhook URL.

### 4. Connect your channel

1. Return to the live Worker page and tap **I’ve saved both secrets** or refresh it. You should see **Connect your channel**.
2. Enter your channel’s `@username`. For a private channel, open an existing post in Telegram and choose **Copy Link**. Paste that post link. Private invite links beginning with `t.me/+` will not work.
3. Enter the **same setup key** you saved in Cloudflare. Tap **Connect Telegram**. The page checks the bot’s permissions, identifies the channel owner and registers Telegram’s delivery address.
4. Confirm the channel name on the success screen. Tap **Open bot in Telegram** with the account that owns the channel. Tap **Start**.

### 5. Test privately

Send a free giveaway link to the bot in a private message. Wait for the preview and tap **Cancel**. Your channel should stay unchanged. To publish a real announcement, send the link again, check the prize, rules and Join destination, then choose **Confirm free & publish**.

## Make a post

Open the bot’s private chat with the Telegram account that owns the channel.

### Import an existing post

1. Send the giveaway link you want people to open. Under the private preview, tap **Edit → 📥 Paste or forward a post**. You can also send `/import`.
2. Forward the original Telegram post, including its caption. You can also paste its text or send a public post link such as `t.me/ExampleClub/42`.
3. Review the filled-in draft. The **Join Giveaway** button keeps the link from step 1. If the source points to a different event, the bot asks for the matching post.
4. Tap **Undo import** to return to the previous draft or **Edit** to make changes. Use **Confirm free & publish** only after checking that the rules are complete and entry is free.

**Forwarding works best for linked prizes.** For example, a post might say `1 место - Mood Pack` with a collectible link behind the name. If Telegram includes the link, the bot can check the collectible and show its number. Pasting plain text may only give the bot the name. You can add the exact gift link while viewing the draft.

The bot reads English and Russian text, video and photo captions, and links Telegram includes with the message. It looks for public channels in subscription instructions, keeps tasks such as reacting or tapping a button, and shows important notes in the original language. A date alone stays a date. “Results later today” stays a note. Check relative dates against the original post before publishing.

The bot cannot read text inside an image or video. Unusual wording may be missed. Private invites and outside links are excluded from automatic imports. If several different collectible links appear, paste the details with one gift link or use a quantity. The bot never publishes the original media.

### Enter the details manually

1. Paste one free giveaway link. Tap **Edit** under the private preview.
2. At **Gift**, send just the name or quantity, such as `Toy Bear` or `500NFTs`. For a specific collectible, send `Toy Bear #11998` or its `t.me/nft/…` link.
3. At **Join**, send every required channel in **one message**. For example, send `@GardenClub t.me/ExampleClub`. You can separate usernames or links with spaces, commas or new lines. The bot removes duplicates and keeps the original **Join Giveaway** button.
4. Review the updated preview. Check the prize, deadline and entry conditions. Tap **Confirm free & publish** only when everything is correct.

You can tap **Skip**, **Keep current** or **Clear** when offered. **Cancel edit** restores the previous draft. The bot only applies the changes after both replies.

**Private invites are visible to everyone who sees the post.** The bot only includes them when you paste them directly at the **Join** prompt. If the full list is too long for a photo caption, the bot switches to a text post to keep every channel.

### Choose your time zone

Send `/timezone` and tap **UTC**, **MSK** (Moscow) or **IST** (India). The bot remembers your choice for this channel. You can change it on any timed preview. Times are optional and the editor only asks for **Gift** and **Join**.

- If the original includes a time zone, the bot keeps it by default. Choosing a different zone shows the same deadline in that zone. For example, `17:00 UTC` becomes `8:00 PM MSK`.
- If the original has no zone, the bot uses your selected zone without changing the clock time. If you haven’t chosen one, tap a zone in the preview before publishing.
- To go back to keeping the original zone, send `/timezone auto`. Published posts stay unchanged.

### Supported links

Send one event per draft. The dots below stand for each provider’s original event code.

| Provider | Link shape |
| --- | --- |
| Tuberg | `t.me/tuberg_game?start=gw_…` |
| BestRandom | `t.me/bestrandom?start=lot_join…` |
| Fast Giveaways | `t.me/FastGiveawaysBot?start=…` |
| MRKT | `t.me/mrkt/app?startapp=…giveaway…` |

A Join URL identifies the provider and carries a launch parameter. The four example formats contain no readable prize name, deadline or subscription list. The bot never launches another bot, opens a Mini App, joins a giveaway or signs in to a personal account. It keeps the original HTTPS Join URL.

For a post like the collectible mockup, paste a supported link and the actual `t.me/nft/…` link together or send them one after another. You can also send a single gift name and serial such as `Toy Bear #11998` or `ChillFlame-169393`. Telegram’s `getUniqueGift` must return a matching, available collectible before the bot creates the card. Checking the collectible cannot establish that the organizer owns it or will deliver it.

For a public `t.me/channel/123` link sent on its own, the bot asks Telegram to forward that post into the owner's private chat. This only works when Telegram allows the forward. With **Edit → Paste or forward a post**, the giveaway link you sent first still works even if the forwarded copy loses its button.

### Optional details

To add times or rules, send them directly while viewing the draft. The bot also accepts several labeled fields in one message. Replace the examples with the actual event details.

```text
Gift: Toy Bear #11998
Quantity: 1
Start: 2027-01-24 17:00 UTC
End: 2027-01-24 20:00 UTC
Join: @GardenClub
Rules: React to the original post
Note: Winners have 24 hours to respond
```

- Omit unknown times. The bot accepts `YYYY-MM-DD HH:mm` and `DD-MM-YYYY HH:mm:ss` with optional `UTC`, `MSK`, `IST`, `Z` or a numeric offset such as `+03:00`.
- To clear a field, send its label and a dash, for example `Note: -`, `Rules: -`, `Quantity: -`, `End: -`, `Start: -`, `Gift: -` or `Join: -`.
- Use `/preview` to refresh or `/edit` to change details. Use `/cancel` to leave a question or discard a draft when viewing the preview. Use `/new` to begin a different giveaway.
- Confirm only free, age-appropriate giveaways with no purchase, deposit, paid ticket, wallet connection or fee. The bot rejects known paid-entry wording, but only the owner can check the actual event rules. It does not run draws, handle money or collect participant data.
- If you provide an end time, the bot checks for expiration again when you publish. Posts already in the channel remain unchanged when time runs out.

## Troubleshooting

| What you see | How to fix it |
| --- | --- |
| Repository missing from Cloudflare | Open [GitHub’s installed apps](https://github.com/settings/installations), configure **Cloudflare Workers & Pages** and include `gift-gateway`. Then refresh Cloudflare. |
| Build failed | Confirm the Worker name, `main` branch and commands in step 2. Open the build log and look for the first error. Keep secrets out of any shared logs. |
| The setup page still shows step 1 | Check both names under the Worker’s **Settings → Variables and Secrets**. Use the full bot token and the generated setup key. Tap **Deploy**, then reopen the live address. |
| You lost the setup key | Replace the `SETUP_KEY` secret with a fresh 32-character password from a password manager and redeploy. Use that password on the setup page. |
| The bot is already connected elsewhere | Use a fresh BotFather bot for this project. The setup page leaves a different existing webhook untouched. |
| No Telegram reply | Confirm that you completed step 4 and sent `/start` privately from the account that owns the channel. Ordinary admins cannot publish. |
| Gift lookup failed | Copy the exact `t.me/nft/…` link and send it again. A mismatched or unavailable collectible blocks the card. Telegram controls the card layout and language. |
| Post rejected | Check the bot’s **Post Messages** permission and use `/preview`. If ownership or the channel username changes, reconnect in step 4. |
| Delivery uncertain | Check the channel. Send `/posted` if the message arrived or `/unsent` if it is missing. The second command creates a new preview for review. |
| Old button stopped working | Use `/preview`. Only the latest draft can publish. |

With Cloudflare’s GitHub integration active, new commits to `main` can trigger deployments. Keep credentials in the Cloudflare dashboard.

[Cloudflare setup documentation](https://developers.cloudflare.com/workers/ci-cd/builds/) · [Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Optional command-line setup, storage and tests](docs/advanced.md)
