const axios = require('axios');
const logger = require('../logger');
const { withRetry } = require('../utils/retry');

const GAMMA_BASE = 'https://gamma-api.polymarket.com';
const DATA_API_BASE = 'https://data-api.polymarket.com';

const HTTP_HEADERS = {
  'User-Agent': 'polymarket-whale-tracker/1.0',
  'Accept': 'application/json',
};

async function getWalletPositions(address) {
  // Try multiple APIs — The Graph hosted service is dead
  const apis = [
    { name: 'Data API', fn: () => fetchFromDataApi(address) },
    { name: 'Gamma API', fn: () => fetchFromGamma(address) },
  ];

  for (const api of apis) {
    try {
      const positions = await api.fn();
      if (positions.length > 0) {
        logger.info(`[${api.name}] Fetched ${positions.length} positions for ${address.slice(0, 10)}...`);
      }
      return positions;
    } catch (err) {
      logger.debug(`${api.name} failed for ${address.slice(0, 10)}...: ${err.message}`);
    }
  }

  logger.warn(`All position APIs failed for ${address.slice(0, 10)}...`);
  return [];
}

async function fetchFromDataApi(address) {
  return withRetry(async () => {
    const { data } = await axios.get(`${DATA_API_BASE}/positions`, {
      params: { user: address.toLowerCase() },
      headers: HTTP_HEADERS,
      timeout: 15000,
    });

    if (!data || !Array.isArray(data)) return [];

    return data.map(p => ({
      tokenId: p.asset || p.token_id || p.tokenId,
      amount: String(p.size || p.amount || 0),
      avgPrice: String(p.avgPrice || p.avg_price || 0),
      realizedPnl: String(p.realizedPnl || p.pnl || 0),
      totalBought: String(p.totalBought || p.cost || 0),
      conditionId: p.conditionId || p.condition_id || null,
      outcome: p.outcome || null,
      market: p.title || p.question || null,
    }));
  }, { retries: 2, delay: 1500, label: `DataAPI positions ${address.slice(0, 10)}` });
}

async function fetchFromGamma(address) {
  return withRetry(async () => {
    const { data } = await axios.get(`${GAMMA_BASE}/positions`, {
      params: { user: address.toLowerCase() },
      headers: HTTP_HEADERS,
      timeout: 15000,
    });

    if (!data || !Array.isArray(data)) return [];

    return data.map(p => ({
      tokenId: p.asset || p.token_id || p.tokenId,
      amount: String(p.size || p.amount || 0),
      avgPrice: String(p.avgPrice || p.avg_price || 0),
      realizedPnl: String(p.realizedPnl || 0),
      totalBought: String(p.totalBought || 0),
      conditionId: p.conditionId || p.condition_id || null,
      outcome: p.outcome || null,
      market: p.title || p.question || null,
    }));
  }, { retries: 2, delay: 1500, label: `Gamma positions ${address.slice(0, 10)}` });
}

async function getRecentTrades(address, sinceTimestamp) {
  try {
    const { data } = await axios.get(`${DATA_API_BASE}/activity`, {
      params: {
        user: address.toLowerCase(),
        startDate: new Date(sinceTimestamp * 1000).toISOString(),
      },
      headers: HTTP_HEADERS,
      timeout: 15000,
    });
    return data || [];
  } catch (err) {
    logger.debug(`Failed to fetch recent trades for ${address.slice(0, 10)}...: ${err.message}`);
    return [];
  }
}

module.exports = { getWalletPositions, getRecentTrades };
