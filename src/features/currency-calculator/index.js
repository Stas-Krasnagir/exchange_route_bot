export const SUPPORTED_CURRENCIES = ['RUB', 'BYN', 'USD', 'EUR'];
export const TARGET_MODE_ALL = 'ALL';
export const RESULT_VIEW_COMPACT = 'compact';
export const RESULT_VIEW_DETAILED = 'detailed';

function formatNumber(value, { decimals = 2 } = {}) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const usedDecimals = abs >= 10_000 ? Math.min(decimals, 2) : decimals;
  return value.toFixed(usedDecimals);
}

function addEdge(edges, from, to, bankName, rate, label) {
  if (!Number.isFinite(rate) || rate <= 0) return;
  edges.push({ from, to, bankName, rate, label });
}

function buildEdges(bankRates) {
  const edges = [];

  for (const bank of bankRates) {
    const {
      bankName,
      usdBuy, usdSell,
      eurBuy, eurSell,
      rubBuy100, rubSell100,
      usdRubBuy, usdRubSell,
      eurRubBuy, eurRubSell,
      eurUsdBuy, eurUsdSell,
    } = bank;

    addEdge(edges, 'USD', 'BYN', bankName, usdBuy, `Продать USD -> BYN (${usdBuy} BYN за 1 USD)`);
    addEdge(edges, 'BYN', 'USD', bankName, 1 / usdSell, `Купить USD за BYN (${usdSell} BYN за 1 USD)`);

    addEdge(edges, 'EUR', 'BYN', bankName, eurBuy, `Продать EUR -> BYN (${eurBuy} BYN за 1 EUR)`);
    addEdge(edges, 'BYN', 'EUR', bankName, 1 / eurSell, `Купить EUR за BYN (${eurSell} BYN за 1 EUR)`);

    addEdge(edges, 'RUB', 'BYN', bankName, rubBuy100 / 100, `Продать RUB -> BYN (${rubBuy100} BYN за 100 RUB)`);
    addEdge(edges, 'BYN', 'RUB', bankName, 100 / rubSell100, `Купить RUB за BYN (${rubSell100} BYN за 100 RUB)`);

    addEdge(edges, 'USD', 'RUB', bankName, usdRubBuy, `Продать USD -> RUB (${usdRubBuy} RUB за 1 USD)`);
    addEdge(edges, 'RUB', 'USD', bankName, 1 / usdRubSell, `Купить USD за RUB (${usdRubSell} RUB за 1 USD)`);

    addEdge(edges, 'EUR', 'RUB', bankName, eurRubBuy, `Продать EUR -> RUB (${eurRubBuy} RUB за 1 EUR)`);
    addEdge(edges, 'RUB', 'EUR', bankName, 1 / eurRubSell, `Купить EUR за RUB (${eurRubSell} RUB за 1 EUR)`);

    // EUR/USD: значение в USD за 1 EUR
    addEdge(edges, 'EUR', 'USD', bankName, eurUsdBuy, `Продать EUR -> USD (${eurUsdBuy} USD за 1 EUR)`);
    addEdge(edges, 'USD', 'EUR', bankName, 1 / eurUsdSell, `Купить EUR за USD (${eurUsdSell} USD за 1 EUR)`);
  }

  return edges;
}

function findRoutes({ amount, sourceCurrency, targetCurrency, edges, maxSteps = 3 }) {
  const routes = [];

  function isSyntheticSameBankRoute(steps) {
    if (steps.length <= 1) return false;
    const firstBank = steps[0]?.bankName;
    return Boolean(firstBank) && steps.every((step) => step.bankName === firstBank);
  }

  function dfs(currentCurrency, currentAmount, steps, visitedCurrencies) {
    if (steps.length > maxSteps) return;

    if (currentCurrency === targetCurrency && steps.length > 0) {
      if (isSyntheticSameBankRoute(steps)) {
        return;
      }
      routes.push({
        sourceCurrency,
        targetCurrency,
        steps: [...steps],
        finalAmount: currentAmount,
      });
      return;
    }

    for (const edge of edges) {
      if (edge.from !== currentCurrency) continue;
      if (visitedCurrencies.has(edge.to)) continue;

      const nextAmount = currentAmount * edge.rate;
      dfs(
        edge.to,
        nextAmount,
        [...steps, { ...edge, amountIn: currentAmount, amountOut: nextAmount }],
        new Set([...visitedCurrencies, edge.to]),
      );
    }
  }

  dfs(sourceCurrency, amount, [], new Set([sourceCurrency]));
  return routes.sort((a, b) => b.finalAmount - a.finalAmount);
}

