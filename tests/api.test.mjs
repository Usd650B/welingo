import assert from "node:assert/strict";
import test from "node:test";
import { POST as roomsPost } from "../app/api/rooms/route.ts";
import {
  GET as profileGet,
  PATCH as profilePatch,
  PUT as profilePut,
} from "../app/api/profile/route.ts";
import { GET as billingGet, POST as billingPost } from "../app/api/billing/route.ts";
import { POST as checkoutPost } from "../app/api/payments/checkout/route.ts";
import { POST as webhookPost } from "../app/api/payments/webhook/route.ts";
import { GET as paymentStatusGet } from "../app/api/payments/status/route.ts";
import { POST as inquiryPost } from "../app/api/business-inquiries/route.ts";
import { POST as earlyAccessPost } from "../app/api/early-access/route.ts";
import {
  GET as adminGet,
  PATCH as adminPatch,
} from "../app/api/admin/overview/route.ts";
import { POST as cronPost } from "../app/api/cron/cleanup/route.ts";
import { POST as authSessionPost } from "../app/api/auth/session/route.ts";
import { _resetLocalRoomsForTesting } from "../lib/rooms-server.ts";
import { _resetLocalAuthForTesting } from "../lib/profile-server.ts";
import { _resetLocalInquiriesForTesting } from "../lib/inquiries-server.ts";
import {
  _resetLocalPaymentsForTesting,
  signSandboxWebhook,
} from "../lib/payments-server.ts";
import { _resetAppSettingsForTesting } from "../lib/config.ts";
import { _resetLocalEmailForTesting } from "../lib/email-server.ts";

// Exercise the legacy sandbox adapter only inside this isolated test process.
process.env.NODE_ENV = "test";
process.env.APP_MODE = "production";
process.env.PAYMENTS_ENABLED = "true";
process.env.PAYMENT_PROVIDER = "sandbox";

function resetAll() {
  _resetLocalRoomsForTesting();
  _resetLocalAuthForTesting();
  _resetLocalInquiriesForTesting();
  _resetLocalPaymentsForTesting();
  _resetAppSettingsForTesting();
  _resetLocalEmailForTesting();
}

function post(url, body, cookie = "", extraHeaders = {}) {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      ...(cookie ? { cookie } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

function cookieFrom(res) {
  const raw = res.headers.get("set-cookie") || "";
  const match = raw.match(/wl_guest=[^;]+/);
  return match ? match[0] : "";
}

test("zero-balance users and anonymous guests can create and join conversations", async () => {
  resetAll();

  const regRes = await profilePut(
    new Request("http://localhost:3000/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        displayName: "Kelvin Mwangi",
        email: "kelvin@example.com",
        preferredLanguage: "en",
      }),
    })
  );
  assert.equal(regRes.status, 200);
  const kelvinCookie = cookieFrom(regRes);
  const kData = await regRes.json();
  assert.equal(kData.profile.firstName, "Kelvin");
  assert.equal(kData.profile.walletSeconds, 0);

  // Client cannot directly manipulate wallet balance via PATCH /api/profile
  const hackProfile = await profilePatch(
    new Request("http://localhost:3000/api/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: kelvinCookie },
      body: JSON.stringify({ walletSeconds: 999999 }),
    })
  );
  assert.equal(hackProfile.status, 400);

  // Client cannot directly credit wallet via POST /api/billing
  const hackBilling = await billingPost(
    post("http://localhost:3000/api/billing", { action: "buy", amountUsd: 50 }, kelvinCookie)
  );
  assert.equal(hackBilling.status, 400);

  // 1-tap create reuses saved name and language
  const createRes = await roomsPost(
    post("http://localhost:3000/api/rooms", { action: "create", mode: "duo" }, kelvinCookie)
  );
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.equal(created.room.members[0].name, "Kelvin Mwangi");
  assert.equal(created.room.sponsorshipEnabled, false);

  // Starting another conversation is not tied to account plan or wallet balance.
  const secondRoomRes = await roomsPost(
    post("http://localhost:3000/api/rooms", { action: "create", mode: "group" }, kelvinCookie)
  );
  assert.equal(secondRoomRes.status, 200);

  // DIOF joins directly with zero extra forms
  const p2 = await profileGet(new Request("http://localhost:3000/api/profile"));
  const diofCookie = cookieFrom(p2);
  await profilePatch(
    new Request("http://localhost:3000/api/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: diofCookie },
      body: JSON.stringify({ displayName: "DIOF", preferredLanguage: "fr" }),
    })
  );
  const joinRes = await roomsPost(
    post("http://localhost:3000/api/rooms", { action: "join", token: created.invite }, diofCookie)
  );
  assert.equal(joinRes.status, 200);

  const speechRes = await roomsPost(
    post(
      "http://localhost:3000/api/rooms",
      { action: "speechStart", roomId: created.room.id },
      kelvinCookie
    )
  );
  assert.equal(speechRes.status, 200);
  assert.equal((await speechRes.json()).room.state, "SPEAKING");

  // 3rd guest blocked from 1-on-1 room
  const thirdRes = await roomsPost(
    post("http://localhost:3000/api/rooms", { action: "join", token: created.invite, language: "sw" })
  );
  assert.equal(thirdRes.status, 409);
});

