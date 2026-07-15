/**
 * ============================================================
 * GYFTR SPEND TRACKER — Google Apps Script
 * ============================================================
 *
 * Automatically tracks HDFC Infinia CC Gyftr purchases from
 * Gmail transaction alerts and logs them to this Google Sheet.
 * Sends email alerts when monthly spend approaches the
 * accelerated reward points cap.
 *
 * Setup: Run setupSheet() first, then setupTrigger().
 * See setup-guide.md for full instructions.
 * ============================================================
 */

// ============================================================
// CONFIGURATION
// ============================================================

/**
 * Reads configuration from the Config sheet.
 * @returns {Object} Configuration object with all settings.
 */
function getConfig() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var configSheet = ss.getSheetByName('Config');
  if (!configSheet) {
    throw new Error('Config sheet not found. Run setupSheet() first.');
  }

  var data = configSheet.getDataRange().getValues();
  var config = {};
  for (var i = 1; i < data.length; i++) {
    if (data[i][0]) {
      config[data[i][0]] = data[i][1];
    }
  }

  return {
    monthlyLimit: parseFloat(config['MONTHLY_LIMIT']) || 22500,
    alertThreshold: parseFloat(config['ALERT_THRESHOLD']) || 0.8,
    notificationEmail: config['NOTIFICATION_EMAIL'] || Session.getActiveUser().getEmail(),
    merchantKeywords: (config['MERCHANT_KEYWORDS'] || 'GYFTR,VOUCHAGRAM,SMARTBUY')
      .split(',')
      .map(function (k) { return k.trim().toUpperCase(); }),
    gmailLabel: config['GMAIL_LABEL'] || 'HDFC_CC_Transactions',
    processedLabel: config['PROCESSED_LABEL'] || 'HDFC_CC_Processed',
  };
}

// ============================================================
// MAIN PROCESSING
// ============================================================

/**
 * Main entry point. Scans Gmail for new HDFC CC transaction emails,
 * identifies Gyftr purchases, logs them, and sends alerts if needed.
 *
 * This function is called automatically by a time-based trigger
 * every 30 minutes, or manually via the custom menu.
 */
function processNewEmails() {
  try {
    var config = getConfig();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var txnSheet = ss.getSheetByName('Transactions');

    if (!txnSheet) {
      logMessage('ERROR', 'Transactions sheet not found. Run setupSheet() first.');
      return;
    }

    // Get Gmail labels
    var label = GmailApp.getUserLabelByName(config.gmailLabel);
    if (!label) {
      logMessage('WARN', 'Gmail label "' + config.gmailLabel + '" not found. No emails to process.');
      return;
    }

    var processedLabel = GmailApp.getUserLabelByName(config.processedLabel);
    if (!processedLabel) {
      processedLabel = GmailApp.createLabel(config.processedLabel);
    }

    // Fetch unprocessed threads
    var threads = label.getThreads();
    if (threads.length === 0) {
      return; // Nothing to process — silent exit
    }

    var newGyftrTransactions = [];
    var skippedCount = 0;
    var duplicateCount = 0;

    for (var i = 0; i < threads.length; i++) {
      var messages = threads[i].getMessages();

      for (var j = 0; j < messages.length; j++) {
        var message = messages[j];
        var messageId = message.getId();

        // Skip if already processed (deduplication)
        if (isDuplicate(messageId, txnSheet)) {
          duplicateCount++;
          continue;
        }

        // Parse the transaction email
        var parsed = parseTransactionEmail(message);
        if (!parsed) {
          skippedCount++;
          continue;
        }

        // Check if it's a Gyftr transaction
        if (isGyftrTransaction(parsed.merchant, config.merchantKeywords)) {
          logTransaction(txnSheet, parsed, message);
          newGyftrTransactions.push(parsed);
        } else {
          skippedCount++;
        }
      }

      // Move thread from inbox label to processed label
      threads[i].addLabel(processedLabel);
      threads[i].removeLabel(label);
    }

    // Update dashboard and check alerts if we found new Gyftr transactions
    if (newGyftrTransactions.length > 0) {
      var currentMonth = getCurrentMonthStr();
      var monthlyTotal = getMonthlyTotal(txnSheet, currentMonth);
      updateDashboard(ss, monthlyTotal, config);

      // Check if we should send an alert
      var threshold = config.monthlyLimit * config.alertThreshold;
      if (monthlyTotal >= threshold) {
        sendAlert(newGyftrTransactions, monthlyTotal, config, ss);
      }

      logMessage('INFO', 'Processed ' + newGyftrTransactions.length + ' new Gyftr transaction(s). ' +
        'Monthly total: ₹' + formatAmount(monthlyTotal) + '. ' +
        'Skipped: ' + skippedCount + ', Duplicates: ' + duplicateCount);
    } else if (threads.length > 0) {
      logMessage('INFO', 'Processed ' + threads.length + ' thread(s), no new Gyftr transactions. ' +
        'Skipped: ' + skippedCount + ', Duplicates: ' + duplicateCount);
    }

  } catch (e) {
    logMessage('ERROR', 'processNewEmails failed: ' + e.message + '\n' + e.stack);
  }
}

