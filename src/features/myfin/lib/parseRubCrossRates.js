import * as cheerio from 'cheerio';

function parseNumber(text) {
  const normalized = String(text ?? '').trim().replace(',', '.');
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/**
 * myfin.by/currency/rub:
 * 100 RUB buy/sell, USD/RUB buy/sell, EUR/RUB buy/sell
 *
 * Для пользователя с RUB:
 * - чтобы купить USD, используем "Продает" в колонке USD/RUB
 * - чтобы купить EUR, используем "Продает" в колонке EUR/RUB
 */
export function parseRubCrossRatesFromHtml(html) {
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

    if (!values[0] || !values[1] || !values[2] || !values[3] || !values[4] || !values[5]) {
      return;
    }

    result.push({
      bankName,
      rubBuy100: values[0],
      rubSell100: values[1],
      usdRubBuy: values[2],
      usdRubSell: values[3],
      eurRubBuy: values[4],
      eurRubSell: values[5],
    });
  });

  return result;
}

