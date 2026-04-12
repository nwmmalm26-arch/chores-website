const { Telegraf } = require('telegraf');
const logger = require('../logger');

let bot;

function getBot() {
  if (!bot) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN not set');
    bot = new Telegraf(token);
  }
  return bot;
}

function getChatId() {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!chatId) throw new Error('TELEGRAM_CHAT_ID not set');
  return chatId;
}

async function sendAlert(rec, market) {
  if (rec.confidence < 70) {
    logger.debug(`Skipping Telegram alert: confidence ${rec.confidence}% < 70%`);
    return false;
  }

  try {
    const emoji = rec.rec === 'YES' ? '\u2705' : rec.rec === 'NO' ? '\u274C' : '\u26A0\uFE0F';
    const walletList = market.wallets
      ? market.wallets.map(w => `  - ${w.name} (${w.trust_level})`).join('\n')
      : `  ${market.walletCount || '?'} wallets`;

    const msg = [
      `${emoji} *Whale Signal Detected*`,
      '',
      `*Market:* ${escapeMarkdown(market.question || 'Unknown')}`,
      `*Recommendation:* ${rec.rec}`,
      `*Confidence:* ${rec.confidence}%`,
      `*Reason:* ${escapeMarkdown(rec.reason || 'N/A')}`,
      `*Volume:* $${formatNumber(market.volume || 0)}`,
      '',
      `*Wallets in cluster:*`,
      walletList,
    ].join('\n');

    await getBot().telegram.sendMessage(getChatId(), msg, { parse_mode: 'Markdown' });
    logger.info(`Telegram alert sent: ${rec.rec} (${rec.confidence}%) for "${market.question}"`);
    return true;
  } catch (err) {
    logger.error('Failed to send Telegram alert:', err.message);
    return false;
  }
}

async function sendError(errorMessage) {
  try {
    await getBot().telegram.sendMessage(
      getChatId(),
      `\u26A0\uFE0F *Whale Tracker Error*\n\n${escapeMarkdown(errorMessage)}`,
      { parse_mode: 'Markdown' }
    );
  } catch (err) {
    logger.error('Failed to send Telegram error notification:', err.message);
  }
}

function escapeMarkdown(text) {
  return String(text).replace(/[_*[\]()~`>#+\-=|{}.!]/g, '\\$&');
}

function formatNumber(num) {
  return num.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

module.exports = { sendAlert, sendError };