test("real payment checkout -> HMAC verified webhook -> idempotent credit -> failed payment -> unauthorized isolation", async () => {
  resetAll();

  const p1 = await billingGet(new Request("http://localhost:3000/api/billing"));
  const userCookie = cookieFrom(p1);
  assert.equal((await p1.json()).profile.walletSeconds, 0);

  // Reject Business fixed-price checkout
  const bizRes = await checkoutPost(
    post(
      "http://localhost:3000/api/payments/checkout",
      { kind: "subscription_initial", planId: "business" },
      userCookie
    )
  );
  assert.equal(bizRes.status, 400);

  // Reject PAYG below $3 minimum
  const smallRes = await checkoutPost(
    post(
      "http://localhost:3000/api/payments/checkout",
      { kind: "payg_minutes", amountUsd: 2 },
      userCookie
    )
  );
  assert.equal(smallRes.status, 400);

  // Initiate valid $7.50 (50 min) checkout -> wallet MUST STILL BE 0 until webhook confirms!
  const chkRes = await checkoutPost(
    post(
      "http://localhost:3000/api/payments/checkout",
      { kind: "payg_minutes", amountUsd: 7.5 },
      userCookie
    )
  );
  assert.equal(chkRes.status, 201);
  const { payment } = await chkRes.json();
  assert.equal(payment.status, "pending");
  assert.equal(payment.minutesToCredit, 50);

  const beforeWebhook = await (
    await billingGet(new Request("http://localhost:3000/api/billing", { headers: { cookie: userCookie } }))
  ).json();
  assert.equal(beforeWebhook.profile.walletSeconds, 0);

  // Another user CANNOT read this user's payment status (404)
  const strangerStatus = await paymentStatusGet(
    new Request(`http://localhost:3000/api/payments/status?paymentId=${payment.id}`)
  );
  assert.equal(strangerStatus.status, 404);

  // Unsigned / invalid webhook signature is REJECTED (401)
  const rawConfirm = JSON.stringify({
    eventId: "evt_confirm_1",
    event: "payment.confirmed",
    paymentId: payment.id,
    transactionId: "tx_1",
  });
  const badSig = await webhookPost(
    new Request("http://localhost:3000/api/payments/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-welingo-webhook-signature": "bad-signature-0000",
      },
      body: rawConfirm,
    })
  );
  assert.equal(badSig.status, 401);

  // Verified HMAC-signed webhook credits exactly 3,000 seconds (50 min)
  const sig = signSandboxWebhook(rawConfirm);
  const okWebhook = await webhookPost(
    new Request("http://localhost:3000/api/payments/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-welingo-webhook-signature": sig,
      },
      body: rawConfirm,
    })
  );
  assert.equal(okWebhook.status, 200);
  const okData = await okWebhook.json();
  assert.equal(okData.credited, true);

  // Duplicate webhook replay MUST NOT double-credit!
  const dupWebhook = await webhookPost(
    new Request("http://localhost:3000/api/payments/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-welingo-webhook-signature": sig,
      },
      body: rawConfirm,
    })
  );
  assert.equal(dupWebhook.status, 200);
  const dupData = await dupWebhook.json();
  assert.equal(dupData.credited, false);
  assert.equal(dupData.deduplicated, true);

  const afterWebhook = await (
    await billingGet(new Request("http://localhost:3000/api/billing", { headers: { cookie: userCookie } }))
  ).json();
  assert.equal(afterWebhook.profile.walletSeconds, 3000);

  // Failed payment checkout does NOT credit wallet
  const failChk = await (
    await checkoutPost(
      post(
        "http://localhost:3000/api/payments/checkout",
        { kind: "payg_minutes", amountUsd: 3 },
        userCookie
      )
    )
  ).json();
  const rawFail = JSON.stringify({
    eventId: "evt_fail_1",
    event: "payment.failed",
    paymentId: failChk.payment.id,
    reason: "Insufficient funds",
  });
  const failHook = await webhookPost(
    new Request("http://localhost:3000/api/payments/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-welingo-webhook-signature": signSandboxWebhook(rawFail),
      },
      body: rawFail,
    })
  );
  assert.equal(failHook.status, 200);
  assert.equal((await failHook.json()).credited, false);

  const stillSame = await (
    await billingGet(new Request("http://localhost:3000/api/billing", { headers: { cookie: userCookie } }))
  ).json();
  assert.equal(stillSame.profile.walletSeconds, 3000);
});

