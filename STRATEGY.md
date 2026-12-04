# Strategy — Defensive-B

A single dip ticket: the first asset to close 1.8% below its trailing 64-close mean (at or before step 239) is bought at the 20% minimum size, then the bot never trades again. The position exits at the mean, on a 2.5% trailing stop, or after 32 steps.

## How decisions are made

The bot mirrors its account with the ledger's exact integer arithmetic (pBTC amounts, BigInt quantities, fills at the next candle's open of the same asset with the 0.3% fee, orders lapsing when the asset has no candle at the next step), so position sizes, trailing levels and the drawdown guard are computed on true holdings, never on estimates. It answers every candle line with exactly one decision and is fully deterministic.

## Practice result

Practice window: score 0.9981, final BTC 1.0007, worst drawdown 0.26%, 2 trades.