// ============================================================
// EMAIL PARSING
// ============================================================

/**
 * Parses an HDFC transaction alert email and extracts transaction details.
 *
 * Expected email body format:
 *   "We would like to inform you that Rs. 1349.10 has been debited from
 *    your HDFC Bank Credit Card ending 6318 towards GYFTR VIA SMARTBUY
 *    on 28 Jun, 2026 at 22:09:55."
 *
 * @param {GmailMessage} message - The Gmail message to parse.
 * @returns {Object|null} Parsed transaction data, or null if parsing fails.
 */
function parseTransactionEmail(message) {
  try {
    var rawBody = message.getPlainBody();
    
    // Clean the body: remove asterisks and normalize all whitespace (including newlines) to single spaces
    var cleanBody = rawBody.replace(/\*/g, '').replace(/\s+/g, ' ').trim();

    // Extract amount: "Rs. 1349.10" or "Rs.1349.10" or "Rs. 1,349.10"
    var amountMatch = cleanBody.match(/Rs\.\s?([\d,]+\.?\d*)/i);
    if (!amountMatch) return null;

    var amount = parseFloat(amountMatch[1].replace(/,/g, ''));
    if (isNaN(amount) || amount <= 0) return null;

    // Extract merchant: "towards GYFTR VIA SMARTBUY on 28 Jun"
    var merchantMatch = cleanBody.match(/towards\s+(.*?)\s+on\s+\d/i);
    var merchant = merchantMatch ? merchantMatch[1].trim() : 'UNKNOWN';

    // Extract transaction date: "on 28 Jun, 2026"
    var dateMatch = cleanBody.match(/on\s+(\d{1,2}\s+\w+,\s+\d{4})/i);
    var txnDateStr = dateMatch
      ? dateMatch[1]
      : Utilities.formatDate(message.getDate(), Session.getScriptTimeZone(), 'dd MMM, yyyy');

    // Extract card last 4 digits: "ending 6318"
    var cardMatch = cleanBody.match(/ending\s+(\d{4})/i);
    var cardLast4 = cardMatch ? cardMatch[1] : '';

    // Derive YYYY-MM from the transaction date for monthly grouping
    var parsedDate = new Date(txnDateStr.replace(',', ''));
    var monthStr;
    if (isNaN(parsedDate.getTime())) {
      // Fallback: use email received date
      monthStr = Utilities.formatDate(message.getDate(), Session.getScriptTimeZone(), 'yyyy-MM');
    } else {
      monthStr = Utilities.formatDate(parsedDate, Session.getScriptTimeZone(), 'yyyy-MM');
    }

    return {
      date: txnDateStr,
      amount: amount,
      merchant: merchant,
      cardLast4: cardLast4,
      monthStr: monthStr,
    };
  } catch (e) {
    logMessage('ERROR', 'parseTransactionEmail failed for message ' + message.getId() + ': ' + e.message);
    return null;
  }
}

/**
 * Checks if a merchant name matches any Gyftr-related keywords.
 * Case-insensitive partial match.
 *
 * @param {string} merchant - Merchant name from email.
 * @param {string[]} keywords - Keywords to match against (e.g. ['GYFTR', 'VOUCHAGRAM']).
 * @returns {boolean} True if merchant matches a keyword.
 */
