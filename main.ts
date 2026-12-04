// BTC Ledger — variant w9 "Defensive-B"
//
// The idea is deliberately boring: risk almost nothing, but do take the
// one trade the rules require. We wait for a real dip — a close at least
// 1.8% under the asset's own trailing 64-close mean — and then spend the
// smallest allowed slice (20% of total equity) on the first asset that
// shows one, provided it appears at or before step 239. That single order
// spends our one ticket: whether it fills or lapses, we never buy again.
//
// The exit is just as mechanical. We sell everything when the price
// climbs back to that same 64-close mean, when it falls 2.5% below the
// best close seen since entry (trailing stop), or once 32 steps have
// passed since the fill — whichever happens first. Most windows this bot
// simply sits in cash, which keeps drawdown tiny by construction.
//
// The account bookkeeping below mirrors the contest ledger exactly with
// bigint arithmetic: equity is the BTC balance plus every position marked
// at its latest close, orders are sized from that equity at decision
// time, and they fill (after the 0.3% fee) at the next candle's open.

import { createInterface } from "node:readline";

// ---- constants -----------------------------------------------------------

const ONE = 1_000_000_000_000n; // starting BTC balance, in pBTC
const UNIT = 1_000_000_000_000n; // quantities are counted in 10^-12 units
const FEE_NUM = 9970n; // fills keep 99.7% (0.3% fee)
const FEE_DEN = 10000n;

const WINDOW = 64; // closes in the trailing mean
const DIP_NUM = 982n; // dip trigger: close <= mean * 982/1000 (1.8% below)
const DIP_DEN = 1000n;
const STOP_NUM = 975n; // trailing stop: close <= best * 975/1000 (2.5%)
const STOP_DEN = 1000n;
const BUY_PCT = 20n; // smallest allowed order size
const SELL_PCT = 100n; // exits close the whole position
const LAST_ENTRY_STEP = 239; // no entries after this step
const MAX_HOLD_STEPS = 32; // time stop, counted from the fill step

// ---- account mirror ------------------------------------------------------

type Pending =
  | { kind: "buy"; spend: bigint; step: number }
  | { kind: "sell"; qty: bigint; step: number };

interface AssetState {
  closes: bigint[]; // every close seen, in arrival order
  mark: bigint; // latest close (0 before the first candle)
  qty: bigint; // units held, in 10^-12 units
  pending: Pending | null;
  entryStep: number; // step at which the current position filled (-1: none)
  bestClose: bigint; // best close since entry
}

function newAsset(): AssetState {
  return {
    closes: [],
    mark: 0n,
    qty: 0n,
    pending: null,
    entryStep: -1,
    bestClose: 0n,
  };
}

let btc = ONE;
const assets = new Map<string, AssetState>();

function stateFor(name: string): AssetState {
  let s = assets.get(name);
  if (!s) {
    s = newAsset();
    assets.set(name, s);
  }
  return s;
}

// Marked value of a quantity at a price, with the ledger's floor rounding.
function value(qty: bigint, price: bigint): bigint {
  return (qty * price) / UNIT;
}

// Total equity E: cash plus all positions at their latest marks.
function equity(): bigint {
  let total = btc;
  for (const s of assets.values()) {
    if (s.qty > 0n && s.mark > 0n) total += value(s.qty, s.mark);
  }
  return total;
}

// Spends already committed to pending buys (they reserve cash until fill).
function reservedSpends(): bigint {
  let total = 0n;
  for (const s of assets.values()) {
    if (s.pending?.kind === "buy") total += s.pending.spend;
  }
  return total;
}

function anyPositionOrPending(): boolean {
  for (const s of assets.values()) {
    if (s.qty > 0n || s.pending !== null) return true;
  }
  return false;
}

