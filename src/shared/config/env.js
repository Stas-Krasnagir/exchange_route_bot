import 'dotenv/config';

function parsePositiveInt(raw, fallback) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback;
}

export function loadEnv() {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN не задан в .env');
  }

  // myfin.by: /currency/minsk, /currency/rub и т.д.
  const city = (process.env.CITY || 'minsk').trim().toLowerCase();

  return {
    telegramBotToken: token,
    city,
    ratesCacheTtlMs: parsePositiveInt(process.env.RATES_CACHE_TTL_MS, 60_000),
  };
}