function isGyftrTransaction(merchant, keywords) {
  var upper = merchant.toUpperCase();
  for (var i = 0; i < keywords.length; i++) {
    if (upper.indexOf(keywords[i]) !== -1) {
      return true;
    }
  }
  return false;
}

// ============================================================
// SHEET OPERATIONS
// ============================================================

/**
 * Checks if a Gmail message ID already exists in the Transactions sheet.
 * Prevents duplicate entries when the script runs multiple times.
 *
 * @param {string} messageId - Gmail message ID.
 * @param {Sheet} sheet - Transactions sheet.
 * @returns {boolean} True if the message was already processed.
 */
function isDuplicate(messageId, sheet) {
  if (sheet.getLastRow() <= 1) return false; // Only header row

  var data = sheet.getRange(2, 6, sheet.getLastRow() - 1, 1).getValues(); // Column F only
  for (var i = 0; i < data.length; i++) {
    if (data[i][0] === messageId) {
      return true;
    }
  }
  return false;
}

/**
 * Appends a parsed transaction to the Transactions sheet.
 *
 * @param {Sheet} sheet - Transactions sheet.
 * @param {Object} parsed - Parsed transaction data from parseTransactionEmail().
 * @param {GmailMessage} message - The original Gmail message.
 */
function logTransaction(sheet, parsed, message) {
  sheet.appendRow([
    parsed.date,            // A: Date
    parsed.amount,          // B: Amount
    parsed.merchant,        // C: Merchant
    parsed.cardLast4,       // D: Card Last 4
    message.getSubject(),   // E: Email Subject
    message.getId(),        // F: Message ID (dedup key)
    "'" + parsed.monthStr,  // G: Month (YYYY-MM) as string to prevent auto-date format conversion
    new Date(),             // H: Processed At
  ]);
}

/**
 * Calculates the total Gyftr spend for a given month.
 *
 * @param {Sheet} sheet - Transactions sheet.
 * @param {string} monthStr - Month in YYYY-MM format.
 * @returns {number} Total spend amount for the month.
 */
function getMonthlyTotal(sheet, monthStr) {
  if (sheet.getLastRow() <= 1) return 0;

  var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
  var total = 0;
  for (var i = 0; i < data.length; i++) {
    var rowMonthStr = formatMonthValue(data[i][6]);
    if (rowMonthStr === monthStr) {       // Column G (index 6) is Month
      total += parseFloat(data[i][1]) || 0; // Column B (index 1) is Amount
    }
  }
  return total;
}

/**
 * Returns the current month as a YYYY-MM string.
 * @returns {string} e.g. "2026-07"
 */
function getCurrentMonthStr() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM');
}

// ============================================================
// DASHBOARD
// ============================================================

/**
 * Updates the Dashboard sheet with current month's summary and history.
 *
 * @param {Spreadsheet} ss - The active spreadsheet.
 * @param {number} monthlyTotal - Current month's total Gyftr spend.
 * @param {Object} config - Configuration object.
 */
