const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const logger = require('../logger');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'tracker.db');

let db;

function initDb() {
  if (db) return db;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet_address TEXT NOT NULL,
      wallet_name TEXT,
      token_id TEXT NOT NULL,
      condition_id TEXT,
      outcome TEXT,
      amount TEXT NOT NULL,
      avg_price TEXT,
      market_question TEXT,
      scanned_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      condition_id TEXT NOT NULL,
      market_question TEXT,
      recommendation TEXT NOT NULL CHECK(recommendation IN ('YES','NO','SKIP')),
      confidence INTEGER NOT NULL,
      reason TEXT,
      wallet_cluster TEXT,
      signal_data TEXT,
      telegram_sent INTEGER DEFAULT 0,
      notion_logged INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS accuracy (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recommendation_id INTEGER NOT NULL REFERENCES recommendations(id),
      wallet_address TEXT NOT NULL,
      condition_id TEXT NOT NULL,
      predicted_outcome TEXT NOT NULL,
      actual_outcome TEXT,
      was_correct INTEGER,
      resolved_at DATETIME,
      UNIQUE(recommendation_id, wallet_address)
    );

    CREATE TABLE IF NOT EXISTS scan_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      markets_scanned INTEGER,
      wallets_checked INTEGER,
      signals_found INTEGER,
      recommendations_made INTEGER,
      alerts_sent INTEGER,
      errors TEXT,
      duration_ms INTEGER,
      started_at DATETIME,
      completed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_positions_wallet ON positions(wallet_address);
    CREATE INDEX IF NOT EXISTS idx_positions_token ON positions(token_id);
    CREATE INDEX IF NOT EXISTS idx_positions_condition ON positions(condition_id);
    CREATE INDEX IF NOT EXISTS idx_recommendations_condition ON recommendations(condition_id);
    CREATE INDEX IF NOT EXISTS idx_recommendations_created ON recommendations(created_at);
    CREATE INDEX IF NOT EXISTS idx_accuracy_wallet ON accuracy(wallet_address);
    CREATE INDEX IF NOT EXISTS idx_accuracy_resolved ON accuracy(was_correct);
  `);

  logger.info('Database initialized at', DB_PATH);
  return db;
}

function getDb() {
  if (!db) return initDb();
  return db;
}

function closeDb() {
  if (db) {
    db.close();
    db = null;
    logger.info('Database connection closed');
  }
}

module.exports = { initDb, getDb, closeDb };
