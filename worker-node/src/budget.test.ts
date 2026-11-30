import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const stateDir = await mkdtemp(join(tmpdir(), "welingo-budget-"));
process.env.OPENAI_BUDGET_STATE_PATH = join(stateDir, "daily.json");
process.env.OPENAI_DAILY_BUDGET_USD = "1";
process.env.OPENAI_TURN_RESERVATION_USD = "0.3";
const budget = await import("./budget.js");

test("daily budget reserves spend, releases unused capacity, and blocks over-limit turns", async () => {
  try {
    assert.equal(await budget.reserveOpenAIBudget("turn-1"), true);
    assert.equal(await budget.reserveOpenAIBudget("turn-1"), true);
    assert.equal(await budget.reserveOpenAIBudget("turn-2"), true);
    assert.equal(await budget.reserveOpenAIBudget("turn-3"), true);
    assert.equal(await budget.reserveOpenAIBudget("turn-4"), false);

    assert.equal(await budget.consumeOpenAIBudget("turn-1", 12), true);
    await budget.settleOpenAIBudget("turn-1", 0.15, 12);
    await budget.releaseOpenAIBudget("turn-2");
    const status = await budget.getOpenAIBudgetStatus();

    assert.equal(status.dailyLimitUsd, 1);
    assert.equal(status.spentUsd, 0.15);
    assert.equal(status.reservedUsd, 0.3);
    assert.equal(status.remainingUsd, 0.55);
    assert.equal(await budget.consumeOpenAIBudget("turn-3", 36), true);
    assert.equal(await budget.consumeOpenAIBudget("turn-3", 60), true);
    assert.equal(await budget.consumeOpenAIBudget("turn-3", 12), false);
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});
