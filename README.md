# Gyftr Spend Tracker

Automated tracker for HDFC Infinia CC Gyftr purchases to stay within the monthly accelerated reward points cap.

## What It Does

- **Monitors** your Gmail for HDFC CC transaction alert emails
- **Identifies** Gyftr/SmartBuy/Vouchagram purchases automatically
- **Logs** each transaction to a Google Sheet
- **Tracks** your monthly spend against the ₹22,500 accelerated RP limit
- **Alerts** you via email when you hit 80% of the monthly cap

## How It Works

```
HDFC Transaction Email → Gmail Label → Apps Script (every 30 min) → Google Sheet + Alert Email
```

The Google Apps Script runs every 30 minutes, scans your labeled HDFC emails, parses Gyftr transactions, and updates a Google Sheet dashboard. When your monthly Gyftr spend reaches 80% of ₹22,500, you get an email alert.

## Files

| File | Description |
|---|---|
| `Code.gs` | Complete Google Apps Script — paste into Apps Script editor |
| `setup-guide.md` | Step-by-step setup instructions (~10 min) |
| `README.md` | This file |

## Quick Start

1. Create a Gmail filter to label HDFC CC transaction emails as `HDFC_CC_Transactions`
2. Create a new Google Sheet
3. Open Extensions → Apps Script → paste `Code.gs`
4. Run `setupSheet()` → authorize → sheets are created
5. Run `setupTrigger()` → automated 30-min processing starts
6. Open the sheet on your phone via Google Sheets app

See [setup-guide.md](setup-guide.md) for detailed instructions.

## Configuration

All settings are in the **Config** sheet (no code changes needed):

| Setting | Default | Description |
|---|---|---|
| `MONTHLY_LIMIT` | `22500` | Monthly Gyftr spend cap (₹) |
| `ALERT_THRESHOLD` | `0.8` | Alert at this % of limit |
| `NOTIFICATION_EMAIL` | Your email | Where to send alerts |
| `MERCHANT_KEYWORDS` | `GYFTR,VOUCHAGRAM,SMARTBUY` | Merchant names to match |

## Sheet Structure

- **Dashboard** — Current month summary with progress bar and status
- **Transactions** — Raw log of every Gyftr transaction
- **Config** — Editable settings
- **_Logs** — Hidden debug/error log

## Context

HDFC Infinia CC offers accelerated reward points (5× normal rate) on brand vouchers purchased via Gyftr/SmartBuy. The monthly cap is **3,000 accelerated reward points**, corresponding to **₹22,500 in Gyftr spend**. Purchases beyond this cap only earn base reward points.

This tracker helps you stay within the cap and maximize your reward points.
