# Holiday Pot Raffle: complete setup

Two files make the whole thing work:
- **Code.gs** runs on a Google Sheet. It stores the ledger, runs the draw, and logs Venmo payments automatically.
- **index.html** is the public page, hosted on GitHub Pages at https://fonmiller.github.io/holiday-raffle/.

Both files live in this repo. The live script is whatever is pasted into Apps Script, so after changing Code.gs here, paste it there too (see Updating later).

Setup takes about 20 minutes. Use a laptop; the Apps Script editor is hard to use on a phone.

---

## Part 1: Google Sheet and script

1. Go to sheets.new and name the Sheet **Holiday Raffle**. Use the same Google account that receives your Venmo emails.
2. Open **Extensions > Apps Script**. Delete the starter code, paste in all of **Code.gs**, and click **Save**.
3. In the function dropdown at the top, pick **setAdminKey** and click **Run**.
   - Approve the permission prompt. If you see "Google hasn't verified this app," click **Advanced > Go to project (unsafe)**. It's your own script, so this is expected.
   - Open the **Execution log** and copy your **host key**. Keep it private, because anyone with the key can edit the raffle.
   - The Sheet now has **Entries** and **Draw** tabs.
4. Click **Deploy > New deployment**, click the gear icon, and choose **Web app**. Set:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

## Part 2: Automatic Venmo logging

1. In the Venmo app, go to **Settings > Notifications** and turn on **email** for payments you receive.
2. Back in Apps Script, pick **previewVenmo** and click **Run**. Approve Gmail access when asked.
   - This is a dry run. The Execution log lists the payments it would log, and nothing is written.
   - If you have no raffle payments yet, the log is empty, which is fine.
3. Pick **installVenmoSync** and click **Run**. This turns on a check every 5 minutes in the background.
4. Go to **Deploy > Manage deployments**, click the pencil icon, choose Version: **New version**, and click **Deploy**. Your URL stays the same.

How Venmo logging works:
- Only payments whose Venmo note contains **raffle** or **fonliday party** are counted. The second phrase catches Partiful ticket payments, whose note reads `partiful.com 🎟 for "Fonliday party" 🎉`. You can edit the phrase list (`VENMO_MEMO_WORDS`) at the top of the Venmo section in Code.gs.
- All three Venmo payment emails are read: "Name paid you $10.00", "Name paid $10.00 to your Venmo account", and "Name paid your $10.00 request". Emails for payments you sent, requests, reminders and statements are ignored.
- Each $10 is one ticket. If someone sends an odd amount such as $25, they get 2 tickets, and the note flags the extra $5 so you can refund it or round up.
- Payments are logged under the sender's Venmo name.
- The **VenmoLog** tab records every email that has been processed, so no payment is counted twice.
- Payments that arrive after the draw are ignored.
- Payments show up within about 30 seconds while someone has the page open. Otherwise, they appear within 5 minutes.

## Part 3: GitHub Pages

1. On GitHub, create a new **public** repo, for example `holiday-raffle`.
2. Open **index.html** in a text editor and paste your Web app URL between the quotes in `API_URL` near the top:
   `const API_URL = "https://script.google.com/macros/s/.../exec";`
3. In the repo, click **Add file > Upload files**, upload **index.html**, and commit.
4. Go to **Settings > Pages**, choose Source: **Deploy from a branch**, set Branch: **main**, folder: **/ (root)**, and click **Save**.
5. After about a minute, your page is live at `https://<your-username>.github.io/holiday-raffle/`.

## Part 4: Running the raffle

- **Guests** open the public link. They see the pot, ticket numbers, and everyone's odds, and the page refreshes every 10 seconds. They never see who owes money or your notes.
- **You** open the same link on your phone, tap **Host** at the bottom, and enter your host key. Your phone remembers it after that.
- In host mode you can:
  - Log cash, Zelle, or "owes me" sales by hand.
  - Award minigames in the **Minigames** panel. Each game can have as many winners as you like: choose a winner from the names on the ledger, set their free tickets with − / +, and tap **Award**. Use **+ Add winner** for more winners and **Start game N** for the next game. Free tickets add nothing to the pot. **Undo** removes one winner.
  - Mark people paid, and remove entries with a two-tap confirmation.
  - Copy a pot update to paste into the group chat.
  - Run the draw on the prize wheel. Each person's slice is sized by their tickets. **Spin for 1st place** closes sales; then keep spinning for 2nd, 3rd and beyond. A drawn ticket never comes up again, and **Skip people who already won a place** keeps one prize per person if you want that. Guests' screens spin along within about 10 seconds.
- **Undo last spin** removes the latest place. **Reset all draws** clears every result and reopens sales, which is handy for a test spin before the real one. Tickets are never touched.
- The Google Sheet is your backup and audit trail. Every ticket is a row.

**Night-of tips:** Announce last call about 15 minutes before the draw, collect anything unpaid, then draw.

## Updating later

- **Code.gs changes:** paste and save, then go to **Deploy > Manage deployments**, click the pencil icon, and choose **New version**. Creating a new deployment would change your URL.
- **index.html changes:** commit the new file to this repo's `main` branch. GitHub Pages republishes in a minute or two, and the URL stays the same. Keep your `API_URL`.

## Limits (free Google accounts)

- 90 minutes per day of background trigger time. The 5-minute check uses about 15 minutes.
- 20,000 Gmail reads per day. The quick syncs only scan the last hour of email, so they use very little.
- If a limit is ever hit, auto-logging pauses until the next day. You can still log tickets by hand in host mode.
- You can watch usage on the Apps Script dashboard: docs.google.com/macros/dashboard.

## Troubleshooting

- **The page says "Add your Apps Script web app URL":** `API_URL` is still the placeholder.
- **The page says "Can't reach the ledger":** check that the deployment is set to **Anyone** and that the URL ends in `/exec`.
- **"Host key didn't match":** run **setAdminKey** again to get a new key, then unlock again. Running it replaces the old key.
- **A Venmo payment didn't log:** check that the note includes "raffle" or "fonliday party", that the email arrived in the Gmail account that owns the script, and that Venmo email notifications are on. Run **previewVenmo** to see what the script finds. You can always add the ticket by hand.
