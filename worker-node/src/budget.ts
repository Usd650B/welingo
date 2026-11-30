import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

type BudgetState = {
  day: string;
  spentUsd: number;
  reservations: Record<string, { remainingUsd: number; chargedUsd: number }>;
};

const budgetPath =
  process.env.OPENAI_BUDGET_STATE_PATH?.trim() ||
  join(homedir(), ".welingo", "openai-daily-budget.json");
const configuredLimit = Number(process.env.OPENAI_DAILY_BUDGET_USD ?? 1);
const dailyLimitUsd =
  Number.isFinite(configuredLimit) && configuredLimit > 0 ? configuredLimit : 1;
const configuredReservation = Number(
  process.env.OPENAI_TURN_RESERVATION_USD ?? 0.3
);
const turnReservationUsd =
  Number.isFinite(configuredReservation) && configuredReservation > 0
    ? configuredReservation
    : 0.3;

let lock = Promise.resolve();

async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = lock;
  let release!: () => void;
  lock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

async function readState(): Promise<BudgetState> {
  try {
    const data = JSON.parse(await readFile(budgetPath, "utf8")) as BudgetState;
    if (
      data.day === todayUtc() &&
      Number.isFinite(data.spentUsd) &&
      data.reservations &&
      typeof data.reservations === "object"
    ) {
      return data;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error("Could not read the OpenAI daily budget state.", {
        cause: error,
      });
    }
  }
  return { day: todayUtc(), spentUsd: 0, reservations: {} };
}

async function writeState(state: BudgetState): Promise<void> {
  await mkdir(dirname(budgetPath), { recursive: true });
  const tempPath = `${budgetPath}.${process.pid}.tmp`;
  await writeFile(tempPath, JSON.stringify(state), { encoding: "utf8" });
  await rename(tempPath, budgetPath);
}

export async function reserveOpenAIBudget(key: string): Promise<boolean> {
  return withLock(async () => {
    const state = await readState();
    if (state.reservations[key] !== undefined) return true;
    const reserved = Object.values(state.reservations).reduce(
      (sum, reservation) => sum + reservation.remainingUsd,
      0
    );
    if (state.spentUsd + reserved + turnReservationUsd > dailyLimitUsd) {
      return false;
    }
    state.reservations[key] = {
      remainingUsd: turnReservationUsd,
      chargedUsd: 0,
    };
    await writeState(state);
    return true;
  });
}

export async function consumeOpenAIBudget(
  key: string,
  providerAudioSeconds: number
): Promise<boolean> {
  return withLock(async () => {
    const state = await readState();
    const reservation = state.reservations[key];
    if (!reservation) return false;
    const amount =
      Math.max(0, Number.isFinite(providerAudioSeconds) ? providerAudioSeconds : 0) *
      (0.5 / 60);
    const additional = Math.max(0, amount - reservation.remainingUsd);
    const totalReserved = Object.values(state.reservations).reduce(
      (sum, item) => sum + item.remainingUsd,
      0
    );
    if (
      state.spentUsd + totalReserved + additional >
      dailyLimitUsd + Number.EPSILON
    ) {
      return false;
    }
    reservation.remainingUsd = Math.max(
      0,
      reservation.remainingUsd + additional - amount
    );
    reservation.chargedUsd += amount;
    state.spentUsd += amount;
    await writeState(state);
    return true;
  });
}

export async function settleOpenAIBudget(
  key: string,
  estimatedProviderCostUsd: number,
  providerAudioSeconds: number
): Promise<void> {
  await withLock(async () => {
    const state = await readState();
    const reserved = state.reservations[key];
    if (reserved === undefined) return;
    delete state.reservations[key];
    const metricEstimate = Number.isFinite(estimatedProviderCostUsd)
      ? Math.max(0, estimatedProviderCostUsd)
      : reserved.remainingUsd + reserved.chargedUsd;
    const conservativeEstimate = Number.isFinite(providerAudioSeconds)
      ? Math.max(0, providerAudioSeconds) * (0.5 / 60)
      : reserved.remainingUsd + reserved.chargedUsd;
    const finalEstimate = Math.max(metricEstimate, conservativeEstimate);
    state.spentUsd = Math.max(
      0,
      state.spentUsd + finalEstimate - reserved.chargedUsd
    );
    await writeState(state);
  });
}

export async function releaseOpenAIBudget(key: string): Promise<void> {
  await withLock(async () => {
    const state = await readState();
    if (state.reservations[key] === undefined) return;
    delete state.reservations[key];
    await writeState(state);
  });
}

export async function getOpenAIBudgetStatus() {
  return withLock(async () => {
    const state = await readState();
    const reservedUsd = Object.values(state.reservations).reduce(
      (sum, reservation) => sum + reservation.remainingUsd,
      0
    );
    return {
      day: state.day,
      dailyLimitUsd,
      spentUsd: Number(state.spentUsd.toFixed(4)),
      reservedUsd: Number(reservedUsd.toFixed(4)),
      remainingUsd: Number(
        Math.max(0, dailyLimitUsd - state.spentUsd - reservedUsd).toFixed(4)
      ),
    };
  });
}