function updateDashboard(ss, monthlyTotal, config) {
  var dashboard = ss.getSheetByName('Dashboard');
  if (!dashboard) return;

  var remaining = config.monthlyLimit - monthlyTotal;
  var pctUsed = (monthlyTotal / config.monthlyLimit) * 100;

  // Determine status
  var status;
  if (pctUsed >= 100) {
    status = '🚫 Limit Exceeded';
  } else if (pctUsed >= config.alertThreshold * 100) {
    status = '⚠️ Approaching Limit (' + pctUsed.toFixed(1) + '%)';
  } else {
    status = '✅ Within Limit';
  }

  // Format current month display name
  var currentMonth = getCurrentMonthStr();
  var monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  var parts = currentMonth.split('-');
  var displayMonth = monthNames[parseInt(parts[1], 10) - 1] + ' ' + parts[0];

  // Update summary cells (B column, rows 2–9)
  dashboard.getRange('B2').setValue(displayMonth);
  dashboard.getRange('B3').setValue('₹' + formatAmount(monthlyTotal));
  dashboard.getRange('B4').setValue('₹' + formatAmount(config.monthlyLimit));
  dashboard.getRange('B5').setValue('₹' + formatAmount(Math.max(0, remaining)));
  dashboard.getRange('B6').setValue(pctUsed.toFixed(1) + '%');
  dashboard.getRange('B7').setValue(status);
  dashboard.getRange('B8').setValue(
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd MMM yyyy, hh:mm a')
  );

  // Text-based progress bar
  var barLength = 20;
  var filledLength = Math.min(Math.round((pctUsed / 100) * barLength), barLength);
  var bar = '█'.repeat(filledLength) + '░'.repeat(barLength - filledLength);
  dashboard.getRange('B9').setValue(bar);

  // Color-code the status cell
  var statusCell = dashboard.getRange('B7');
  if (pctUsed >= 100) {
    statusCell.setBackground('#FFCDD2').setFontColor('#B71C1C');     // Red
  } else if (pctUsed >= config.alertThreshold * 100) {
    statusCell.setBackground('#FFE0B2').setFontColor('#E65100');     // Orange
  } else if (pctUsed >= 60) {
    statusCell.setBackground('#FFF9C4').setFontColor('#F57F17');     // Yellow
  } else {
    statusCell.setBackground('#C8E6C9').setFontColor('#1B5E20');     // Green
  }

  // Color-code the progress bar
  var barCell = dashboard.getRange('B9');
  if (pctUsed >= 100) {
    barCell.setFontColor('#B71C1C');
  } else if (pctUsed >= config.alertThreshold * 100) {
    barCell.setFontColor('#E65100');
  } else if (pctUsed >= 60) {
    barCell.setFontColor('#F57F17');
  } else {
    barCell.setFontColor('#2E7D32');
  }

  // Update monthly history table
  updateMonthlyHistory(ss, dashboard, config);
}

/**
 * Updates the monthly history table in the Dashboard.
 * Shows each month's total spend and percentage of limit.
 *
 * @param {Spreadsheet} ss - The active spreadsheet.
 * @param {Sheet} dashboard - The Dashboard sheet.
 * @param {Object} config - Configuration object.
 */
function updateMonthlyHistory(ss, dashboard, config) {
  var txnSheet = ss.getSheetByName('Transactions');
  if (!txnSheet || txnSheet.getLastRow() <= 1) return;

  var data = txnSheet.getRange(2, 1, txnSheet.getLastRow() - 1, 7).getValues();

  // Aggregate totals by month
  var monthTotals = {};
  var monthTxnCounts = {};
  for (var i = 0; i < data.length; i++) {
    var month = formatMonthValue(data[i][6]); // Column G
    if (!month) continue;
    var amount = parseFloat(data[i][1]) || 0;
    monthTotals[month] = (monthTotals[month] || 0) + amount;
    monthTxnCounts[month] = (monthTxnCounts[month] || 0) + 1;
  }

  // Sort months descending (most recent first)
  var months = Object.keys(monthTotals).sort().reverse();

  // Write header at row 11
  var historyHeaderRow = 11;
  dashboard.getRange(historyHeaderRow, 1, 1, 4).setValues([['Month', 'Gyftr Spend', '% of Limit', 'Transactions']]);
  dashboard.getRange(historyHeaderRow, 1, 1, 4).setFontWeight('bold').setBackground('#E8EAF6');

  // Clear old history data
  var startRow = historyHeaderRow + 1;
  var lastRow = dashboard.getLastRow();
  if (lastRow >= startRow) {
    dashboard.getRange(startRow, 1, lastRow - startRow + 1, 4).clearContent().clearFormat();
  }

  // Write each month's data
  for (var k = 0; k < months.length; k++) {
    var row = startRow + k;
    var total = monthTotals[months[k]];
    var pct = (total / config.monthlyLimit) * 100;

    dashboard.getRange(row, 1).setValue(months[k]);
    dashboard.getRange(row, 2).setValue('₹' + formatAmount(total));
    dashboard.getRange(row, 3).setValue(pct.toFixed(1) + '%');
    dashboard.getRange(row, 4).setValue(monthTxnCounts[months[k]]);

    // Color-code the percentage
    var pctCell = dashboard.getRange(row, 3);
    if (pct >= 100) {
      pctCell.setFontColor('#B71C1C');
    } else if (pct >= 80) {
      pctCell.setFontColor('#E65100');
    } else {
      pctCell.setFontColor('#1B5E20');
    }
  }
}

