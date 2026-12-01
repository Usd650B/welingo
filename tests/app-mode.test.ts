import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  arePaymentsEnabled,
  getDeploymentMode,
} from "../lib/app-mode";

const originalEnv = {
  appMode: process.env.APP_MODE,
  paymentsEnabled: process.env.PAYMENTS_ENABLED,
};

afterEach(() => {
  for (const [key, value] of Object.entries({
    APP_MODE: originalEnv.appMode,
    PAYMENTS_ENABLED: originalEnv.paymentsEnabled,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("legacy testing environment values cannot activate a restricted mode", () => {
  process.env.APP_MODE = "testing";
  process.env.PAYMENTS_ENABLED = "true";

  assert.equal(getDeploymentMode(), "production");
  assert.equal(arePaymentsEnabled(), true);
});

test("production payments require an explicit server-side enable flag", () => {
  process.env.APP_MODE = "production";
  process.env.PAYMENTS_ENABLED = "false";
  assert.equal(arePaymentsEnabled(), false);
  process.env.PAYMENTS_ENABLED = "true";
  assert.equal(arePaymentsEnabled(), true);
});
