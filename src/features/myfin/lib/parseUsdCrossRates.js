import * as cheerio from 'cheerio';

function parseNumber(text) {
  const normalized = String(text ?? '').trim().replace(',', '.');
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/**
 * myfin.by/currency/usd:
 * USD, EUR/USD, USD/RUB
 *
 * Пара EUR/USD трактуем как количество USD за 1 EUR.
 */
export function parseUsdCrossRatesFromHtml(html) {
  const $ = cheerio.load(html);
  const rows = $('tr.currencies-courses__row-main[data-row-type="default"]');
  const result = [];

  rows.each((_, row) => {
    const $row = $(row);
    const bankImgAlt = $row.find('td.pos-r img').first().attr('alt');
    const bankNameRaw = bankImgAlt || $row.find('td.pos-r').first().text();
    const bankName = String(bankNameRaw ?? '').trim().replace(/\s+/g, ' ');
    if (!bankName) return;

    const currencyCells = $row.find('td.currencies-courses__currency-cell');
    if (currencyCells.length < 6) return;

    const values = [];
    currencyCells.each((idx, cell) => {
      values[idx] = parseNumber($(cell).find('span').first().text());
    });

    if (!values[2] || !values[3]) return;

    result.push({
      bankName,
      eurUsdBuy: values[2],
      eurUsdSell: values[3],
    });
  });

  return result;
}

