// Established-momentum scalp for the pump.fun replay.
//
// Idea: most new curves die, and curve plus transaction fees take a few
// percent of a round trip, so buying everything early bleeds. This bot only
// buys a young curve that has already proven demand: price well above its
// opening level, at least fifty trades and twenty distinct buyers, and a
// fresh single buy of at least 0.75 SOL in the deciding batch. The buy uses
// a near-zero slippage tolerance, so it fills only if the price has not run
// away during the two-slot latency; a rejected attempt is not retried, which
// keeps the bot from chasing a top. One attempt per mint, never averaging
// down. Exits are mechanical and tight: take profit at +15 percent of cost,
// cut at -3 percent, with a trailing stop behind larger runs. Parameters
// were chosen on the kit dev window split into four coin cohorts, favouring
// settings that were profitable in most cohorts while still trading at
// least twenty coins per cohort. Everything is a pure function of the
// batches delivered by the harness, so two runs agree byte for byte.

import type { Batch, Bot, BotState, OrderInput } from './vendor/makefun-bot.ts';

export interface Params {
  stakeSol: number;
  minRealSol: number;
  maxRealSol: number;
  minRatio: number;
  maxRatio: number;
  minBuyers: number;
  minTrades: number;
  flowWindowSlots: number;
  minBuyShare: number;
  minRecentBuySol: number;
  minRecentGain: number;
  minAgeSlots: number;
  maxAgeSlots: number;
  takeProfit: number;
  stopLoss: number;
  trailArm: number;
  trailGiveback: number;
  holdSlots: number;
  holdMinRatio: number;
  staleSlots: number;
  buySlippageBps: number;
  sellSlippageBps: number;
  minSingleBuySol: number;
  scaleOutRatio: number;
  scaleOutFraction: number;
  retryCooldownSlots: number;
  maxBuyAttempts: number;
  maxAttemptsPerCoin: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeSol: 0.25,
  minRealSol: 2.0,
  maxRealSol: 50,
  minRatio: 1.6,
  maxRatio: 8.0,
  minBuyers: 20,
  minTrades: 50,
  flowWindowSlots: 750,
  minBuyShare: 0.55,
  minRecentBuySol: 0,
  minRecentGain: -0.1,
  minAgeSlots: 0,
  maxAgeSlots: 3000,
  takeProfit: 1.15,
  stopLoss: 0.97,
  trailArm: 1.25,
  trailGiveback: 0.78,
  holdSlots: 20000,
  holdMinRatio: 0.95,
  staleSlots: 999999,
  buySlippageBps: 10,
  sellSlippageBps: 900,
  minSingleBuySol: 0.75,
  scaleOutRatio: 99,
  scaleOutFraction: 0,
  retryCooldownSlots: 1500,
  maxBuyAttempts: 8,
  maxAttemptsPerCoin: 1,
};

interface FlowTick {
  slot: number;
  buy: boolean;
  sol: number;
}

interface PriceTick {
  slot: number;
  price: number;
}

interface Coin {
  bornSlot: number;
  firstPrice: number;
  lastPrice: number;
  lastTradeSlot: number;
  trades: number;
  buyers: Set<string>;
  flow: FlowTick[];
  prices: PriceTick[];
  tried: boolean;
  entrySlot: number;
  peakValueRatio: number;
  scaledOut: boolean;
  lastAttemptSlot: number;
  attempts: number;
}

const LAMPORTS = 1_000_000_000;

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

