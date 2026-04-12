const { getDb } = require('./index');

// --- Positions ---

function insertPosition({ wallet_address, wallet_name, token_id, condition_id, outcome, amount, avg_price, market_question }) {
  const db = getDb();
  return db.prepare(`
    INSERT INTO positions (wallet_address, wallet_name, token_id, condition_id, outcome, amount, avg_price, market_question)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(wallet_address, wallet_name, token_id, condition_id, outcome, amount, avg_price, market_question);
}

function getPositionHistory(walletAddress, limit = 100) {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM positions WHERE wallet_address = ? ORDER BY scanned_at DESC LIMIT ?
  `).all(walletAddress, limit);
}

function getRecentPositions(minutesAgo = 30) {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM positions WHERE scanned_at >= datetime('now', ?)
  `).all(`-${minutesAgo} minutes`);
}

// --- Recommendations ---

function insertRecommendation({ condition_id, market_question, recommendation, confidence, reason, wallet_cluster, signal_data }) {
  const db = getDb();
  return db.prepare(`
    INSERT INTO recommendations (condition_id, market_question, recommendation, confidence, reason, wallet_cluster, signal_data)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(condition_id, market_question, recommendation, confidence, reason,
    JSON.stringify(wallet_cluster), JSON.stringify(signal_data));
}

function getRecentRecommendationForMarket(conditionId, withinMinutes = 60) {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM recommendations
    WHERE condition_id = ? AND created_at >= datetime('now', ?)
    ORDER BY created_at DESC LIMIT 1
  `).get(conditionId, `-${withinMinutes} minutes`);
}

function updateRecommendationTelegram(id) {
  const db = getDb();
  return db.prepare('UPDATE recommendations SET telegram_sent = 1 WHERE id = ?').run(id);
}

function updateRecommendationNotion(id) {
  const db = getDb();
  return db.prepare('UPDATE recommendations SET notion_logged = 1 WHERE id = ?').run(id);
}

// --- Accuracy ---

function insertAccuracy({ recommendation_id, wallet_address, condition_id, predicted_outcome }) {
  const db = getDb();
  return db.prepare(`
    INSERT OR IGNORE INTO accuracy (recommendation_id, wallet_address, condition_id, predicted_outcome)
    VALUES (?, ?, ?, ?)
  `).run(recommendation_id, wallet_address, condition_id, predicted_outcome);
}

function getWalletAccuracy(walletAddress) {
  const db = getDb();
  const row = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN was_correct = 1 THEN 1 ELSE 0 END) as correct
    FROM accuracy
    WHERE wallet_address = ? AND was_correct IS NOT NULL
  `).get(walletAddress);
  if (!row || row.total === 0) return { total: 0, correct: 0, ratio: 0.5 };
  return { total: row.total, correct: row.correct, ratio: row.correct / row.total };
}

function updateAccuracyOutcome(conditionId, actualOutcome) {
  const db = getDb();
  return db.prepare(`
    UPDATE accuracy
    SET actual_outcome = ?,
        was_correct = CASE WHEN predicted_outcome = ? THEN 1 ELSE 0 END,
        resolved_at = CURRENT_TIMESTAMP
    WHERE condition_id = ? AND actual_outcome IS NULL
  `).run(actualOutcome, actualOutcome, conditionId);
}

// --- Scan Log ---

function insertScanLog({ markets_scanned, wallets_checked, signals_found, recommendations_made, alerts_sent, errors, duration_ms, started_at }) {
  const db = getDb();
  return db.prepare(`
    INSERT INTO scan_log (markets_scanned, wallets_checked, signals_found, recommendations_made, alerts_sent, errors, duration_ms, started_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(markets_scanned, wallets_checked, signals_found, recommendations_made, alerts_sent,
    JSON.stringify(errors), duration_ms, started_at);
}

function getRecentScans(limit = 10) {
  const db = getDb();
  return db.prepare('SELECT * FROM scan_log ORDER BY completed_at DESC LIMIT ?').all(limit);
}

module.exports = {
  insertPosition,
  getPositionHistory,
  getRecentPositions,
  insertRecommendation,
  getRecentRecommendationForMarket,
  updateRecommendationTelegram,
  updateRecommendationNotion,
  insertAccuracy,
  getWalletAccuracy,
  updateAccuracyOutcome,
  insertScanLog,
  getRecentScans,
};