// ============================================================
// ALERTS
// ============================================================

/**
 * Sends an alert email when monthly spend is at or above the threshold.
 * Called on every Gyftr transaction above the 80% threshold.
 *
 * @param {Object[]} newTransactions - Array of newly logged transactions.
 * @param {number} monthlyTotal - Current month's total Gyftr spend.
 * @param {Object} config - Configuration object.
 * @param {Spreadsheet} ss - The active spreadsheet.
 */
function sendAlert(newTransactions, monthlyTotal, config, ss) {
  var remaining = config.monthlyLimit - monthlyTotal;
  var pctUsed = (monthlyTotal / config.monthlyLimit * 100).toFixed(1);
  var sheetUrl = ss.getUrl();

  // Build new transactions list
  var txnLines = '';
  for (var i = 0; i < newTransactions.length; i++) {
    var t = newTransactions[i];
    txnLines += '  • ₹' + formatAmount(t.amount) + ' at ' + t.merchant + ' on ' + t.date + '\n';
  }

  var subject = '⚠️ Gyftr Spend Alert — ₹' + formatAmount(monthlyTotal) +
    ' / ₹' + formatAmount(config.monthlyLimit) + ' used (' + pctUsed + '%)';

  var body =
    'Hi,\n\n' +
    'New Gyftr transaction(s) recorded on your HDFC Infinia:\n\n' +
    txnLines + '\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    'Monthly Gyftr Spend:  ₹' + formatAmount(monthlyTotal) + ' / ₹' + formatAmount(config.monthlyLimit) + ' (' + pctUsed + '%)\n' +
    'Remaining Budget:     ₹' + formatAmount(Math.max(0, remaining)) + '\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n';

  if (monthlyTotal >= config.monthlyLimit) {
    body += '🚫 LIMIT EXCEEDED — Further Gyftr purchases will NOT earn accelerated reward points.\n\n';
  } else {
    body += '⚠️ You are approaching the limit. ₹' + formatAmount(remaining) + ' remaining.\n\n';
  }

  body +=
    '📊 View tracker: ' + sheetUrl + '\n\n' +
    '—\nGyftr Spend Tracker (automated)';

  MailApp.sendEmail(config.notificationEmail, subject, body);

  logMessage('INFO', 'Alert sent to ' + config.notificationEmail + '. Monthly total: ₹' + formatAmount(monthlyTotal));
}

// ============================================================
// SETUP & UTILITIES
// ============================================================

/**
 * Creates the full sheet structure: Transactions, Dashboard, Config, _Logs.
 * Run this ONCE during initial setup. Safe to re-run — won't overwrite existing data
 * in Transactions or Config if they already have content.
 */
function setupSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // ─── Transactions sheet ───
  var txnSheet = ss.getSheetByName('Transactions') || ss.insertSheet('Transactions');
  if (txnSheet.getLastRow() === 0 || txnSheet.getRange('A1').getValue() === '') {
    txnSheet.getRange('A1:H1').setValues([[
      'Date', 'Amount', 'Merchant', 'Card Last 4', 'Email Subject', 'Message ID', 'Month', 'Processed At',
    ]]);
    txnSheet.getRange('A1:H1').setFontWeight('bold').setBackground('#E8EAF6');
    txnSheet.setFrozenRows(1);
    txnSheet.setColumnWidth(1, 130);
    txnSheet.setColumnWidth(2, 100);
    txnSheet.setColumnWidth(3, 220);
    txnSheet.setColumnWidth(4, 100);
    txnSheet.setColumnWidth(5, 300);
    txnSheet.setColumnWidth(6, 180);
    txnSheet.setColumnWidth(7, 100);
    txnSheet.setColumnWidth(8, 180);
  }

  // ─── Dashboard sheet ───
  var dashboard = ss.getSheetByName('Dashboard') || ss.insertSheet('Dashboard');
  dashboard.clear();

  var labels = [
    ['📊 Gyftr Spend Tracker', ''],
    ['Current Month', '—'],
    ['Total Gyftr Spend', '₹0'],
    ['Monthly Limit', '₹22,500'],
    ['Remaining', '₹22,500'],
    ['% Used', '0.0%'],
    ['Status', '✅ Within Limit'],
    ['Last Updated', 'Not yet run'],
    ['Progress', '░░░░░░░░░░░░░░░░░░░░'],
  ];
  dashboard.getRange(1, 1, labels.length, 2).setValues(labels);

  // Title formatting
  dashboard.getRange('A1:B1').setFontWeight('bold').setFontSize(14).merge();
  dashboard.getRange('A1').setValue('📊 Gyftr Spend Tracker');
  // Label column formatting
  dashboard.getRange('A2:A9').setFontWeight('bold').setFontColor('#555555');
  // Status cell default
  dashboard.getRange('B7').setBackground('#C8E6C9').setFontColor('#1B5E20');
  // Column widths
  dashboard.setColumnWidth(1, 180);
  dashboard.setColumnWidth(2, 280);
  dashboard.setColumnWidth(3, 120);
  dashboard.setColumnWidth(4, 120);

  // ─── Config sheet ───
  var configSheet = ss.getSheetByName('Config') || ss.insertSheet('Config');
  if (configSheet.getLastRow() === 0 || configSheet.getRange('A1').getValue() === '') {
    var configData = [
      ['Key', 'Value', 'Description'],
      ['MONTHLY_LIMIT', 22500, 'Max monthly Gyftr spend for accelerated RP (₹)'],
      ['ALERT_THRESHOLD', 0.8, 'Alert when spend reaches this fraction of limit (0.8 = 80%)'],
      ['NOTIFICATION_EMAIL', Session.getActiveUser().getEmail(), 'Email address for spend alerts'],
      ['MERCHANT_KEYWORDS', 'GYFTR,VOUCHAGRAM,SMARTBUY', 'Comma-separated merchant name keywords to match'],
      ['GMAIL_LABEL', 'HDFC_CC_Transactions', 'Gmail label to scan for new transaction emails'],
      ['PROCESSED_LABEL', 'HDFC_CC_Processed', 'Gmail label applied after an email is processed'],
    ];
    configSheet.getRange(1, 1, configData.length, 3).setValues(configData);
    configSheet.getRange('A1:C1').setFontWeight('bold').setBackground('#E8EAF6');
    configSheet.setFrozenRows(1);
    configSheet.setColumnWidth(1, 200);
    configSheet.setColumnWidth(2, 280);
    configSheet.setColumnWidth(3, 400);
  }

  // ─── _Logs sheet (hidden) ───
  var logsSheet = ss.getSheetByName('_Logs') || ss.insertSheet('_Logs');
  if (logsSheet.getLastRow() === 0 || logsSheet.getRange('A1').getValue() === '') {
    logsSheet.getRange('A1:C1').setValues([['Timestamp', 'Level', 'Message']]);
    logsSheet.getRange('A1:C1').setFontWeight('bold');
    logsSheet.setColumnWidth(1, 180);
    logsSheet.setColumnWidth(2, 80);
    logsSheet.setColumnWidth(3, 600);
    logsSheet.hideSheet();
  }

  // Remove default Sheet1 if it exists and is empty
  var sheet1 = ss.getSheetByName('Sheet1');
  if (sheet1) {
    try {
      if (sheet1.getLastRow() === 0) {
        ss.deleteSheet(sheet1);
      }
    } catch (e) {
      // Can't delete last sheet — ignore
    }
  }

  // Reorder: Dashboard first
  ss.setActiveSheet(dashboard);
  ss.moveActiveSheet(1);

  SpreadsheetApp.getUi().alert(
    '✅ Setup complete!\n\n' +
    'Sheets created: Dashboard, Transactions, Config, _Logs\n\n' +
    'Next steps:\n' +
    '1. Check your email in the Config sheet\n' +
    '2. Run setupTrigger() from the 🎯 Gyftr Tracker menu\n' +
    '3. Create the Gmail filter (see setup-guide.md)'
  );
}

