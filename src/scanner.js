const fs = require('fs');
const path = require('path');
const logger = require('./logger');
const { initDb } = require('./db');
const queries = require('./db/queries');
const polymarket = require('./services/polymarket');
const subgraph = require('./services/subgraph');
const blockchain = require('./services/blockchain');
const analyzer = require('./services/analyzer');
const groq = require('./services/groq');
const telegram = require('./services/telegram');
const notion = require('./services/notion');

const WALLETS_PATH = path.join(__dirname, '..', 'config', 'wallets.json');
const MAX_CONCURRENCY = 3;

function loadWalletConfig() {
  const raw = fs.readFileSync(WALLETS_PATH, 'utf-8');
  return JSON.parse(raw);
}

/**
 * Run promises with a concurrency limit.
 */
async function pooled(tasks, concurrency) {
  const results = [];
  const executing = new Set();

  for (const task of tasks) {
    const p = task().then(result => {
      executing.delete(p);
      return result;
    });
    executing.add(p);
    results.push(p);

    if (executing.size >= concurrency) {
      await Promise.race(executing);
    }
  }

  return Promise.allSettled(results);
}

async function runScan() {
  const startedAt = new Date().toISOString();
  const start = Date.now();
  const errors = [];
  let marketsScanned = 0;
  let walletsChecked = 0;
  let signalsFound = 0;
  let recommendationsMade = 0;
  let alertsSent = 0;

  try {
    initDb();

    // 1. Fetch active markets
    logger.info('--- Scan cycle starting ---');
    let markets = [];
    try {
      markets = await polymarket.getActiveMarkets(50000);
      marketsScanned = markets.length;
    } catch (err) {
      logger.error('Failed to fetch markets:', err.message);
      errors.push(`Markets fetch failed: ${err.message}`);
      // Can't proceed without markets
      logScanResult({ marketsScanned, walletsChecked, signalsFound, recommendationsMade, alertsSent, errors, start, startedAt });
      return;
    }

    // 2. Load wallet config (hot-reload from disk)
    const walletConfig = loadWalletConfig();
    const allWallets = [
      ...walletConfig.whale_wallets.map(w => ({ ...w, type: 'whale' })),
      ...walletConfig.bot_watchlist.map(w => ({ ...w, type: 'bot', trust_level: 'bot' })),
    ];
    walletsChecked = allWallets.length;

    // 3. Fetch positions for all wallets (concurrent, limited)
    const positionsByWallet = {};
    const allPositionsFlat = [];

    const walletTasks = allWallets.map(wallet => async () => {
      try {
        // Fetch from subgraph
        const positions = await subgraph.getWalletPositions(wallet.address);

        // Optionally verify a few positions on-chain
        for (const pos of positions.slice(0, 3)) {
          try {
            const onChainBalance = await blockchain.getPositionBalance(wallet.address, pos.tokenId);
            pos.onChainBalance = onChainBalance;
          } catch (err) {
            logger.debug(`On-chain check failed for ${wallet.name}/${pos.tokenId}: ${err.message}`);
          }
        }

        positionsByWallet[wallet.address] = {
          name: wallet.name,
          trust_level: wallet.trust_level || (wallet.is_bot ? 'bot' : 'medium'),
          positions,
        };

        // Store positions in DB
        for (const pos of positions) {
          const market = markets.find(m => m.tokens && m.tokens.includes(pos.tokenId));
          try {
            queries.insertPosition({
              wallet_address: wallet.address,
              wallet_name: wallet.name,
              token_id: pos.tokenId,
              condition_id: market?.conditionId || null,
              outcome: null,
              amount: pos.amount || '0',
              avg_price: pos.avgPrice || null,
              market_question: market?.question || null,
            });
          } catch (dbErr) {
            // UNIQUE constraint violations are fine (duplicate scans)
            if (!dbErr.message.includes('UNIQUE')) {
              logger.warn(`DB insert failed for position: ${dbErr.message}`);
            }
          }
        }

        // Collect flat positions for bot detection
        for (const pos of positions) {
          allPositionsFlat.push({
            wallet_address: wallet.address,
            token_id: pos.tokenId,
            amount: pos.amount,
            scanned_at: new Date().toISOString(),
          });
        }

        return { wallet: wallet.name, positionCount: positions.length };
      } catch (err) {
        logger.warn(`Failed to fetch positions for ${wallet.name}: ${err.message}`);
        errors.push(`Wallet ${wallet.name}: ${err.message}`);
        return { wallet: wallet.name, positionCount: 0, error: err.message };
      }
    });

    await pooled(walletTasks, MAX_CONCURRENCY);

    // 4. Run analysis
    logger.info('Running signal analysis...');

    const clusters = analyzer.detectClusters(positionsByWallet, markets);
    const botFlags = analyzer.detectBotPatterns(allPositionsFlat, walletConfig.bot_watchlist);
    const signals = analyzer.aggregateSignals(clusters, botFlags, walletConfig);
    signalsFound = signals.length;

    // 5. Process each signal
    for (const signal of signals) {
      try {
        // Deduplication check
        const existing = queries.getRecentRecommendationForMarket(signal.conditionId, 60);
        if (existing) {
          logger.info(`Skipping duplicate signal for market "${signal.question}" (last rec ${existing.created_at})`);
          continue;
        }

        // Send to Groq for analysis
        const rec = await groq.analyzeSignal({
          market: {
            question: signal.question,
            volume: signal.volume,
            outcomePrices: signal.outcomePrices,
          },
          cluster: {
            walletCount: signal.walletCount,
            totalCombinedWeight: signal.totalCombinedWeight,
            wallets: signal.wallets.map(w => ({
              name: w.name,
              trust_level: w.trust_level,
              amount: w.amount,
              avgPrice: w.avgPrice,
              accuracyWeight: w.accuracyWeight,
            })),
          },
          botPatterns: signal.botPatternsNearby,
        });

        // Store recommendation in DB
        const walletAddresses = signal.wallets.map(w => w.address);
        const walletNames = signal.wallets.map(w => w.name);
        const dbResult = queries.insertRecommendation({
          condition_id: signal.conditionId,
          market_question: signal.question,
          recommendation: rec.rec,
          confidence: rec.confidence,
          reason: rec.reason,
          wallet_cluster: walletAddresses,
          signal_data: signal,
        });
        const recId = dbResult.lastInsertRowid;
        recommendationsMade++;

        // Insert accuracy tracking entries
        for (const wallet of signal.wallets) {
          queries.insertAccuracy({
            recommendation_id: recId,
            wallet_address: wallet.address,
            condition_id: signal.conditionId,
            predicted_outcome: signal.tokenId,
          });
        }

        // Send Telegram alert if confidence > 70
        if (rec.confidence > 70) {
          const sent = await telegram.sendAlert(rec, {
            question: signal.question,
            volume: signal.volume,
            walletCount: signal.walletCount,
            wallets: signal.wallets,
          });
          if (sent) {
            queries.updateRecommendationTelegram(recId);
            alertsSent++;
          }
        }

        // Log to Notion
        const notionLogged = await notion.logRecommendation(rec, {
          question: signal.question,
          conditionId: signal.conditionId,
        }, walletNames);
        if (notionLogged) {
          queries.updateRecommendationNotion(recId);
        }

      } catch (err) {
        logger.error(`Signal processing failed for "${signal.question}":`, err.message);
        errors.push(`Signal "${signal.question}": ${err.message}`);
      }
    }

  } catch (err) {
    logger.error('Scan cycle failed:', err.message);
    errors.push(`Scan failed: ${err.message}`);
  }

  logScanResult({ marketsScanned, walletsChecked, signalsFound, recommendationsMade, alertsSent, errors, start, startedAt });
}

function logScanResult({ marketsScanned, walletsChecked, signalsFound, recommendationsMade, alertsSent, errors, start, startedAt }) {
  const durationMs = Date.now() - start;

  queries.insertScanLog({
    markets_scanned: marketsScanned,
    wallets_checked: walletsChecked,
    signals_found: signalsFound,
    recommendations_made: recommendationsMade,
    alerts_sent: alertsSent,
    errors,
    duration_ms: durationMs,
    started_at: startedAt,
  });

  logger.info(`--- Scan complete in ${durationMs}ms ---`);
  logger.info(`  Markets: ${marketsScanned} | Wallets: ${walletsChecked} | Signals: ${signalsFound}`);
  logger.info(`  Recommendations: ${recommendationsMade} | Alerts: ${alertsSent} | Errors: ${errors.length}`);
}

module.exports = { runScan };
