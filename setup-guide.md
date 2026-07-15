# Setup Guide — Gyftr Spend Tracker

Complete step-by-step instructions to set up the automated Gyftr spend tracker.

**Time required**: ~10 minutes (one-time setup)

---

## Prerequisites

- A Google account (the same one where you receive HDFC transaction emails)
- HDFC Bank credit card email alerts enabled (from `alerts@hdfcbank.bank.in`)

---

## Step 1: Create the Gmail Filter

This labels incoming HDFC CC transaction emails so the script can find them.

1. Open [Gmail](https://mail.google.com)
2. Click the **search bar** → click the **Show search options** icon (▼)
3. Fill in:
   - **From**: `alerts@hdfcbank.bank.in`
   - **Subject**: `payment was made using your Credit Card`
4. Click **Create filter**
5. Check:
   - ✅ **Apply the label** → Create new label: `HDFC_CC_Transactions`
   - ✅ **Also apply filter to matching conversations** (to catch existing emails)
6. Click **Create filter**

> **Optional**: Also create an empty label called `HDFC_CC_Processed`:
> 1. In Gmail sidebar, scroll down → click **+ Create new label**
> 2. Name it `HDFC_CC_Processed`
>
> (If you skip this, the script will auto-create it on first run.)

---

## Step 2: Create the Google Sheet

1. Go to [Google Sheets](https://sheets.google.com)
2. Click **+ Blank** to create a new spreadsheet
3. Rename it to **"Gyftr Spend Tracker"** (click the title at top-left)

---

## Step 3: Add the Apps Script

1. In your new sheet, go to **Extensions → Apps Script**
2. This opens the Apps Script editor in a new tab
3. **Delete** any existing code in `Code.gs`
4. Open the file `Code.gs` from this project
5. **Copy the entire contents** and **paste** into the Apps Script editor
6. Click **💾 Save** (or Ctrl+S / Cmd+S)
7. Rename the project to **"Gyftr Spend Tracker"** (click "Untitled project" at top)

---

## Step 4: Run the Initial Setup

1. In the Apps Script editor, select the function **`setupSheet`** from the dropdown (top toolbar, next to ▶️)
2. Click **▶️ Run**
3. **First run — Authorization**:
   - Google will show "Authorization required" → click **Review permissions**
   - Select your Google account
   - You'll see "Google hasn't verified this app" → click **Advanced** → **Go to Gyftr Spend Tracker (unsafe)**
   - Click **Allow** to grant permissions:
     - ✅ Read/write Google Sheets (to log transactions)
     - ✅ Read Gmail (to parse transaction emails)
     - ✅ Send email (to send you alerts)

   > **Why "unsafe"?** — This warning appears for all personal scripts. Since you wrote/own this script, it's perfectly safe. Google just hasn't reviewed it (and doesn't need to for personal scripts).

4. The script will create 4 sheets: **Dashboard**, **Transactions**, **Config**, **_Logs**

---

## Step 5: Verify Your Config

1. Go back to your Google Sheet
2. Click on the **Config** tab
3. Verify/update these values:

| Key | Check | Action |
|---|---|---|
| `MONTHLY_LIMIT` | Should be `22500` | Update if your limit differs |
| `ALERT_THRESHOLD` | Should be `0.8` | Adjust if you want alerts earlier/later |
| `NOTIFICATION_EMAIL` | Should be your email | Update if different from your Google account email |
| `MERCHANT_KEYWORDS` | `GYFTR,VOUCHAGRAM,SMARTBUY` | Add more if needed |
| `GMAIL_LABEL` | `HDFC_CC_Transactions` | Should match the Gmail label from Step 1 |
| `PROCESSED_LABEL` | `HDFC_CC_Processed` | Leave as-is |

---

## Step 6: Install the Automated Trigger

1. Go back to the **Apps Script editor**
2. Select the function **`setupTrigger`** from the dropdown
3. Click **▶️ Run**
4. You'll see a confirmation: "Trigger installed! processNewEmails() will run every 30 minutes."

The script will now automatically scan your Gmail every 30 minutes.

---

## Step 7: Test It

1. Go back to your Google Sheet
2. You should see a **🎯 Gyftr Tracker** menu in the toolbar (refresh the page if you don't)
3. Click **🎯 Gyftr Tracker → ▶️ Process New Emails Now**
4. If you have existing HDFC transaction emails with the label, they should be parsed and logged
5. Check the **Dashboard** tab for your current month's summary
6. Check the **Transactions** tab for the raw transaction log

---

## Step 8: Phone Access

### Google Sheets App (Recommended)
1. Install **Google Sheets** from the App Store / Play Store
2. Open the app → find **"Gyftr Spend Tracker"**
3. Tap the ⭐ to favorite it for quick access
4. The **Dashboard** tab gives you a quick glance at your current spend

### Browser Bookmark
1. Open the sheet URL in your phone's browser
2. Add to home screen (Share → Add to Home Screen)

---

## You're Done! 🎉

The tracker is now fully automated. Here's what happens:

1. You make a Gyftr purchase on HDFC Infinia
2. HDFC sends a transaction alert email
3. Gmail auto-labels it as `HDFC_CC_Transactions`
4. Every 30 minutes, the script scans for new labeled emails
5. Gyftr transactions are logged to the Transactions sheet
6. Dashboard is updated with current month's total
7. If you've hit 80% of the limit, you get an alert email

**No manual action needed** — just check the Dashboard when you want to see your status.

---

## Troubleshooting

### Script doesn't find any emails
- Verify the Gmail label `HDFC_CC_Transactions` exists and has emails
- Check that the filter from Step 1 is working (send a test or check existing emails)
- Check the `_Logs` sheet for error messages (🎯 Gyftr Tracker → 📋 View Logs)

### Emails are parsed but amounts are wrong
- Check a raw email to see if the format has changed
- The script expects: `Rs. 1349.10 has been debited...towards GYFTR VIA SMARTBUY on 28 Jun, 2026`
- If HDFC changes their email format, the regex in `parseTransactionEmail()` will need updating

### No alert email received
- Check the `NOTIFICATION_EMAIL` in the Config sheet
- Check your spam folder
- Verify your monthly spend is actually ≥ 80% of the limit
- Check `_Logs` for any errors

### Want to re-process old emails
- Move emails from `HDFC_CC_Processed` back to `HDFC_CC_Transactions` label in Gmail
- Run **Process New Emails Now** from the menu
- The script will skip any emails already in the Transactions sheet (dedup by Message ID)

### Want to change the limit
- Update `MONTHLY_LIMIT` in the Config sheet — no code changes needed
- Click **📊 Refresh Dashboard** to update immediately
