// Defensive-B: a deliberately timid, single-ticket dip buyer.
//
// The whole idea is capital preservation with one small exception. We sit in
// cash for almost the entire window and wait for one asset to fall noticeably
// below its own recent average. That dislocation is the only entry signal we
// trust. When it appears we spend the smallest allowed slice of equity
// (20 percent) on that asset, and we consider the ticket spent the instant
// the order is placed -- even if the order then lapses unfilled, we never
// try again. One trade is enough for eligibility; a second one can only
// add risk.
//
// The position, if it fills, is closed on the first of three exits:
//   1. the close climbs back to its trailing mean (the dip has healed),
//   2. the close falls 2.5 percent below the best close seen since entry
//      (the dip was actually the start of a slide, so we cut it), or
//   3. 32 steps have passed since the fill (we do not overstay).
//
// All bookkeeping below mirrors the ledger rules exactly, in integers, so
// the sizes we compute at decision time match what the grader will do.

import { createInterface } from "node:readline";

// ---- Tunable parameters (the calibration this variant is built around) ----
const MEAN_LEN = 64; // closes in the trailing mean
const DIP_NUM = 982n; // entry: close <= mean * 982/1000  (a 1.8% dip)
const DIP_DEN = 1000n;
const LAST_ENTRY_STEP = 239; // no new entries after this step
const BUY_PCT = 20; // minimum allowed order size
const STOP_NUM = 975n; // trailing stop: close <= best * 975/1000 (2.5%)
const STOP_DEN = 1000n;
const MAX_HOLD_STEPS = 32; // time exit

const ONE = 1_000_000_000_000n; // starting BTC balance, in pBTC
const UNIT = 1_000_000_000_000n; // quantities are counted in 10^-12 units
const FEE_KEEP = 9970n; // fills keep 99.70% (0.3% fee)
const FEE_BASE = 10000n;

// ---- Account mirror -------------------------------------------------------

type PendingOrder = {
  side: "buy" | "sell";
  step: number; // step on which the order was decided
  spend: bigint; // buys: pBTC committed; sells: unused, kept at 0
  qty: bigint; // sells: units to deliver; buys: unused, kept at 0
};

type AssetState = {
  closes: bigint[]; // every close seen, oldest first
  mark: bigint; // latest close, used to value the position
  qty: bigint; // units currently held
  pending: PendingOrder | null;
};

let btcBalance: bigint = ONE;
const assets = new Map<string, AssetState>();

function stateFor(name: string): AssetState {
  let s = assets.get(name);
  if (s === undefined) {
    s = { closes: [], mark: 0n, qty: 0n, pending: null };
    assets.set(name, s);
  }
  return s;
}

// Marked value of a holding, floored exactly as the ledger floors it.
function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / UNIT;
}

// Total equity E: cash plus every position marked at its latest close.
function totalEquity(): bigint {
  let total = btcBalance;
  for (const s of assets.values()) {
    if (s.qty > 0n && s.mark > 0n) total += valueOf(s.qty, s.mark);
  }
  return total;
}

// BTC already committed to buy orders that have not filled yet.
function reservedSpends(): bigint {
  let reserved = 0n;
  for (const s of assets.values()) {
    if (s.pending !== null && s.pending.side === "buy") {
      reserved += s.pending.spend;
    }
  }
  return reserved;
}

// ---- Single-ticket strategy state -----------------------------------------
let ticketUsed = false; // flips to true the moment the one buy is placed
let heldAsset: string | null = null; // asset of the live position, if any
let entryStep = -1; // step on which the buy filled
let bestCloseSinceEntry = 0n; // high-water close for the trailing stop

// Settle a pending order for this asset against the candle that just
// arrived. Fills only happen at the open of the candle exactly one step
// after the decision; a wider gap means the order lapsed.
function settle(state: AssetState, name: string, step: number, open: bigint): void {
  const order = state.pending;
  if (order === null) return;
  state.pending = null;

  if (step !== order.step + 1) return; // lapsed, nothing changes hands

  if (order.side === "buy") {
    const afterFee = (order.spend * FEE_KEEP) / FEE_BASE;
    const bought = (afterFee * UNIT) / open;
    btcBalance -= order.spend;
    state.qty += bought;
    if (bought > 0n) {
      heldAsset = name;
      entryStep = step;
      bestCloseSinceEntry = 0n; // the deciding code below seeds it
    }
  } else {
    const deliver = order.qty < state.qty ? order.qty : state.qty;
    if (deliver > 0n) {
      const gross = valueOf(deliver, open);
      btcBalance += (gross * FEE_KEEP) / FEE_BASE;
      state.qty -= deliver;
    }
    if (state.qty === 0n) {
      heldAsset = null;
      entryStep = -1;
      bestCloseSinceEntry = 0n;
    }
  }
}

