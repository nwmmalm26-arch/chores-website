const logger = require('../logger');

async function withRetry(fn, { retries = 3, delay = 1000, label = 'operation' } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt === retries) throw err;
      const wait = delay * attempt;
      logger.warn(`${label} attempt ${attempt}/${retries} failed, retrying in ${wait}ms...`, err.message);
      await new Promise(r => setTimeout(r, wait));
    }
  }
}

module.exports = { withRetry };
