# تطبيق برنامج مسجد الميراي (PWA)

Arabic/RTL installable web app for the weekly programme of Mosquée du Mirail (Toulouse).
Free stack: **GitHub Actions** (scrape every 3 h) + **GitHub Pages** (hosting) + **Telegram bot** (alerts).

## Setup (≈10 minutes, on a computer)
1. Create a **public** GitHub repo, upload everything from this folder (keep `.github/` and `public/`), branch `main`.
2. Repo → **Settings → Pages → Source: GitHub Actions**.
3. Telegram alerts:
   - In Telegram open **@BotFather** → `/newbot` → copy the token.
   - Open your new bot and press **Start**, then visit `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `chat.id`.
   - Repo → **Settings → Secrets and variables → Actions** → add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
   - (Optional) add `ANTHROPIC_API_KEY` for higher-quality Arabic translation of new announcements.
4. **Actions** tab → "تحديث البرنامج" → **Run workflow**. After ~1 min the app is live at
   `https://<user>.github.io/<repo>/` and Telegram sends a confirmation message.
5. On your phone open the link → Share / ⋮ → **Add to Home Screen**.

## How it works
- `scripts/scrape.mjs` reads the mosque page + its RSS feed, translates to Arabic (cache → Claude API → MyMemory),
  diffs against the previous `public/data/events.json`, sends the Telegram alert, and flags new/changed items.
- The workflow commits `events.json` only when something changed, then redeploys Pages.
- The app highlights items first seen / changed in the last 7 days. The refresh button re-downloads the latest JSON.

## If the site layout changes
The run fails (GitHub emails you). Save the page as HTML and debug locally:
`PROGRAM_HTML_FILE=page.html npm run scrape` → adjust `parseProgram()`.
If they ever switch to a poster image/PDF, send the image to the Claude API (vision) with a prompt asking for JSON events.

## Local preview
`npm install && npm run scrape && npm run serve`
