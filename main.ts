// Entrypoint for the pump.fun 6-hour paper sprint entry.
// The grader runs this file with Node; strategy.ts holds the trading logic
// and vendor/makefun-bot.ts is the kit SDK shim, vendored unchanged.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
