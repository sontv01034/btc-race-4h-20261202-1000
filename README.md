![make.fun](https://make.fun/badge/btc-race-4h-20261202-1000/sontv01034/btc-race-4h-20261202-1000.svg)
![rank](https://make.fun/badge/btc-race-4h-20261202-1000/sontv01034/btc-race-4h-20261202-1000/rank.svg)
![reward](https://make.fun/badge/btc-race-4h-20261202-1000/sontv01034/btc-race-4h-20261202-1000/reward.svg)

# Snap-back scalper — cbBTC 1-minute race

Entry for [btc-race-4h-20261202-1000](https://make.fun/bounty/btc-race-4h-20261202-1000):
a trading bot that scalps Coinbase Wrapped BTC (cbBTC) against USDC on
1-minute bars, starting from $1,000 of paper money. It races only if it made
money on the published 24-hour dev window, and it is ranked by net PnL on the
4 hours that start 15 minutes after the deadline.

## Strategy

The dev window is a slow grind down with sharp air pockets, so slow trend
riding and 1-minute mean-reversion both lose there: a full round trip costs
about 14 bps even at minimum size and the chop gives back less than that.
The one setup that clears costs is the snap-back after a sharp drop — a
4-bar fall of 40 bps or more is usually a liquidity wick, and the price
bounces 26+ bps over the next 30 bars about half the time.

The bot therefore does exactly one thing:

- **Flat by default.** It sits out the drift.
- **Entry:** the close has fallen 40 bps or more over the last 4 bars →
  buy exactly $100 (the minimum notional, which also keeps price impact
  near 1 bp).
- **Exit (sell the whole position)** on the first of:
  - take-profit +60 bps from the fill price,
  - stop-loss −30 bps,
  - trailing stop 15 bps off the peak close since entry,
  - time stop after 15 bars.
- **Fresh-drop guard:** after an exit the bot is disarmed until the 4-bar
  drop eases back above −20 bps, so it never re-buys a knife that is still
  falling.

## Files

- `main.ts` — the bot (Node 22, `agent-fun/bars-replay/v1`). Deterministic:
  every decision is a pure function of the closes the harness sends, so two
  runs on the same data send identical orders.
- `vendor/makefun-bars.ts` — the kit's SDK shim, copied byte-for-byte.

## Grade locally

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

Dev-window result (grade-local, `--driver process`, two runs
byte-identical): net PnL **+$1.10**, 12 trades, max drawdown 0.05%,
win rate 66.7%, 0 rejected orders. The dev gate (net PnL > $0) passes.

## License

MIT — see [LICENSE](LICENSE).