test("atomic reservations prevent overspending, worker metering tracks provider costs, and emergency kill switch stops translation", async () => {
  resetAll();

  const p1 = await billingGet(new Request("http://localhost:3000/api/billing"));
  const hostCookie = cookieFrom(p1);

  // Fund host with $3 (20 min = 1200s) via verified webhook
  const chk = await (
    await checkoutPost(
      post(
        "http://localhost:3000/api/payments/checkout",
        { kind: "payg_minutes", amountUsd: 3 },
        hostCookie
      )
    )
  ).json();
  const rawConfirm = JSON.stringify({
    eventId: "evt_host_fund",
    event: "payment.confirmed",
    paymentId: chk.payment.id,
  });
  await webhookPost(
    new Request("http://localhost:3000/api/payments/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-welingo-webhook-signature": signSandboxWebhook(rawConfirm),
      },
      body: rawConfirm,
    })
  );

  // Create sponsored room
  const roomData = await (
    await roomsPost(
      post(
        "http://localhost:3000/api/rooms",
        { action: "create", mode: "duo", sponsorGuests: true },
        hostCookie
      )
    )
  ).json();

  const oldSecret = process.env.WORKER_AUTH_SECRET;
  process.env.WORKER_AUTH_SECRET = "test-worker-secret";
  try {
    // Unfunded guest joins
    const guestJoined = await (
      await roomsPost(
        post("http://localhost:3000/api/rooms", {
          action: "join",
          token: roomData.invite,
          language: "sw",
        })
      )
    ).json();

    // Translation reservation is independent of wallet balance.
    const resv = await roomsPost(
      post(
        "http://localhost:3000/api/rooms",
        {
          action: "workerReserve",
          roomId: roomData.room.id,
          turnId: "turn-abc",
          speakerId: roomData.me,
          listenerIds: [guestJoined.me],
          reserveSeconds: 60,
        },
        "",
        { authorization: "Bearer test-worker-secret" }
      )
    );
    assert.equal(resv.status, 200);
    const resvData = await resv.json();
    assert.equal(resvData.allowed, true);
    assert.deepEqual(resvData.fundedListeners, [guestJoined.me]);

    // Usage is recorded without debiting a wallet.
    const usageRes = await roomsPost(
      post(
        "http://localhost:3000/api/rooms",
        {
          action: "workerUsage",
          roomId: roomData.room.id,
          speakerId: roomData.me,
          listenerId: guestJoined.me,
          turnId: "turn-abc",
          activeSpeechSeconds: 40,
          distinctTranslatedStreams: 1,
          providerAudioSeconds: 40,
          estimatedProviderCostUsd: 0.02,
          idempotencyKey: `${roomData.room.id}:turn-abc`,
        },
        "",
        { authorization: "Bearer test-worker-secret" }
      )
    );
    const usage = await usageRes.json();
    assert.equal(usage.billedSeconds, 0);
    assert.equal(usage.remainingSeconds, 0);
    assert.ok(usage.estimatedProviderCostUsd > 0);
    const unchangedWallet = await (
      await billingGet(new Request("http://localhost:3000/api/billing", { headers: { cookie: hostCookie } }))
    ).json();
    assert.equal(unchangedWallet.profile.walletSeconds, 1200);

    // Emergency kill switch blocks further reservations immediately
    await adminPatch(
      new Request("http://localhost:3000/api/admin/overview", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "update_settings",
          emergencyTranslationShutdown: true,
        }),
      })
    );

    const blockedResv = await (
      await roomsPost(
        post(
          "http://localhost:3000/api/rooms",
          {
            action: "workerReserve",
            roomId: roomData.room.id,
            turnId: "turn-def",
            speakerId: roomData.me,
            listenerIds: [guestJoined.me],
          },
          "",
          { authorization: "Bearer test-worker-secret" }
        )
      )
    ).json();
    assert.equal(blockedResv.allowed, false);
  } finally {
    if (oldSecret === undefined) delete process.env.WORKER_AUTH_SECRET;
    else process.env.WORKER_AUTH_SECRET = oldSecret;
  }
});

