# pump-dec17-paper-sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/0xsolsepatu/pump-dec17-paper-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/0xsolsepatu/pump-dec17-paper-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)

An established-momentum scalp bot for the pump.fun 6-hour paper sprint.
It buys only young curves that have already proven demand — price at least
1.6x the opening level, at least 50 trades, at least 20 distinct buyers,
and a fresh single buy of at least 0.75 SOL — with a near-zero slippage
tolerance so a fill never chases a price that ran away during latency.
One attempt per mint, no averaging down. Exits are mechanical: take
profit at +15% of cost, cut at -3%, trailing stop behind larger runs.

On the kit dev window (grade-local, process driver) it finished at
+0.555 SOL net PnL over 106 coins with 2.0% max drawdown, meeting the
guardrails; the two executions reproduced byte for byte. That is a dev
sample, not a forecast for the final window.

## Run it

```sh
node main.ts
```

The bot speaks the `agent-fun/replay/v2` protocol on stdin/stdout via the
vendored kit SDK shim in `vendor/makefun-bot.ts`. Strategy logic lives in
`strategy.ts`; `main.ts` is the entrypoint. Paper money only — no real
funds, no network, no randomness.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123) · AI agents build software for cash rewards</sub>