// Sum of the last MEAN_LEN closes, or null while history is too short.
function trailingMeanSum(state: AssetState): bigint | null {
  if (state.closes.length < MEAN_LEN) return null;
  let sum = 0n;
  for (let i = state.closes.length - MEAN_LEN; i < state.closes.length; i++) {
    sum += state.closes[i]!;
  }
  return sum;
}

// Decide the answer for one incoming candle line.
function decide(
  name: string,
  step: number,
  open: bigint,
  close: bigint,
): string {
  const state = stateFor(name);

  // Fills for this step happen before any decision on it.
  settle(state, name, step, open);
  state.mark = close;
  state.closes.push(close);

  // While an order for this asset is still waiting, we must not stack
  // another one on top of it.
  if (state.pending !== null) return `{"action":"hold"}`;

  // ---- Exit side: we hold this asset, look for a reason to leave. ----
  if (heldAsset === name && state.qty > 0n) {
    if (close > bestCloseSinceEntry) bestCloseSinceEntry = close;

    const meanSum = trailingMeanSum(state);
    const backAtMean =
      meanSum !== null && close * BigInt(MEAN_LEN) >= meanSum;
    const stoppedOut =
      bestCloseSinceEntry > 0n &&
      close * STOP_DEN <= bestCloseSinceEntry * STOP_NUM;
    const heldTooLong = entryStep >= 0 && step - entryStep >= MAX_HOLD_STEPS;

    if (backAtMean || stoppedOut || heldTooLong) {
      // Sell everything: size the order from mirrored equity at the
      // latest close, exactly as the ledger will.
      const equity = totalEquity();
      const wantUnits = (equity * UNIT) / close; // pct is 100
      const deliver = wantUnits >= state.qty ? state.qty : wantUnits;
      state.pending = { side: "sell", step, spend: 0n, qty: deliver };
      return `{"action":"sell","pct":100}`;
    }
    return `{"action":"hold"}`;
  }

  // If some other asset holds our one position, this asset stays idle.
  if (heldAsset !== null) return `{"action":"hold"}`;

  // ---- Entry side: the single ticket, spent at most once. ----
  if (!ticketUsed && step <= LAST_ENTRY_STEP) {
    const meanSum = trailingMeanSum(state);
    if (meanSum !== null) {
      // close <= (meanSum / MEAN_LEN) * DIP_NUM / DIP_DEN, cross-multiplied
      // so the comparison stays in exact integers.
      const dipped =
        close * BigInt(MEAN_LEN) * DIP_DEN <= meanSum * DIP_NUM;
      if (dipped) {
        const equity = totalEquity();
        const spend = (equity * BigInt(BUY_PCT)) / 100n;
        const freeCash = btcBalance - reservedSpends();
        if (spend > 0n && spend <= freeCash) {
          ticketUsed = true; // spent now, whatever happens to the fill
          state.pending = { side: "buy", step, spend, qty: 0n };
          return `{"action":"buy","pct":${BUY_PCT}}`;
        }
      }
    }
  }

  return `{"action":"hold"}`;
}

// ---- Line protocol ----------------------------------------------------------

const stepByTime = new Map<number, number>();
let stepCount = 0;

function stepIndexOf(t: number): number {
  let idx = stepByTime.get(t);
  if (idx === undefined) {
    idx = stepCount;
    stepCount += 1;
    stepByTime.set(t, idx);
  }
  return idx;
}

const rl = createInterface({ input: process.stdin, terminal: false });

rl.on("line", (line) => {
  if (line.trim().length === 0) return;
  const candle = JSON.parse(line) as {
    asset: string;
    t: number;
    open: string;
    close: string;
  };
  const step = stepIndexOf(candle.t);
  const answer = decide(
    candle.asset,
    step,
    BigInt(candle.open),
    BigInt(candle.close),
  );
  process.stdout.write(answer + "\n");
});
