# btc-ledger-w9-defensive-b

[![make.fun · BTC Ledger](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/binasalama12/btc-ledger-w9-defensive-b/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/binasalama12/btc-ledger-w9-defensive-b/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A single dip ticket: the first asset to close 1.8% below its trailing 64-close mean (at or before step 239) is bought at the 20% minimum size, then the bot never trades again. The position exits at the mean, on a 2.5% trailing stop, or after 32 steps.

Practice window: score 0.9981, final BTC 1.0007, worst drawdown 0.26%, 2 trades. See [STRATEGY.md](STRATEGY.md) for the full description.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/btc-ledger/v1` on stdin/stdout: one JSON candle line in (ETH, SOL and RAY quoted in BTC, 15-minute candles), one JSON decision line out. Node 22, standard library only, no network, no wall clock, fully deterministic.

---

<sub>Entered on [make.fun](https://make.fun/?ref=p1pedvy0&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
