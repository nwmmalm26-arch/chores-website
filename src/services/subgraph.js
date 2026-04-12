const axios = require('axios');
const logger = require('../logger');
const { withRetry } = require('../utils/retry');

const SUBGRAPH_URL = process.env.SUBGRAPH_URL ||
  'https://api.thegraph.com/subgraphs/name/polymarket/polymarket-matic-pnl';

async function getWalletPositions(address) {
  return withRetry(async () => {
    const query = `{
      userPositions(
        where: { user: "${address.toLowerCase()}" }
        first: 100
        orderBy: totalBought
        orderDirection: desc
      ) {
        id
        tokenId
        amount
        avgPrice
        realizedPnl
        totalBought
      }
    }`;

    const { data } = await axios.post(SUBGRAPH_URL, { query }, { timeout: 15000 });

    if (data.errors) {
      logger.warn(`Subgraph errors for ${address}:`, data.errors);
    }

    const positions = data.data?.userPositions || [];
    logger.debug(`Fetched ${positions.length} positions for wallet ${address}`);
    return positions;
  }, { retries: 2, delay: 1500, label: `Subgraph positions for ${address}` });
}

async function getRecentTrades(address, sinceTimestamp) {
  return withRetry(async () => {
    const query = `{
      userPositions(
        where: { user: "${address.toLowerCase()}", lastUpdated_gte: ${sinceTimestamp} }
        first: 50
        orderBy: lastUpdated
        orderDirection: desc
      ) {
        id
        tokenId
        amount
        avgPrice
        realizedPnl
        totalBought
        lastUpdated
      }
    }`;

    const { data } = await axios.post(SUBGRAPH_URL, { query }, { timeout: 15000 });
    return data.data?.userPositions || [];
  }, { retries: 2, delay: 1500, label: `Subgraph recent trades for ${address}` });
}

module.exports = { getWalletPositions, getRecentTrades };