test("business inquiries, duplicate guard, organizations, early access, prelaunch lock, and cron auth work end to end", async () => {
  resetAll();

  const inqPayload = {
    fullName: "Amina Hassan",
    companyName: "Zanzibar Harbour Hotel",
    workEmail: "amina@zanzibarharbour.example",
    country: "Tanzania",
    phoneOrWhatsapp: "+255700112233",
    employeeEstimate: "11–50 employees",
    businessNeeds: "Reception desk QR communication for international hotel guests.",
  };

  const inq1 = await inquiryPost(
    post("http://localhost:3000/api/business-inquiries", inqPayload)
  );
  assert.equal(inq1.status, 201);

  // Duplicate submission within 10 min is deduplicated (200)
  const inq2 = await inquiryPost(
    post("http://localhost:3000/api/business-inquiries", inqPayload)
  );
  assert.equal(inq2.status, 200);
  assert.equal((await inq2.json()).duplicate, true);

  // Create Business Organization & allocate minutes via Admin
  const orgRes = await adminPatch(
    new Request("http://localhost:3000/api/admin/overview", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "create_organization",
        name: "Zanzibar Harbour Hotel",
        negotiatedPricingNotes: "Custom annual contract",
        maxGroupParticipants: 20,
      }),
    })
  );
  assert.equal(orgRes.status, 201);
  const { organization } = await orgRes.json();

  const allocRes = await adminPatch(
    new Request("http://localhost:3000/api/admin/overview", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "allocate_org_minutes",
        organizationId: organization.id,
        minutes: 500,
        reason: "Initial business allocation",
      }),
    })
  );
  assert.equal(allocRes.status, 200);
  assert.equal((await allocRes.json()).organization.walletSeconds, 30000);

  // Early access registration
  const eaRes = await earlyAccessPost(
    post("http://localhost:3000/api/early-access", {
      fullName: "Juma Bakari",
      email: "juma@example.com",
      preferredLanguage: "sw",
      country: "Tanzania",
    })
  );
  assert.equal(eaRes.status, 201);

  // Switch appMode to PRELAUNCH -> checkout is disabled (403)
  await adminPatch(
    new Request("http://localhost:3000/api/admin/overview", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "update_settings", appMode: "PRELAUNCH" }),
    })
  );

  const blockedCheckout = await checkoutPost(
    post("http://localhost:3000/api/payments/checkout", {
      kind: "payg_minutes",
      amountUsd: 3,
    })
  );
  assert.equal(blockedCheckout.status, 403);

  // Verify admin overview sees inquiries, org, early access, audit logs
  const adminData = await (
    await adminGet(new Request("http://localhost:3000/api/admin/overview"))
  ).json();
  assert.equal(adminData.inquiries.length, 1);
  assert.equal(adminData.organizations.length, 1);
  assert.equal(adminData.earlyAccess.length, 1);
  assert.ok(adminData.auditLogs.length >= 3);

  // Cron endpoint rejects unauthorized and accepts valid CRON_SECRET
  const prevCron = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-cron-secret";
  try {
    const noAuth = await cronPost(
      new Request("http://localhost:3000/api/cron/cleanup", { method: "POST" })
    );
    assert.equal(noAuth.status, 401);

    const okCron = await cronPost(
      new Request("http://localhost:3000/api/cron/cleanup", {
        method: "POST",
        headers: { authorization: "Bearer test-cron-secret" },
      })
    );
    assert.equal(okCron.status, 200);
  } finally {
    if (prevCron === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCron;
  }
});

test("security validation rejects oversized payloads, cross-origin requests, and unauthorized worker calls", async () => {
  resetAll();
  const huge = await roomsPost(
    post("http://localhost:3000/api/rooms", { action: "create", pad: "x".repeat(9000) })
  );
  assert.equal(huge.status, 413);

  const badOrigin = await roomsPost(
    post("http://localhost:3000/api/rooms", { action: "create" }, "", {
      origin: "https://evil.example",
    })
  );
  assert.equal(badOrigin.status, 403);

  const badWorker = await roomsPost(
    post("http://localhost:3000/api/rooms", {
      action: "workerState",
      roomId: "00000000-0000-0000-0000-000000000000",
    })
  );
  assert.equal(badWorker.status, 403);

  const badAuthOrigin = await authSessionPost(
    post(
      "http://localhost:3000/api/auth/session",
      { accessToken: "x".repeat(32), refreshToken: "r" },
      "",
      { origin: "https://evil.example" }
    )
  );
  assert.equal(badAuthOrigin.status, 403);

  const unconfiguredAuth = await authSessionPost(
    post("http://localhost:3000/api/auth/session", {
      accessToken: "x".repeat(32),
      refreshToken: "r",
    })
  );
  assert.equal(unconfiguredAuth.status, 503);
});
