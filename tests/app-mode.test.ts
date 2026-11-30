import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  arePaymentsEnabled,
  getDeploymentMode,
  getTestConversationMaxMinutes,
  isAuthorizedTesterEmail,
} from "../lib/app-mode";

const originalEnv = {
  appMode: process.env.APP_MODE,
  paymentsEnabled: process.env.PAYMENTS_ENABLED,
  maxMinutes: process.env.TEST_CONVERSATION_MAX_MINUTES,
  testerEmails: process.env.APP_TESTER_EMAILS,
  adminEmails: process.env.ADMIN_EMAILS,
};

afterEach(() => {
  for (const [key, value] of Object.entries({
    APP_MODE: originalEnv.appMode,
    PAYMENTS_ENABLED: originalEnv.paymentsEnabled,
    TEST_CONVERSATION_MAX_MINUTES: originalEnv.maxMinutes,
    APP_TESTER_EMAILS: originalEnv.testerEmails,
    ADMIN_EMAILS: originalEnv.adminEmails,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("testing mode disables payments and requires an explicit tester allowlist", () => {
  process.env.APP_MODE = "testing";
  process.env.PAYMENTS_ENABLED = "true";
  process.env.APP_TESTER_EMAILS = "Tester@Example.com";
  process.env.ADMIN_EMAILS = "";

  assert.equal(getDeploymentMode(), "testing");
  assert.equal(arePaymentsEnabled(), false);
  assert.equal(isAuthorizedTesterEmail("tester@example.com"), true);
  assert.equal(isAuthorizedTesterEmail("ordinary@example.com"), false);
  assert.equal(isAuthorizedTesterEmail(null), false);
});

test("production payments require an explicit server-side enable flag", () => {
  process.env.APP_MODE = "production";
  process.env.PAYMENTS_ENABLED = "false";
  assert.equal(arePaymentsEnabled(), false);
  process.env.PAYMENTS_ENABLED = "true";
  assert.equal(arePaymentsEnabled(), true);
});

test("test conversation duration defaults to five minutes and rejects unsafe values", () => {
  process.env.TEST_CONVERSATION_MAX_MINUTES = "";
  assert.equal(getTestConversationMaxMinutes(), 5);
  process.env.TEST_CONVERSATION_MAX_MINUTES = "0";
  assert.equal(getTestConversationMaxMinutes(), 5);
  process.env.TEST_CONVERSATION_MAX_MINUTES = "900";
  assert.equal(getTestConversationMaxMinutes(), 5);
  process.env.TEST_CONVERSATION_MAX_MINUTES = "3";
  assert.equal(getTestConversationMaxMinutes(), 3);
});
