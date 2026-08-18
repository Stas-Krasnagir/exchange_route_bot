import { Bot, InlineKeyboard, Keyboard, session } from 'grammy';
import { fetchMergedBankRates } from '../myfin/index.js';
import {
  SUPPORTED_CURRENCIES,
  TARGET_MODE_ALL,
  RESULT_VIEW_COMPACT,
  RESULT_VIEW_DETAILED,
  calculateExchangeScenarios,
  buildExchangeMessage,
} from '../currency-calculator/index.js';
import { logger } from '../../shared/lib/logger.js';

function parseAmount(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(',', '.')
    .replace(/[^\d.]/g, '');

  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

const MENU = {
  CALC: 'Рассчитать обмен',
  RECALC: 'Новый расчет',
  REFRESH: 'Обновить расчет',
  CHANGE_CURRENCY: 'Сменить валюту',
  HELP: 'Помощь',
  CANCEL: 'Отмена',
  SHOW_ALL: 'Показать варианты',
};

function buildMainKeyboard() {
  return new Keyboard()
    .text(MENU.CALC)
    .text(MENU.HELP)
    .resized();
}

function buildAwaitAmountKeyboard(currency) {
  const quickAmounts = currency === 'RUB'
    ? ['100000', '250000', '500000']
    : ['100', '500', '1000'];

  return new Keyboard()
    .text(quickAmounts[0])
    .text(quickAmounts[1])
    .text(quickAmounts[2])
    .row()
    .text(MENU.CANCEL)
    .resized();
}

function buildSourceCurrencyKeyboard() {
  return new Keyboard()
    .text('RUB')
    .text('BYN')
    .row()
    .text('USD')
    .text('EUR')
    .row()
    .text(MENU.CANCEL)
    .oneTime()
    .resized();
}

function buildTargetKeyboard(sourceCurrency) {
  const targets = SUPPORTED_CURRENCIES.filter((currency) => currency !== sourceCurrency);
  const keyboard = new Keyboard();

  for (let i = 0; i < targets.length; i += 2) {
    keyboard.text(`Хочу ${targets[i]}`);
    if (targets[i + 1]) {
      keyboard.text(`Хочу ${targets[i + 1]}`);
    }
    keyboard.row();
  }

  return keyboard
    .text(MENU.SHOW_ALL)
    .text(MENU.CANCEL)
    .row()
    .oneTime()
    .resized();
}

function buildResultInlineKeyboard() {
  return new InlineKeyboard()
    .text('Все варианты', 'menu:show_all')
    .text('Подробнее', 'menu:details');
}

function buildSummaryInlineKeyboard() {
  return new InlineKeyboard()
    .text('Обновить', 'menu:refresh_calc');
}

function buildHelpText() {
  return [
    '<b>Что умеет бот</b>',
    '',
    '1. Спрашивает исходную валюту: RUB, BYN, USD или EUR.',
    '2. Считает лучшие маршруты прямого обмена и через несколько банков.',
    '3. Может показать либо краткую сводку, либо конкретный маршрут в нужную валюту.',
    '',
    '<b>Как пользоваться</b>',
    '- Нажмите <b>«Рассчитать обмен»</b>',
    '- Выберите исходную валюту',
    '- Введите сумму',
    '- Выберите, что хотите получить',
    '',
    'Команда: <code>/calc RUB 10000</code>.',
  ].join('\n');
}

function formatRatesFreshness(meta) {
  const ageSec = Math.max(0, Math.round((meta?.ageMs ?? 0) / 1000));
  return ageSec <= 0 ? 'Курсы только что обновлены' : `Курсы обновлены ${ageSec} сек назад`;
}

export function createCurrencyExchangeBot({ token, city = 'minsk', ratesCacheTtlMs = 60_000 }) {
  const bot = new Bot(token);

  bot.use(
    session({
      initial: () => ({
        step: 'idle',
        city,
        sourceCurrency: null,
        targetCurrency: TARGET_MODE_ALL,
        pendingAmount: null,
        lastAmount: null,
        lastSourceCurrency: null,
        lastTargetCurrency: TARGET_MODE_ALL,
        lastResultView: RESULT_VIEW_COMPACT,
      }),
    }),
  );

  async function replyWelcome(ctx) {
    ctx.session.step = 'await_source';
    await ctx.reply(
      [
        '<b>Exchange Route</b>',
        '',
        'Помогу понять, как выгоднее обменять ваши деньги.',
        '',
        'Сначала выберите <b>исходную валюту</b>, потом введите сумму и цель обмена.',
      ].join('\n'),
      { parse_mode: 'HTML' },
    );
    await ctx.reply('Выберите исходную валюту:', { reply_markup: buildSourceCurrencyKeyboard() });
  }

  async function promptForSourceCurrency(ctx) {
    ctx.session.step = 'await_source';
    await ctx.reply('Выберите исходную валюту:', { reply_markup: buildSourceCurrencyKeyboard() });
  }

  async function promptForAmount(ctx) {
    ctx.session.step = 'await_amount';
    const currency = ctx.session.sourceCurrency || 'RUB';
    await ctx.reply(`Введите сумму в <b>${currency}</b>. Например: <code>25000</code>`, {
      parse_mode: 'HTML',
      reply_markup: buildAwaitAmountKeyboard(currency),
    });
  }

  async function promptForTarget(ctx) {
    ctx.session.step = 'await_target';
    await ctx.reply('Что хотите получить в итоге?', {
      reply_markup: buildTargetKeyboard(ctx.session.sourceCurrency),
    });
  }

  bot.command('start', async (ctx) => {
    await replyWelcome(ctx);
  });

  bot.command('cancel', async (ctx) => {
    ctx.session.step = 'idle';
    await ctx.reply('Ок, отменил текущий ввод.', { reply_markup: buildMainKeyboard() });
  });

  bot.command('calc', async (ctx) => {
    const text = ctx.message?.text ?? '';
    const arg = text.replace(/^\/calc(@\w+)?\s*/i, '').trim();
    const parts = arg.split(/\s+/).filter(Boolean);

    if (parts.length >= 2) {
      const sourceCurrency = parts[0].toUpperCase();
      const amount = parseAmount(parts.slice(1).join(' '));
      if (!SUPPORTED_CURRENCIES.includes(sourceCurrency)) {
        await ctx.reply(`Неизвестная валюта. Доступно: ${SUPPORTED_CURRENCIES.join(', ')}`);
        return;
      }
      if (!amount || amount <= 0) {
        await ctx.reply('Не смог распознать сумму. Пример: <code>/calc RUB 10000</code>', { parse_mode: 'HTML' });
        return;
      }
      ctx.session.sourceCurrency = sourceCurrency;
      ctx.session.pendingAmount = amount;
      ctx.session.targetCurrency = TARGET_MODE_ALL;
      await promptForTarget(ctx);
      return;
    }

    await promptForSourceCurrency(ctx);
  });

  bot.callbackQuery('menu:new_calc', async (ctx) => {
    await ctx.answerCallbackQuery();
    await promptForSourceCurrency(ctx);
  });

  bot.callbackQuery('menu:refresh_calc', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.session.lastAmount || !ctx.session.lastSourceCurrency) {
      await promptForSourceCurrency(ctx);
      return;
    }
    ctx.session.sourceCurrency = ctx.session.lastSourceCurrency;
    ctx.session.targetCurrency = ctx.session.lastTargetCurrency || TARGET_MODE_ALL;
    await runCalc(ctx, ctx.session.lastAmount);
  });

  bot.callbackQuery('menu:show_all', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.session.lastAmount || !ctx.session.lastSourceCurrency) {
      await promptForSourceCurrency(ctx);
      return;
    }
    ctx.session.sourceCurrency = ctx.session.lastSourceCurrency;
    ctx.session.targetCurrency = TARGET_MODE_ALL;
    ctx.session.lastResultView = RESULT_VIEW_COMPACT;
    await renderLastResult(ctx, TARGET_MODE_ALL, RESULT_VIEW_COMPACT);
  });

  bot.callbackQuery('menu:details', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.session.lastAmount || !ctx.session.lastSourceCurrency || ctx.session.lastTargetCurrency === TARGET_MODE_ALL) {
      return;
    }
    ctx.session.lastResultView = RESULT_VIEW_DETAILED;
    await renderLastResult(ctx, ctx.session.lastTargetCurrency, RESULT_VIEW_DETAILED);
  });

  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text.trim();

    if (text === MENU.CALC || text === MENU.RECALC) {
      await promptForSourceCurrency(ctx);
      return;
    }

    if (text === MENU.HELP) {
      await ctx.reply(buildHelpText(), {
        parse_mode: 'HTML',
        reply_markup: buildMainKeyboard(),
      });
      return;
    }

    if (text === MENU.CANCEL) {
      ctx.session.step = 'idle';
      await ctx.reply('Ввод отменён.', { reply_markup: buildMainKeyboard() });
      return;
    }

    if (text === MENU.CHANGE_CURRENCY) {
      await promptForSourceCurrency(ctx);
      return;
    }

    if (text === MENU.REFRESH) {
      if (!ctx.session.lastAmount || !ctx.session.lastSourceCurrency) {
        await promptForSourceCurrency(ctx);
        return;
      }
      ctx.session.sourceCurrency = ctx.session.lastSourceCurrency;
      ctx.session.targetCurrency = ctx.session.lastTargetCurrency || TARGET_MODE_ALL;
      await runCalc(ctx, ctx.session.lastAmount);
      return;
    }

    if (ctx.session.step === 'await_source') {
      const sourceCurrency = text.toUpperCase();
      if (!SUPPORTED_CURRENCIES.includes(sourceCurrency)) {
        await ctx.reply(`Выберите валюту кнопкой. Доступно: ${SUPPORTED_CURRENCIES.join(', ')}`, {
          reply_markup: buildSourceCurrencyKeyboard(),
        });
        return;
      }

      ctx.session.sourceCurrency = sourceCurrency;
      await promptForAmount(ctx);
      return;
    }

    if (ctx.session.step === 'await_amount') {
      const amount = parseAmount(text);
      if (!amount || amount <= 0) {
        await ctx.reply('Сумма должна быть положительным числом. Пример: <code>25000</code>', { parse_mode: 'HTML' });
        return;
      }

      ctx.session.pendingAmount = amount;
      await promptForTarget(ctx);
      return;
    }

    if (ctx.session.step === 'await_target') {
      if (text === MENU.SHOW_ALL) {
        ctx.session.targetCurrency = TARGET_MODE_ALL;
        await runCalc(ctx, ctx.session.pendingAmount);
        return;
      }

      const match = text.match(/^Хочу\s+([A-Z]{3})$/i);
      const targetCurrency = match?.[1]?.toUpperCase();
      if (!targetCurrency || !SUPPORTED_CURRENCIES.includes(targetCurrency) || targetCurrency === ctx.session.sourceCurrency) {
        await ctx.reply('Выберите цель кнопкой.', {
          reply_markup: buildTargetKeyboard(ctx.session.sourceCurrency),
        });
        return;
      }

      ctx.session.targetCurrency = targetCurrency;
      await runCalc(ctx, ctx.session.pendingAmount);
      return;
    }

    await ctx.reply('Нажмите <b>«Рассчитать обмен»</b>, чтобы начать.', {
      parse_mode: 'HTML',
      reply_markup: buildMainKeyboard(),
    });
  });

  async function runCalc(ctx, amount) {
    ctx.session.step = 'idle';
    ctx.session.lastAmount = amount;
    ctx.session.lastSourceCurrency = ctx.session.sourceCurrency;
    ctx.session.lastTargetCurrency = ctx.session.targetCurrency;
    ctx.session.lastResultView = RESULT_VIEW_COMPACT;
    ctx.session.pendingAmount = null;

    const replyMsg = await ctx.reply('⏳ Считаю по курсам myfin.by...');
    const started = Date.now();

    try {
      const { rates: bankRates, meta } = await fetchMergedBankRates({
        city: ctx.session.city,
        ttlMs: ratesCacheTtlMs,
      });
      const calc = calculateExchangeScenarios({
        amount,
        sourceCurrency: ctx.session.sourceCurrency,
        bankRates,
      });

      const message = buildExchangeMessage({
        amount,
        sourceCurrency: ctx.session.sourceCurrency,
        calc,
        targetCurrency: ctx.session.targetCurrency,
        resultView: ctx.session.lastResultView,
      });

      await ctx.api.editMessageText(ctx.chat.id, replyMsg.message_id, [
        message,
        '',
        formatRatesFreshness(meta),
      ].join('\n'), {
        parse_mode: 'HTML',
        reply_markup: ctx.session.targetCurrency === TARGET_MODE_ALL
          ? buildSummaryInlineKeyboard()
          : buildResultInlineKeyboard(),
      });

    } catch (error) {
      logger.error('Ошибка расчета', { error: error?.message ?? String(error) });
      await ctx.reply('❌ Не удалось выполнить расчет. Попробуйте позже или проверьте входные данные.', {
        reply_markup: buildMainKeyboard(),
      });
      ctx.session.step = 'idle';
    }
  }

  async function renderLastResult(ctx, targetCurrency, resultView) {
    const { rates: bankRates, meta } = await fetchMergedBankRates({
      city: ctx.session.city,
      ttlMs: ratesCacheTtlMs,
    });
    const calc = calculateExchangeScenarios({
      amount: ctx.session.lastAmount,
      sourceCurrency: ctx.session.lastSourceCurrency,
      bankRates,
    });

    const message = buildExchangeMessage({
      amount: ctx.session.lastAmount,
      sourceCurrency: ctx.session.lastSourceCurrency,
      calc,
      targetCurrency,
      resultView,
    });

    const keyboard = targetCurrency === TARGET_MODE_ALL
      ? buildSummaryInlineKeyboard()
      : (resultView === RESULT_VIEW_DETAILED
        ? new InlineKeyboard()
          .text('Все варианты', 'menu:show_all')
        : buildResultInlineKeyboard());

    await ctx.api.editMessageText(ctx.chat.id, ctx.callbackQuery.message.message_id, [
      message,
      '',
      formatRatesFreshness(meta),
    ].join('\n'), {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  }

  return bot;
}

