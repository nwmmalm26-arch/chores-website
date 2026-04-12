const axios = require('axios');
const logger = require('../logger');
const { withRetry } = require('../utils/retry');

const GAMMA_BASE = 'https://gamma-api.polymarket.com';
const CLOB_BASE = 'https://clob.polymarket.com';

const HTTP_HEADERS = {
  'User-Agent': 'polymarket-whale-tracker/1.0',
  'Accept': 'application/json',
};

async function getActiveMarkets(minVolume = 50000) {
  return withRetry(async () => {
    const markets = [];
    let offset = 0;
    const limit = 100;
    let hasMore = true;

    while (hasMore) {
      const { data } = await axios.get(`${GAMMA_BASE}/markets`, {
        params: {
          active: true,
          closed: false,
          limit,
          offset,
          order: 'volume',
          ascending: false,
        },
        headers: HTTP_HEADERS,
        timeout: 15000,
      });

      if (!data || !data.length) break;

      for (const m of data) {
        const vol = parseFloat(m.volume || 0);
        if (vol >= minVolume) {
          markets.push({
            conditionId: m.conditionId || m.condition_id,
            question: m.question,
            volume: vol,
            outcomePrices: m.outcomePrices,
            outcomes: m.outcomes,
            endDate: m.endDate || m.end_date_iso,
            slug: m.slug,
            tokens: m.clobTokenIds || [],
          });
        } else {
          // sorted desc by volume — once below threshold, stop
          hasMore = false;
          break;
        }
      }

      offset += limit;
      if (data.length < limit) hasMore = false;
    }

    logger.info(`Fetched ${markets.length} active markets with volume >= $${minVolume}`);
    return markets;
  }, { retries: 3, delay: 2000, label: 'Polymarket getActiveMarkets' });
}

async function getMarketDetails(conditionId) {
  return withRetry(async () => {
    const { data } = await axios.get(`${CLOB_BASE}/markets/${conditionId}`, {
      timeout: 10000,
    });
    return data;
  }, { retries: 2, delay: 1000, label: 'Polymarket getMarketDetails' });
}

module.exports = { getActiveMarkets, getMarketDetails };
