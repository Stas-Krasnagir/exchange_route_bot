import { loadEnv } from '../../shared/config/env.js';
import { logger } from '../../shared/lib/logger.js';
import { createCurrencyExchangeBot } from '../../features/telegram-bot/index.js';

async function main() {
  const env = loadEnv();

  const bot = createCurrencyExchangeBot({
    token: env.telegramBotToken,
    city: env.city,
    ratesCacheTtlMs: env.ratesCacheTtlMs,
  });

  bot.catch((error) => {
    logger.error('Ошибка Telegram-бота', { error: error?.message ?? String(error) });
  });

  await bot.api.setMyCommands([
    { command: 'start', description: 'Открыть стартовое меню' },
  ]);

  logger.info('Запуск Telegram-бота (polling)');
  await bot.start();
}

main().catch((error) => {
  logger.error('Критическая ошибка запуска', { error: error?.message ?? String(error) });
  process.exit(1);
});

