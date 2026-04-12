const { Client } = require('@notionhq/client');
const logger = require('../logger');

let notion;

function getClient() {
  if (!notion) {
    const apiKey = process.env.NOTION_API_KEY;
    if (!apiKey) throw new Error('NOTION_API_KEY not set');
    notion = new Client({ auth: apiKey });
  }
  return notion;
}

function getDatabaseId() {
  const dbId = process.env.NOTION_DATABASE_ID;
  if (!dbId) throw new Error('NOTION_DATABASE_ID not set');
  return dbId;
}

async function logRecommendation(rec, market, walletNames) {
  try {
    const client = getClient();
    const dbId = getDatabaseId();

    await client.pages.create({
      parent: { database_id: dbId },
      properties: {
        'Market': {
          title: [{ text: { content: (market.question || 'Unknown').slice(0, 200) } }],
        },
        'Recommendation': {
          select: { name: rec.rec },
        },
        'Confidence': {
          number: rec.confidence,
        },
        'Reason': {
          rich_text: [{ text: { content: (rec.reason || 'N/A').slice(0, 2000) } }],
        },
        'Wallets': {
          rich_text: [{ text: { content: (walletNames || []).join(', ').slice(0, 2000) } }],
        },
        'Timestamp': {
          date: { start: new Date().toISOString() },
        },
        'Market ID': {
          rich_text: [{ text: { content: (market.conditionId || '').slice(0, 200) } }],
        },
      },
    });

    logger.info(`Notion entry created for "${market.question}" - ${rec.rec} (${rec.confidence}%)`);
    return true;
  } catch (err) {
    logger.error('Failed to log to Notion:', err.message);
    return false;
  }
}

module.exports = { logRecommendation };
