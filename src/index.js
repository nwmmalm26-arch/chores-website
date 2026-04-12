require('dotenv').config();

const cron = require('node-cron');
const logger = require('./logger');
const { initDb, closeDb } = require('./db');
const { runScan } = require('./scanner');

let isScanning = false;

async function main() {
  logger.info('=== Polymarket Whale Tracker starting ===');

  // Initialize database
  initDb();

  // Run initial scan immediately
  logger.info('Running initial scan...');
  await safeScan();

  // Schedule recurring scans every 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    await safeScan();
  });

  logger.info('Scheduler active. Scanning every 15 minutes.');
  logger.info('Press Ctrl+C to stop.');
}

async function safeScan() {
  if (isScanning) {
    logger.warn('Previous scan still running, skipping this cycle');
    return;
  }

  isScanning = true;
  try {
    await runScan();
  } catch (err) {
    logger.error('Scan cycle failed:', err.message);
  } finally {
    isScanning = false;
  }
}

// Graceful shutdown
function shutdown(signal) {
  logger.info(`Received ${signal}. Shutting down gracefully...`);
  closeDb();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

main().catch(err => {
  logger.error('Fatal error:', err);
  closeDb();
  process.exit(1);
});