export function calculateExchangeScenarios({ amount, sourceCurrency, bankRates }) {
  const parsedAmount = Number(amount);
  const normalizedSource = String(sourceCurrency || '').trim().toUpperCase();

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw new Error('Сумма должна быть положительным числом');
  }
  if (!SUPPORTED_CURRENCIES.includes(normalizedSource)) {
    throw new Error(`Неподдерживаемая валюта: ${normalizedSource}`);
  }

  const edges = buildEdges(bankRates);
  const targets = SUPPORTED_CURRENCIES.filter((currency) => currency !== normalizedSource);
  const routesByTarget = Object.fromEntries(
    targets.map((targetCurrency) => [targetCurrency, findRoutes({
      amount: parsedAmount,
      sourceCurrency: normalizedSource,
      targetCurrency,
      edges,
      maxSteps: 3,
    })]),
  );
  const bestRoutes = targets
    .map((targetCurrency) => routesByTarget[targetCurrency][0])
    .filter(Boolean);

  return {
    amount: parsedAmount,
    sourceCurrency: normalizedSource,
    bestRoutes,
    routesByTarget,
    edges,
  };
}

function formatRoute(route) {
  const lines = [
    `<b>${route.sourceCurrency} -> ${route.targetCurrency}</b>`,
    `Итог: <b>${formatNumber(route.finalAmount)}</b> ${route.targetCurrency}`,
    '',
    '<b>Как провести обмен</b>',
  ];

  route.steps.forEach((step, index) => {
    lines.push(
      `${index + 1}. <b>${step.bankName}</b>`,
      `   ${step.from} -> ${step.to}`,
      `   Было: <b>${formatNumber(step.amountIn)}</b> ${step.from}`,
      `   Получите: <b>${formatNumber(step.amountOut)}</b> ${step.to}`,
      `   Курс: <code>${step.label}</code>`,
    );
  });

  return lines.join('\n');
}

function getRouteByTarget(calc, targetCurrency) {
  return calc.bestRoutes.find((route) => route.targetCurrency === targetCurrency) ?? null;
}

function buildWhyThisIsBetter(calc, route) {
  const alternatives = calc.routesByTarget?.[route.targetCurrency] || [];
  const secondBest = alternatives[1] ?? null;
  const directRoute = alternatives.find((item) => item.steps.length === 1) ?? null;
  const lines = [];

  if (secondBest) {
    const delta = route.finalAmount - secondBest.finalAmount;
    if (delta > 0) {
      lines.push(`• лучше ближайшей альтернативы на <b>${formatNumber(delta)}</b> ${route.targetCurrency}`);
    }
  }

  if (directRoute && directRoute !== route) {
    const delta = route.finalAmount - directRoute.finalAmount;
    if (delta > 0) {
      lines.push(`• лучше прямого обмена на <b>${formatNumber(delta)}</b> ${route.targetCurrency}`);
    }
  }

  if (route.steps.length > 1) {
    lines.push('• выбран маршрут через несколько шагов, потому что он даёт больший итог');
  } else {
    lines.push('• прямой обмен уже выгоднее сложных маршрутов');
  }

  return lines;
}

function getBestDirectRate(edges, from, to) {
  let best = null;
  for (const edge of edges || []) {
    if (edge.from === from && edge.to === to) {
      best = best == null ? edge.rate : Math.max(best, edge.rate);
    }
  }
  return best;
}

function buildDecisionHint(calc, route) {
  const directRoute = (calc.routesByTarget?.[route.targetCurrency] || []).find((item) => item.steps.length === 1) ?? null;
  if (!directRoute || directRoute === route) {
    return null;
  }

  const gainInTarget = route.finalAmount - directRoute.finalAmount;
  if (!(gainInTarget > 0)) {
    return null;
  }

  let approxGainByn = null;
  if (route.targetCurrency === 'BYN') {
    approxGainByn = gainInTarget;
  } else {
    const bestRateToByn = getBestDirectRate(calc.edges, route.targetCurrency, 'BYN');
    if (bestRateToByn) {
      approxGainByn = gainInTarget * bestRateToByn;
    }
  }

  let verdict = 'смотрите по ситуации';
  if (approxGainByn != null) {
    if (approxGainByn <= 3) verdict = 'разница совсем небольшая — скорее всего, не стоит специально ехать';
    else if (approxGainByn <= 10) verdict = 'разница есть, но небольшая — имеет смысл только если банки рядом';
    else verdict = 'разница уже заметная — такой маршрут можно рассмотреть';
  }

  return {
    directRoute,
    gainInTarget,
    approxGainByn,
    verdict,
  };
}