/**
 * Installs a time-based trigger to run processNewEmails() every 30 minutes.
 * Removes any existing triggers for this function first to avoid duplicates.
 */
function setupTrigger() {
  // Remove existing triggers for processNewEmails
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'processNewEmails') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  // Create new 30-minute trigger
  ScriptApp.newTrigger('processNewEmails')
    .timeBased()
    .everyMinutes(30)
    .create();

  SpreadsheetApp.getUi().alert(
    '✅ Trigger installed!\n\n' +
    'processNewEmails() will run automatically every 30 minutes.\n\n' +
    'You can also run it manually from the 🎯 Gyftr Tracker menu.'
  );
}

/**
 * Adds a custom menu to the Google Sheet toolbar.
 * This runs automatically when the sheet is opened.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🎯 Gyftr Tracker')
    .addItem('▶️ Process New Emails Now', 'processNewEmails')
    .addItem('📊 Refresh Dashboard', 'refreshDashboard')
    .addSeparator()
    .addItem('⚙️ Setup Sheets', 'setupSheet')
    .addItem('⏰ Setup Trigger (30 min)', 'setupTrigger')
    .addItem('📋 View Logs', 'showLogs')
    .addToUi();
}

/**
 * Manually refreshes the Dashboard without processing new emails.
 * Useful for re-calculating totals after manual edits.
 */
function refreshDashboard() {
  var config = getConfig();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var txnSheet = ss.getSheetByName('Transactions');
  var currentMonth = getCurrentMonthStr();
  var monthlyTotal = getMonthlyTotal(txnSheet, currentMonth);
  updateDashboard(ss, monthlyTotal, config);
  SpreadsheetApp.getUi().alert(
    '📊 Dashboard refreshed!\n\n' +
    'Current month (' + currentMonth + '): ₹' + formatAmount(monthlyTotal) + ' / ₹' + formatAmount(config.monthlyLimit)
  );
}

/**
 * Shows the _Logs sheet (unhides it temporarily).
 */
function showLogs() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var logsSheet = ss.getSheetByName('_Logs');
  if (logsSheet) {
    logsSheet.showSheet();
    ss.setActiveSheet(logsSheet);
  } else {
    SpreadsheetApp.getUi().alert('No _Logs sheet found.');
  }
}

/**
 * Formats a number with commas for readability.
 * e.g. 22500 → "22,500", 1349.10 → "1,349.10"
 *
 * @param {number} amount - The number to format.
 * @returns {string} Formatted string.
 */
function formatAmount(amount) {
  if (amount === undefined || amount === null) return '0';
  var num = Math.abs(amount);
  // Preserve decimals if present, otherwise show whole number
  var str = (num % 1 === 0) ? num.toString() : num.toFixed(2);
  var parts = str.split('.');
  // Add commas to integer part (standard grouping)
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (amount < 0 ? '-' : '') + parts.join('.');
}

/**
 * Logs a message to the _Logs sheet with timestamp and level.
 *
 * @param {string} level - Log level: 'INFO', 'WARN', 'ERROR'.
 * @param {string} message - Log message.
 */
function logMessage(level, message) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var logsSheet = ss.getSheetByName('_Logs');
    if (logsSheet) {
      logsSheet.appendRow([new Date(), level, message]);
    }
  } catch (e) {
    // Can't log — fail silently
    console.error('logMessage failed: ' + e.message);
  }
}

/**
 * Normalizes any Month column value to a "YYYY-MM" string.
 * Google Sheets often auto-converts string dates like "2026-07" to Date objects when read.
 *
 * @param {*} val - Cell value to format.
 * @returns {string} Normalized YYYY-MM string.
 */
function formatMonthValue(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM');
  }
  var valStr = val.toString().trim();
  if (/^\d{4}-\d{2}$/.test(valStr)) {
    return valStr;
  }
  var parsed = new Date(valStr);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'yyyy-MM');
  }
  return valStr;
}