export function createStrategy(params: Params): Bot {
  const coins = new Map<string, Coin>();

  function coinFor(mint: string, slot: number, price: number): Coin {
    let coin = coins.get(mint);
    if (coin === undefined) {
      coin = {
        bornSlot: slot,
        firstPrice: price,
        lastPrice: price,
        lastTradeSlot: slot,
        trades: 0,
        buyers: new Set<string>(),
        flow: [],
        prices: [],
        tried: false,
        entrySlot: -1,
        peakValueRatio: 0,
        scaledOut: false,
        lastAttemptSlot: -1_000_000,
        attempts: 0,
      };
      coins.set(mint, coin);
    }
    return coin;
  }

  function observe(batch: Batch): void {
    for (const fill of batch.fills) {
      if (fill.side !== 'buy') continue;
      const coin = coins.get(fill.mint);
      if (coin === undefined) continue;
      if (fill.status === 'filled') {
        coin.tried = true;
        coin.entrySlot = fill.slot;
        coin.peakValueRatio = 0;
        coin.scaledOut = false;
      }
    }
    for (const event of batch.events) {
      if (event.event === 'CreateEvent') {
        const price = priceOf(BigInt(event.virtual_quote_reserves), BigInt(event.virtual_token_reserves));
        const coin = coinFor(event.mint, event.slot, price);
        coin.bornSlot = event.slot;
        if (coin.firstPrice <= 0) coin.firstPrice = price;
        coin.lastPrice = price;
      } else if (event.event === 'TradeEvent') {
        const price = priceOf(BigInt(event.virtual_quote_reserves), BigInt(event.virtual_token_reserves));
        const coin = coinFor(event.mint, event.slot, price);
        if (coin.firstPrice <= 0) coin.firstPrice = price;
        coin.lastPrice = price;
        coin.lastTradeSlot = event.slot;
        coin.trades += 1;
        if (event.is_buy) coin.buyers.add(event.user);
        coin.flow.push({ slot: event.slot, buy: event.is_buy, sol: Number(BigInt(event.sol_amount)) / LAMPORTS });
        coin.prices.push({ slot: event.slot, price });
        const cutoff = event.slot - params.flowWindowSlots * 2;
        while (coin.flow.length > 0 && coin.flow[0]!.slot < cutoff) coin.flow.shift();
        while (coin.prices.length > 0 && coin.prices[0]!.slot < cutoff) coin.prices.shift();
      }
    }
  }

  function recentFlow(coin: Coin, slot: number): { buySol: number; sellSol: number; gain: number } {
    const cutoff = slot - params.flowWindowSlots;
    let buySol = 0;
    let sellSol = 0;
    for (const tick of coin.flow) {
      if (tick.slot < cutoff) continue;
      if (tick.buy) buySol += tick.sol;
      else sellSol += tick.sol;
    }
    let oldPrice = 0;
    for (const tick of coin.prices) {
      if (tick.slot >= cutoff) break;
      oldPrice = tick.price;
    }
    const gain = oldPrice > 0 ? coin.lastPrice / oldPrice - 1 : 0;
    return { buySol, sellSol, gain };
  }

  function exitOrders(state: BotState, batch: Batch, budget: number): OrderInput[] {
    const orders: OrderInput[] = [];
    const pendingMints = new Set<string>();
    for (const pending of state.pending.values()) pendingMints.add(pending.order.mint);
    for (const [mint, holding] of state.positions) {
      if (orders.length >= budget) break;
      if (pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      const coin = coins.get(mint);
      if (curve === undefined || curve.complete || coin === undefined) continue;
      const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      const value = Number(holding.token_amount) * price;
      const ratio = holding.cost_lamports > 0n ? value / Number(holding.cost_lamports) : 0;
      if (ratio > coin.peakValueRatio) coin.peakValueRatio = ratio;
      const age = batch.slot - coin.entrySlot;
      const quiet = batch.slot - coin.lastTradeSlot;
      const hitTarget = ratio >= params.takeProfit;
      const hitStop = ratio <= params.stopLoss;
      const trailed =
        coin.peakValueRatio >= params.trailArm && ratio <= coin.peakValueRatio * params.trailGiveback;
      const timedOut = age >= params.holdSlots && ratio < params.holdMinRatio;
      const wentStale = age >= 400 && quiet >= params.staleSlots;
      if (hitTarget || hitStop || trailed || timedOut || wentStale) {
        orders.push({
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: params.sellSlippageBps,
        });
      } else if (!coin.scaledOut && params.scaleOutFraction > 0 && ratio >= params.scaleOutRatio) {
        coin.scaledOut = true;
        const part =
          (holding.token_amount * BigInt(Math.round(params.scaleOutFraction * 1000))) / 1000n;
        if (part > 0n) {
          orders.push({
            side: 'sell',
            mint,
            token_amount: part,
            max_slippage_bps: params.sellSlippageBps,
          });
        }
      }
    }
    return orders;
  }

  function entryOrders(state: BotState, batch: Batch, budget: number): OrderInput[] {
    const orders: OrderInput[] = [];
    if (budget <= 0) return orders;
    const pendingMints = new Set<string>();
    for (const pending of state.pending.values()) pendingMints.add(pending.order.mint);
    const txFee = state.txFeeLamports();
    let free = state.freeCashLamports();
    const seenNow = new Set<string>();
    const biggestBuyNow = new Map<string, number>();
    for (const event of batch.events) {
      if (event.event !== 'TradeEvent' || !event.is_buy) continue;
      const sol = Number(BigInt(event.sol_amount)) / LAMPORTS;
      if (sol > (biggestBuyNow.get(event.mint) ?? 0)) biggestBuyNow.set(event.mint, sol);
    }
    const candidates: { mint: string; score: number; amount: bigint }[] = [];
    for (const event of batch.events) {
      if (event.event !== 'TradeEvent' || seenNow.has(event.mint)) continue;
      seenNow.add(event.mint);
      const coin = coins.get(event.mint);
      const curve = state.curves.get(event.mint);
      if (coin === undefined || curve === undefined || curve.complete) continue;
      if (coin.tried || state.positions.has(event.mint)) continue;
      if (pendingMints.has(event.mint)) continue;
      if (batch.slot - coin.lastAttemptSlot < params.retryCooldownSlots) continue;
      if ((biggestBuyNow.get(event.mint) ?? 0) < params.minSingleBuySol) continue;
      const age = batch.slot - coin.bornSlot;
      if (age < params.minAgeSlots || age > params.maxAgeSlots) continue;
      if (coin.trades < params.minTrades || coin.buyers.size < params.minBuyers) continue;
      const realSol = Number(curve.real_quote_reserves) / LAMPORTS;
      if (realSol < params.minRealSol || realSol > params.maxRealSol) continue;
      if (coin.firstPrice <= 0) continue;
      const ratio = coin.lastPrice / coin.firstPrice;
      if (ratio < params.minRatio || ratio > params.maxRatio) continue;
      const flow = recentFlow(coin, batch.slot);
      const totalFlow = flow.buySol + flow.sellSol;
      if (totalFlow <= 0 || flow.buySol < params.minRecentBuySol) continue;
      if (flow.buySol / totalFlow < params.minBuyShare) continue;
      if (flow.gain < params.minRecentGain) continue;
      const cap = state.maxBuyLamports(event.mint);
      const wanted = BigInt(Math.round(params.stakeSol * LAMPORTS));
      const amount = cap < wanted ? (cap * 95n) / 100n : wanted;
      if (amount < 11_000_000n) continue;
      const score = flow.buySol * Math.min(ratio, 4) * (flow.buySol / totalFlow);
      candidates.push({ mint: event.mint, score, amount });
    }
    candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    for (const candidate of candidates) {
      if (orders.length >= budget || orders.length >= params.maxBuyAttempts) break;
      if (free < candidate.amount + txFee) continue;
      const coin = coins.get(candidate.mint)!;
      coin.lastAttemptSlot = batch.slot;
      coin.attempts += 1;
      if (coin.attempts >= params.maxAttemptsPerCoin) coin.tried = true;
      orders.push({
        side: 'buy',
        mint: candidate.mint,
        quote_lamports: candidate.amount,
        max_slippage_bps: params.buySlippageBps,
      });
      free -= candidate.amount + txFee;
    }
    return orders;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      observe(batch);
      const cap = state.hello.caps.max_orders_per_batch;
      const exits = exitOrders(state, batch, cap);
      const entries = entryOrders(state, batch, cap - exits.length);
      return [...exits, ...entries];
    },
  };
}
