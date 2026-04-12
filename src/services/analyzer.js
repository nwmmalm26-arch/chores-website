const logger = require('../logger');
const { getWalletAccuracy } = require('../db/queries');

const TRUST_WEIGHTS = { high: 1.0, medium: 0.7, low: 0.4 };
const CLUSTER_THRESHOLD = 3;
const BOT_TIME_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const BOT_AMOUNT_TOLERANCE = 0.001; // 0.1% tolerance for "identical" amounts

/**
 * Detect clusters: 3+ trusted wallets betting on the same outcome.
 * @param {Object} positionsByWallet - { address: { name, trust_level, positions: [...] } }
 * @param {Array} markets - active markets for cross-referencing
 * @returns {Array} cluster signals
 */
function detectClusters(positionsByWallet, markets) {
  // Group positions by (conditionId or tokenId, outcome direction)
  const groups = {};

  for (const [address, walletData] of Object.entries(positionsByWallet)) {
    if (!walletData.positions || !walletData.positions.length) continue;

    for (const pos of walletData.positions) {
      const amount = parseFloat(pos.amount || 0);
      if (amount <= 0) continue;

      const key = pos.tokenId || pos.token_id;
      if (!key) continue;

      if (!groups[key]) groups[key] = [];
      groups[key].push({
        address,
        name: walletData.name,
        trust_level: walletData.trust_level,
        amount,
        avgPrice: parseFloat(pos.avgPrice || pos.avg_price || 0),
      });
    }
  }

  const clusters = [];
  for (const [tokenId, wallets] of Object.entries(groups)) {
    // Only count trusted wallets (not bots)
    const trusted = wallets.filter(w => w.trust_level && w.trust_level !== 'bot');
    if (trusted.length < CLUSTER_THRESHOLD) continue;

    // Find matching market
    const market = markets.find(m =>
      m.tokens && m.tokens.includes(tokenId)
    );

    const totalWeight = trusted.reduce((sum, w) => {
      const trustW = TRUST_WEIGHTS[w.trust_level] || 0.5;
      return sum + trustW;
    }, 0);

    clusters.push({
      tokenId,
      conditionId: market?.conditionId || null,
      question: market?.question || 'Unknown market',
      volume: market?.volume || 0,
      outcomePrices: market?.outcomePrices || null,
      walletCount: trusted.length,
      wallets: trusted.map(w => ({
        address: w.address,
        name: w.name,
        trust_level: w.trust_level,
        amount: w.amount,
        avgPrice: w.avgPrice,
      })),
      totalWeight,
      avgWeight: totalWeight / trusted.length,
    });
  }

  logger.info(`Detected ${clusters.length} cluster signals (threshold: ${CLUSTER_THRESHOLD}+ wallets)`);
  return clusters;
}

/**
 * Detect bot patterns: identical amounts within short time windows.
 * @param {Array} positions - all recent positions from bot_watchlist wallets
 * @param {Array} botWatchlist - bot wallet configs
 * @returns {Object} { flaggedAddresses: Set, patterns: [...] }
 */
function detectBotPatterns(positions, botWatchlist) {
  const botAddresses = new Set(botWatchlist.map(b => b.address.toLowerCase()));
  const flagged = new Set();
  const patterns = [];

  // Group bot positions by tokenId
  const botPositions = positions.filter(p =>
    botAddresses.has(p.wallet_address?.toLowerCase())
  );

  const byToken = {};
  for (const p of botPositions) {
    const key = p.token_id || p.tokenId;
    if (!key) continue;
    if (!byToken[key]) byToken[key] = [];
    byToken[key].push(p);
  }

  for (const [tokenId, posGroup] of Object.entries(byToken)) {
    if (posGroup.length < 2) continue;

    // Check for identical amounts
    const amounts = posGroup.map(p => parseFloat(p.amount || 0));
    const timestamps = posGroup.map(p => new Date(p.scanned_at || p.timestamp).getTime());

    // Check if all amounts are nearly identical
    const avgAmount = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const allSimilar = amounts.every(a =>
      Math.abs(a - avgAmount) / avgAmount < BOT_AMOUNT_TOLERANCE
    );

    // Check if timestamps are within window
    const timeSpread = Math.max(...timestamps) - Math.min(...timestamps);
    const tightTiming = timeSpread < BOT_TIME_WINDOW_MS;

    if (allSimilar && tightTiming) {
      for (const p of posGroup) {
        flagged.add(p.wallet_address?.toLowerCase());
      }
      patterns.push({
        tokenId,
        walletCount: posGroup.length,
        avgAmount,
        timeSpreadMs: timeSpread,
        reason: 'Identical amounts within tight time window',
      });
    }
  }

  if (patterns.length > 0) {
    logger.warn(`Detected ${patterns.length} bot patterns across ${flagged.size} wallets`);
  }

  return { flaggedAddresses: flagged, patterns };
}

/**
 * Calculate weight for a wallet based on historical accuracy.
 * @param {string} walletAddress
 * @returns {number} weight between 0 and 1
 */
function calculateWalletWeight(walletAddress) {
  const accuracy = getWalletAccuracy(walletAddress);
  const trustWeight = accuracy.ratio; // defaults to 0.5 for new wallets
  logger.debug(`Wallet ${walletAddress} accuracy: ${accuracy.correct}/${accuracy.total} = ${trustWeight}`);
  return trustWeight;
}

/**
 * Aggregate signals: enrich clusters with accuracy weights and bot flags.
 */
function aggregateSignals(clusters, botFlags, walletConfig) {
  return clusters.map(cluster => {
    // Filter out flagged bot addresses
    const cleanWallets = cluster.wallets.filter(w =>
      !botFlags.flaggedAddresses.has(w.address.toLowerCase())
    );

    if (cleanWallets.length < CLUSTER_THRESHOLD) return null;

    // Add accuracy weights
    const enrichedWallets = cleanWallets.map(w => {
      const accuracyWeight = calculateWalletWeight(w.address);
      const trustWeight = TRUST_WEIGHTS[w.trust_level] || 0.5;
      return {
        ...w,
        accuracyWeight,
        combinedWeight: trustWeight * accuracyWeight,
      };
    });

    const totalCombinedWeight = enrichedWallets.reduce(
      (sum, w) => sum + w.combinedWeight, 0
    );

    return {
      ...cluster,
      wallets: enrichedWallets,
      walletCount: enrichedWallets.length,
      totalCombinedWeight,
      botPatternsNearby: botFlags.patterns.filter(p => p.tokenId === cluster.tokenId),
    };
  }).filter(Boolean);
}

module.exports = {
  detectClusters,
  detectBotPatterns,
  calculateWalletWeight,
  aggregateSignals,
};
