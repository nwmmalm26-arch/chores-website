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
  // Try Gamma API first, fall back to CLOB API
  try {
    return await fetchFromGamma(minVolume);
  } catch (err) {
    logger.warn(`Gamma API failed (${err.message}), falling back to CLOB API...`);
    return await fetchFromClob(minVolume);
  }
}

async function fetchFromGamma(minVolume) {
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

      // Debug: log first market to see actual field names
      if (offset === 0 && data.length > 0) {
        const sample = data[0];
        logger.info(`[Gamma] Sample market fields: ${Object.keys(sample).join(', ')}`);
        logger.info(`[Gamma] Sample: question="${sample.question}", volume="${sample.volume}", volumeNum="${sample.volumeNum}", liquidity="${sample.liquidity}", volume24hr="${sample.volume24hr}"`);
      }

      for (const m of data) {
        const vol = parseFloat(m.volume || m.volumeNum || m.volume24hr || 0);
        if (vol >= minVolume) {
          markets.push(normalizeMarket(m));
        } else {
          hasMore = false;
          break;
        }
      }

      offset += limit;
      if (data.length < limit) hasMore = false;
    }

    logger.info(`[Gamma] Fetched ${markets.length} active markets with volume >= $${minVolume}`);
    return markets;
  }, { retries: 2, delay: 2000, label: 'Gamma getActiveMarkets' });
}

async function fetchFromClob(minVolume) {
  return withRetry(async () => {
    const markets = [];
    let cursor = 'MA=='; // base64("0") - initial cursor
    const END_CURSOR = 'LTE='; // base64("-1")

    while (cursor !== END_CURSOR) {
      const { data } = await axios.get(`${CLOB_BASE}/markets`, {
        params: { next_cursor: cursor },
        headers: HTTP_HEADERS,
        timeout: 15000,
      });

      if (!data || !data.data || !data.data.length) break;

      for (const m of data.data) {
        if (!m.active) continue;
        const vol = parseFloat(m.volume || m.volumeNum || 0);
        if (vol >= minVolume) {
          markets.push(normalizeMarket(m));
        }
      }

      cursor = data.next_cursor || END_CURSOR;
      // Safety: stop after too many pages
      if (markets.length > 5000) break;
    }

    logger.info(`[CLOB] Fetched ${markets.length} active markets with volume >= $${minVolume}`);
    return markets;
  }, { retries: 2, delay: 2000, label: 'CLOB getActiveMarkets' });
}

function normalizeMarket(m) {
  // Handle both Gamma and CLOB response formats
  const tokens = [];
  if (m.clobTokenIds) {
    if (typeof m.clobTokenIds === 'string') {
      try { tokens.push(...JSON.parse(m.clobTokenIds)); } catch (e) { /* ignore */ }
    } else if (Array.isArray(m.clobTokenIds)) {
      tokens.push(...m.clobTokenIds);
    }
  }
  if (m.tokens && Array.isArray(m.tokens)) {
    for (const t of m.tokens) {
      if (t.token_id) tokens.push(t.token_id);
    }
  }

  return {
    conditionId: m.conditionId || m.condition_id,
    question: m.question,
    volume: parseFloat(m.volume || m.volumeNum || m.volume24hr || 0),
    outcomePrices: m.outcomePrices,
    outcomes: m.outcomes,
    endDate: m.endDate || m.end_date_iso,
    slug: m.slug,
    tokens,
  };
}

async function getMarketDetails(conditionId) {
  return withRetry(async () => {
    const { data } = await axios.get(`${CLOB_BASE}/markets/${conditionId}`, {
      headers: HTTP_HEADERS,
      timeout: 10000,
    });
    return data;
  }, { retries: 2, delay: 1000, label: 'Polymarket getMarketDetails' });
}

module.exports = { getActiveMarkets, getMarketDetails };
