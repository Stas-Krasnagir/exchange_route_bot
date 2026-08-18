import * as cheerio from 'cheerio';

function parseNumber(text) {
  const normalized = String(text ?? '').trim().replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * myfin.by/currency/minsk: таблица вида
 * USD (buy/sell), EUR (buy/sell), 100 RUB (buy/sell) для каждого банка.
 *
 * Нам нужны для сценария "у меня RUB, хочу BYN/USD/EUR":
 * - когда "продаю RUB", банк "покупает 100 RUB" => BYN за 100 RUB
 * - чтобы получить USD/EUR, нужно "купить" валюту у банка => использовать "продаёт USD/EUR"
 *
 * @param {string} html
 * @returns {Array<{
 *   bankName: string,
 *   usdBuy: number,
 *   usdSell: number,
 *   eurBuy: number,
 *   eurSell: number,
 *   rubBuy100: number,
 *   rubSell100: number
 * }>}
 */
export function parseMinskBankRatesFromHtml(html) {
  const $ = cheerio.load(html);

  const rows = $('tr.currencies-courses__row-main[data-row-type="default"]');
  const out = [];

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
      const spanText = $(cell).find('span').first().text();
      const v = parseNumber(spanText);
      values[idx] = v;
    });

    // ожидаемый порядок:
    // 0: USD buy, 1: USD sell, 2: EUR buy, 3: EUR sell, 4: RUB buy(100), 5: RUB sell(100)
    if (!values[0] || !values[1] || !values[2] || !values[3] || !values[4]) {
      // если какое-то значение не распознали — пропускаем
      return;
    }

    out.push({
      bankName,
      usdBuy: values[0],
      usdSell: values[1],
      eurBuy: values[2],
      eurSell: values[3],
      rubBuy100: values[4],
      rubSell100: values[5],
    });
  });

  return out;
}

