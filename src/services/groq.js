const Groq = require('groq-sdk');
const logger = require('../logger');

let groq;

function getClient() {
  if (!groq) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error('GROQ_API_KEY not set');
    groq = new Groq({ apiKey });
  }
  return groq;
}

const SYSTEM_PROMPT = `You are a prediction market analyst specializing in Polymarket whale wallet tracking.

Given whale wallet trading signals, analyze whether to follow the position.

Return ONLY valid JSON in this exact format:
{"rec": "YES or NO or SKIP", "confidence": 0-100, "reason": "brief explanation"}

Rules:
- "rec" must be exactly "YES", "NO", or "SKIP"
- "confidence" must be an integer 0-100
- "reason" must be a concise string (under 200 chars)

Factors to consider:
- Number of trusted wallets in cluster (3+ is strong signal)
- Historical accuracy of the wallets involved (higher = more reliable)
- Whether bot patterns were detected (reduces confidence significantly)
- Market volume and liquidity (higher volume = more reliable)
- Position sizes relative to market volume
- Combined weight score of the cluster`;

async function analyzeSignal(signalData) {
  const client = getClient();
  const maxRetries = 2;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const completion = await client.chat.completions.create({
        model: 'llama-3.3-70b-versatile',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(signalData, null, 2) },
        ],
        temperature: 0.3,
        max_tokens: 256,
        response_format: { type: 'json_object' },
      });

      const raw = completion.choices[0].message.content;
      const parsed = JSON.parse(raw);

      // Validate structure
      if (!['YES', 'NO', 'SKIP'].includes(parsed.rec)) {
        throw new Error(`Invalid rec value: ${parsed.rec}`);
      }
      if (typeof parsed.confidence !== 'number' || parsed.confidence < 0 || parsed.confidence > 100) {
        throw new Error(`Invalid confidence value: ${parsed.confidence}`);
      }
      if (typeof parsed.reason !== 'string') {
        throw new Error('Missing reason string');
      }

      logger.info(`Groq analysis: ${parsed.rec} (confidence: ${parsed.confidence}%) - ${parsed.reason}`);
      return parsed;
    } catch (err) {
      if (attempt === maxRetries) {
        logger.error(`Groq analysis failed after ${maxRetries} attempts:`, err.message);
        return { rec: 'SKIP', confidence: 0, reason: `Analysis failed: ${err.message}` };
      }
      logger.warn(`Groq attempt ${attempt} failed, retrying...`, err.message);
    }
  }
}

module.exports = { analyzeSignal };