// Settle this asset's pending order against the candle that just arrived.
// A fill happens only when this candle is exactly one step after the
// decision step; a larger gap means the order lapsed and is dropped.
function settle(s: AssetState, open: bigint, step: number): void {
  const p = s.pending;
  if (!p) return;
  s.pending = null;
  if (step !== p.step + 1) return; // lapsed, never fills

  if (p.kind === "buy") {
    const afterFee = (p.spend * FEE_NUM) / FEE_DEN;
    const qty = (afterFee * UNIT) / open;
    btc -= p.spend;
    s.qty += qty;
    s.entryStep = step;
    // Anchor the trailing stop at the price actually paid (this open),
    // not the fill candle's close: a sharp drop within the fill candle
    // must count against the stop, not silently lower its reference.
    s.bestClose = open;
  } else {
    const proceeds = (value(p.qty, open) * FEE_NUM) / FEE_DEN;
    btc += proceeds;
    s.qty -= p.qty;
    if (s.qty <= 0n) {
      s.qty = 0n;
      s.entryStep = -1;
      s.bestClose = 0n;
    }
  }
}

// Sum of the last WINDOW closes, or null while history is too short.
function trailingSum(s: AssetState): bigint | null {
  if (s.closes.length < WINDOW) return null;
  let sum = 0n;
  for (let i = s.closes.length - WINDOW; i < s.closes.length; i++) {
    sum += s.closes[i];
  }
  return sum;
}

// ---- strategy ------------------------------------------------------------

let ticketUsed = false; // flips the moment our one buy order is placed

function decide(name: string, s: AssetState, step: number): string {
  const hold = JSON.stringify({ action: "hold" });

  // While an order for this asset is waiting on its fill candle, wait.
  if (s.pending !== null) return hold;

  const close = s.mark;

  // --- exit: we hold this asset, look for a reason to leave ---
  if (s.qty > 0n) {
    if (close > s.bestClose) s.bestClose = close;

    const sum = trailingSum(s);
    const backAtMean =
      sum !== null && close * BigInt(WINDOW) >= sum;
    const trailedDown =
      s.bestClose > 0n && close * STOP_DEN <= s.bestClose * STOP_NUM;
    const heldTooLong =
      s.entryStep >= 0 && step - s.entryStep >= MAX_HOLD_STEPS;

    if (backAtMean || trailedDown || heldTooLong) {
      // Sell sizing follows the ledger: an amount at/above the position
      // sells it in full, and 100% of equity always qualifies.
      const amount = (equity() * SELL_PCT) / 100n;
      let sellQty = (amount * UNIT) / close;
      if (sellQty >= s.qty) sellQty = s.qty;
      s.pending = { kind: "sell", qty: sellQty, step };
      return JSON.stringify({ action: "sell", pct: Number(SELL_PCT) });
    }
    return hold;
  }

  // --- entry: the one ticket, spent on the first qualifying dip ---
  if (ticketUsed) return hold;
  if (step > LAST_ENTRY_STEP) return hold;
  if (anyPositionOrPending()) return hold;

  const sum = trailingSum(s);
  if (sum === null) return hold;

  // close <= (sum / WINDOW) * 982/1000, cross-multiplied to stay exact.
  const dipped = close * BigInt(WINDOW) * DIP_DEN <= sum * DIP_NUM;
  if (!dipped) return hold;

  const spend = (equity() * BUY_PCT) / 100n;
  if (spend <= 0n) return hold;
  if (spend > btc - reservedSpends()) return hold; // ledger would reject it

  s.pending = { kind: "buy", spend, step };
  ticketUsed = true; // spent now, even if the order goes on to lapse
  return JSON.stringify({ action: "buy", pct: Number(BUY_PCT) });
}

// ---- line protocol ---------------------------------------------------------

let currentStep = -1;
let lastT: string | null = null;

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", (line) => {
  const text = line.trim();
  if (text.length === 0) return;

  let candle: any;
  try {
    candle = JSON.parse(text);
  } catch {
    process.stdout.write(JSON.stringify({ action: "hold" }) + "\n");
    return;
  }

  // Steps are distinct t values in arrival order.
  const t = String(candle.t);
  if (t !== lastT) {
    lastT = t;
    currentStep += 1;
  }

  const s = stateFor(String(candle.asset));
  const open = BigInt(candle.open);
  const close = BigInt(candle.close);

  settle(s, open, currentStep); // fills land before this step's decision
  s.mark = close;
  s.closes.push(close);

  process.stdout.write(decide(String(candle.asset), s, currentStep) + "\n");
});
