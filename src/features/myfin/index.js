import { fetchText } from '../../shared/lib/http.js';
import { logger } from '../../shared/lib/logger.js';
import { parseMinskBankRatesFromHtml } from './lib/parseMinskBankRates.js';
import { parseRubCrossRatesFromHtml } from './lib/parseRubCrossRates.js';
import { parseUsdCrossRatesFromHtml } from './lib/parseUsdCrossRates.js';

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; currency-parser-bot/1.0)';

let cache = {
  fetchedAtMs: 0,
  data: null,
};

export async function fetchMinskBankRates({ city = 'minsk', ttlMs = 60_000 } = {}) {
  const normalizedCity = String(city).trim().toLowerCase();
  if (normalizedCity !== 'minsk') {
    throw new Error(`Пока поддерживается только city=minsk (получено: ${normalizedCity})`);
  }

  const now = Date.now();
  if (cache.data && now - cache.fetchedAtMs < ttlMs) {
    return cache.data;
  }

  const url = 'https://myfin.by/currency/minsk';
  const html = await fetchText(url, { userAgent: DEFAULT_USER_AGENT });
  const rates = parseMinskBankRatesFromHtml(html);

  if (!Array.isArray(rates) || rates.length === 0) {
    logger.warn('Не удалось распарсить таблицу myfin.by/currency/minsk', { city });
  }

  cache = { fetchedAtMs: now, data: rates };
  return rates;
}

let crossCache = {
  fetchedAtMs: 0,
  data: null,
};

export async function fetchRubCrossRates({ ttlMs = 60_000 } = {}) {
  const now = Date.now();
  if (crossCache.data && now - crossCache.fetchedAtMs < ttlMs) {
    return crossCache.data;
  }

  const url = 'https://myfin.by/currency/rub';
  const html = await fetchText(url, { userAgent: DEFAULT_USER_AGENT });
  const rates = parseRubCrossRatesFromHtml(html);

  if (!Array.isArray(rates) || rates.length === 0) {
    logger.warn('Не удалось распарсить таблицу myfin.by/currency/rub');
  }

  crossCache = { fetchedAtMs: now, data: rates };
  return rates;
}

let usdCrossCache = {
  fetchedAtMs: 0,
  data: null,
};

let mergedCache = {
  fetchedAtMs: 0,
  data: null,
};

export async function fetchUsdCrossRates({ ttlMs = 60_000 } = {}) {
  const now = Date.now();
  if (usdCrossCache.data && now - usdCrossCache.fetchedAtMs < ttlMs) {
    return usdCrossCache.data;
  }

  const url = 'https://myfin.by/currency/usd';
  const html = await fetchText(url, { userAgent: DEFAULT_USER_AGENT });
  const rates = parseUsdCrossRatesFromHtml(html);

  if (!Array.isArray(rates) || rates.length === 0) {
    logger.warn('Не удалось распарсить таблицу myfin.by/currency/usd');
  }

  usdCrossCache = { fetchedAtMs: now, data: rates };
  return rates;
}

export async function fetchMergedBankRates({ city = 'minsk', ttlMs = 60_000 } = {}) {
  const now = Date.now();
  if (mergedCache.data && now - mergedCache.fetchedAtMs < ttlMs) {
    return {
      rates: mergedCache.data,
      meta: {
        fetchedAtMs: mergedCache.fetchedAtMs,
        ageMs: now - mergedCache.fetchedAtMs,
        fromCache: true,
      },
    };
  }

  const [minskRates, rubCrossRates, usdCrossRates] = await Promise.all([
    fetchMinskBankRates({ city, ttlMs }),
    fetchRubCrossRates({ ttlMs }),
    fetchUsdCrossRates({ ttlMs }),
  ]);

  const crossByBank = new Map(rubCrossRates.map((item) => [item.bankName, item]));
  const usdCrossByBank = new Map(usdCrossRates.map((item) => [item.bankName, item]));

  const mergedRates = minskRates.map((item) => {
    const cross = crossByBank.get(item.bankName);
    const usdCross = usdCrossByBank.get(item.bankName);
    return {
      ...item,
      usdRubBuy: cross?.usdRubBuy ?? null,
      usdRubSell: cross?.usdRubSell ?? null,
      eurRubBuy: cross?.eurRubBuy ?? null,
      eurRubSell: cross?.eurRubSell ?? null,
      eurUsdBuy: usdCross?.eurUsdBuy ?? null,
      eurUsdSell: usdCross?.eurUsdSell ?? null,
    };
  });

  mergedCache = {
    fetchedAtMs: now,
    data: mergedRates,
  };

  return {
    rates: mergedRates,
    meta: {
      fetchedAtMs: now,
      ageMs: 0,
      fromCache: false,
    },
  };
}

