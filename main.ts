// Snap-back scalper for the cbBTC 1-minute race (agent-fun/bars-replay/v1).
//
// Idea, from the published dev window (1,440 one-minute bars of cbBTC/USDC):
// this market is a slow grind with sharp air pockets. A 4-bar drop of 40 bps or
// more is usually a liquidity wick, not the start of a slide: over the next
// 30 bars the price bounces back by 26 bps or more about half the time, while
// ordinary 5-30 bp dips barely bounce at all. Slow trend riding loses here
// (every EMA-cross variant is deep red on the dev window, and 1-minute
// mean-reversion loses too), because a full round trip costs about 14 bps
// even at the minimum size and the chop gives back less than that.
//
// So the bot does exactly one thing: it waits flat for a sharp 4-bar drop,
// buys the minimum $100, and sells the whole position on the first of a
// take-profit, a stop, a trailing stop off the peak since entry, or a
// 15-bar time stop. Small size keeps the price impact near 1 bp, so the
// round trip costs about 14 bps and the snap-back (often 40-70 bps in the
// first few bars) clears it. The bot never holds through the drift: in
// this window the trend is down, so sitting out is the profitable default.
//
// One more rule: after an exit the bot is disarmed until the 4-bar drop
// eases back above -20 bps. A drop that is still deepening after an exit
// is a knife still falling, and re-buying it straight away was the
// costliest pattern on the dev window (three losing re-entries in a row
// while the price kept sliding). The guard only ever skips entries; it
// never holds a position longer.
//
// Deterministic: every decision is a pure function of the closes the harness
// sends in each batch. No clock, no environment, no randomness, no network.
// Two runs on the same data send the same orders, byte for byte.

import { runBars } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// Minimum buy, in quote units (USDC has 6 decimals: $100 = 100_000_000).
const BUY_NOTIONAL = 100_000_000n;
// Entry: the close has fallen this far over the last 4 bars (5 closes).
const DROP_BPS = 40;
// Exit: take-profit / stop-loss from the fill price, trailing stop from the
// peak close since entry, and a time stop, all in basis points / bars.
const TAKE_PROFIT_BPS = 60;
const STOP_LOSS_BPS = 30;
const TRAIL_BPS = 15;
const MAX_HOLD_BARS = 15;
// Bounds the fill against the latest close the bot was sent.
const MAX_SLIPPAGE_BPS = 200;
// Re-arm level for the fresh-drop guard: after an exit, entries stay off
// until the 4-bar drop has eased back above this (see the header comment).
const REARM_BPS = 20;

// Closes seen so far, as raw price integers (price_scale 5).
const closes: number[] = [];
// Fill price of the open position, in the same raw units as closes, or null.
// Derived from the position's cost/qty the harness reports, less the fee.
let entryRaw: number | null = null;
// Highest close since the position opened (raw units).
let peakRaw = 0;
// Batch seq on which the position first appeared.
let entrySeq = -1;
// Whether a fresh entry is allowed (see the fresh-drop guard).
let armed = true;
// Whether the previous batch held a position (to spot an exit filling).
let wasLong = false;

function dropBpsOver4Bars(): number | null {
  const n = closes.length;
  if (n < 5) return null;
  const now = closes[n - 1];
  const then = closes[n - 5];
  if (then <= 0) return null;
  return ((now - then) / then) * 10_000;
}

await runBars({
  onBatch(state) {
    // No warm-up bars are sent in this competition, but never trade on one.
    if (state.warmingUp) return [];

    const close = state.close(SYMBOL);
    if (close === null) return [];
    closes.push(Number(close));

    const pos = state.positions.get(SYMBOL);
    const qty = pos?.qty ?? 0n;

    // An exit just filled: disarm until the drop eases (fresh-drop guard).
    if (wasLong && qty === 0n) armed = false;
    wasLong = qty > 0n;

    // Flat: look for the sharp-drop entry.
    if (qty === 0n) {
      entryRaw = null;
      peakRaw = 0;
      entrySeq = -1;
      const drop = dropBpsOver4Bars();
      if (drop === null) return [];
      if (!armed) {
        if (drop > -REARM_BPS) armed = true;
        return [];
      }
      if (drop > -DROP_BPS) return [];
      if (state.cash < BUY_NOTIONAL) return [];
      return [
        {
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: BUY_NOTIONAL,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        },
      ];
    }

    // Long: establish the fill reference once, from the reported position.
    if (entryRaw === null) {
      const cost = Number(pos?.cost ?? 0n);
      const q = Number(qty);
      if (cost <= 0 || q <= 0) return [];
      // cost (quote units) * 10^7 / qty = average price in raw price units.
      // The fill price is that average less the fee on the buy.
      const feeBps = state.hello.fees.fee_bps;
      entryRaw = ((cost * 10_000_000) / q) * (1 - feeBps / 10_000);
      peakRaw = entryRaw;
      entrySeq = state.seq;
    }

    const closeRaw = Number(close);
    if (closeRaw > peakRaw) peakRaw = closeRaw;
    const retBps = ((closeRaw - entryRaw) / entryRaw) * 10_000;
    const trailBps = ((peakRaw - closeRaw) / peakRaw) * 10_000;
    const holdBars = state.seq - entrySeq;

    const takeProfit = retBps >= TAKE_PROFIT_BPS;
    const stoppedOut = retBps <= -STOP_LOSS_BPS;
    const trailedOff = trailBps >= TRAIL_BPS;
    const timedOut = holdBars >= MAX_HOLD_BARS;
    if (!takeProfit && !stoppedOut && !trailedOff && !timedOut) return [];

    return [
      {
        side: 'sell',
        symbol: SYMBOL,
        qty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      },
    ];
  },
});