function buildRoutesSummary(calc) {
  const lines = ['<b>Лучшие варианты</b>', ''];

  for (const route of [...calc.bestRoutes].sort((a, b) => a.targetCurrency.localeCompare(b.targetCurrency))) {
    const firstStep = route.steps[0];
    const lastStep = route.steps[route.steps.length - 1];
    lines.push(
      `<blockquote><b>${route.targetCurrency}</b>: <b>${formatNumber(route.finalAmount)}</b>`,
      `Банки: ${firstStep.bankName}${route.steps.length > 1 ? ` -> ${lastStep.bankName}` : ''}</blockquote>`,
    );
  }

  return lines.join('\n');
}

function buildTargetRouteMessage({ amount, sourceCurrency, route, calc }) {
  const lines = [
    `У вас: <b>${formatNumber(amount)}</b> ${sourceCurrency}`,
    '',
    `Лучший вариант: получить <b>${route.targetCurrency}</b>`,
    `Итог: <b>${formatNumber(route.finalAmount)}</b> ${route.targetCurrency}`,
    '',
    '<b>Почему этот вариант выгоден</b>',
  ];

  for (const line of buildWhyThisIsBetter(calc, route)) {
    lines.push(line);
  }

  lines.push(
    '',
    '<b>Как провести обмен</b>',
  );

  route.steps.forEach((step, index) => {
    lines.push(`${index + 1}. <b>${step.bankName}</b>`);
    lines.push(`   ${step.from} -> ${step.to}`);
    lines.push(`   Было: <b>${formatNumber(step.amountIn)}</b> ${step.from}`);
    lines.push(`   Получите: <b>${formatNumber(step.amountOut)}</b> ${step.to}`);
  });

  return lines.join('\n');
}

function buildCompactTargetRouteMessage({ amount, sourceCurrency, route, calc }) {
  const whyLines = buildWhyThisIsBetter(calc, route);
  const bankChain = route.steps.map((step) => step.bankName);
  const routeLabel = bankChain.length === 1 ? bankChain[0] : bankChain.join(' -> ');
  const decision = buildDecisionHint(calc, route);
  const currencyChain = [route.sourceCurrency, ...route.steps.map((step) => step.to)].join(' -> ');

  const lines = [
    `<b>У вас</b>: <b>${formatNumber(amount)}</b> ${sourceCurrency}`,
    '',
    '<b>Главное</b>',
    `<blockquote>Лучше всего получить <b>${route.targetCurrency}</b>\nИтог: <b>${formatNumber(route.finalAmount)}</b> ${route.targetCurrency}</blockquote>`,
    '',
    '<b>Почему это выгодно</b>',
    ...whyLines,
    '',
    '<b>Маршрут</b>',
    `<blockquote>${currencyChain}\nБанки: ${routeLabel}</blockquote>`,
  ];

  if (decision) {
    lines.push(
      '',
      '<b>Если не заморачиваться</b>',
      `<blockquote>${decision.directRoute.steps[0].bankName}\nПримерно <b>${formatNumber(decision.directRoute.finalAmount)}</b> ${route.targetCurrency}</blockquote>`,
      '',
      '<b>Если пройти по лучшему маршруту</b>',
      `<blockquote>${routeLabel}\nПримерно <b>${formatNumber(route.finalAmount)}</b> ${route.targetCurrency}</blockquote>`,
      '',
      '<b>Выгода</b>',
      `<blockquote>+<b>${formatNumber(decision.gainInTarget)}</b> ${route.targetCurrency}`,
    );

    if (decision.approxGainByn != null) {
      lines.push(`Это примерно <b>${formatNumber(decision.approxGainByn)}</b> BYN дополнительной выгоды`);
    }

    lines.push('</blockquote>', '', '<b>Стоит ли заморачиваться?</b>', `<blockquote>${decision.verdict}</blockquote>`);
  }

  return lines.join('\n');
}

export function buildExchangeMessage({
  amount,
  sourceCurrency,
  calc,
  targetCurrency = TARGET_MODE_ALL,
  resultView = RESULT_VIEW_COMPACT,
}) {
  if (!calc.bestRoutes.length) {
    return 'Не удалось найти подходящие маршруты обмена.';
  }

  if (targetCurrency && targetCurrency !== TARGET_MODE_ALL) {
    const route = getRouteByTarget(calc, targetCurrency);
    if (!route) {
      return `Не удалось найти маршрут обмена в ${targetCurrency}.`;
    }
    return resultView === RESULT_VIEW_DETAILED
      ? buildTargetRouteMessage({ amount, sourceCurrency, route, calc })
      : buildCompactTargetRouteMessage({ amount, sourceCurrency, route, calc });
  }

  const header = `<b>Сумма</b>: <b>${formatNumber(amount)}</b> ${sourceCurrency}`;
  const summary = buildRoutesSummary(calc);
  return `${header}\n\n${summary}`;
}

