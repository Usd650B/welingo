import assert from "node:assert/strict";
import test from "node:test";
import {
  createRoom,
  transition,
  maintain,
  completeDrain,
  getRoomPreview,
  resolveTranslationPayer,
} from "../lib/rooms.ts";
import {
  BUSINESS_OFFERING,
  calculateBillableSeconds,
  dollarsToPaygMinutes,
  getPlan,
  INITIAL_WALLET_SECONDS,
  PAYG_PACKAGES,
  PERSONAL_PLANS,
} from "../lib/billing.ts";

const makeDuo = () =>
  createRoom(
    "kelvin",
    { mode: "duo", name: "Kelvin", language: "en", creatorRemainingSeconds: 1200 },
    1000
  );
const makeGroup = (limit = 4) =>
  createRoom(
    "kelvin",
    {
      mode: "group",
      name: "Kelvin",
      language: "en",
      limit,
      creatorRemainingSeconds: 1200,
    },
    1000
  );

test("one-to-one room strictly enforces 2-participant capacity and expiration", () => {
  const r = makeDuo();
  assert.equal(r.limit, 2);
  assert.equal(r.state, "WAITING");

  transition(r, "diof", { action: "join", name: "DIOF", language: "fr" }, 2000);
  assert.equal(r.state, "READY");
  assert.equal(getRoomPreview(r, 2000).isFull, true);

  assert.throws(
    () =>
      transition(
        r,
        "stranger",
        { action: "join", name: "Stranger", language: "sw" },
        2500
      ),
    /two people/i
  );

  maintain(r, r.expires);
  assert.equal(r.state, "ENDED");
  assert.throws(
    () => transition(r, "diof", { action: "join", name: "DIOF" }, r.expires + 1),
    /ended/i
  );
});

test("automatic speaking management handles speech onset, simultaneous speech conflicts gracefully, and turn release", () => {
  const r = makeDuo();
  transition(r, "juma", { action: "join", name: "Juma", language: "sw" }, 2000);

  const res1 = transition(r, "kelvin", { action: "speechStart" }, 3000);
  assert.equal(res1.conflict, undefined);
  assert.equal(r.state, "SPEAKING");
  assert.equal(r.active, "kelvin");

  const res2 = transition(r, "juma", { action: "speechStart" }, 3200);
  assert.equal(res2.conflict, true);
  assert.equal(r.active, "kelvin");

  transition(r, "kelvin", { action: "speechEnd" }, 5000);
  assert.equal(r.state, "DRAINING_TRANSLATION");
  completeDrain(r, r.turnId, 5400);
  assert.equal(r.state, "READY");
  assert.equal(r.active, null);

  const res3 = transition(r, "juma", { action: "speechStart" }, 6000);
  assert.equal(res3.conflict, undefined);
  assert.equal(r.active, "juma");
});

test("intentional muting releases active speaking turn and blocks speech until unmuted", () => {
  const r = makeDuo();
  transition(r, "juma", { action: "join", name: "Juma", language: "sw" }, 2000);
  transition(r, "kelvin", { action: "speechStart" }, 3000);
  assert.equal(r.active, "kelvin");

  transition(r, "kelvin", { action: "selfMute", muted: true }, 3500);
  assert.equal(r.state, "DRAINING_TRANSLATION");
  completeDrain(r, r.turnId, 3800);
  assert.equal(r.active, null);

  transition(r, "kelvin", { action: "speechStart" }, 4000);
  assert.equal(r.active, null);
});

test("connection interruption releases stuck floor and seamlessly restores reconnecting participant", () => {
  const r = makeGroup(10);
  transition(r, "p2", { action: "join", name: "Amina", language: "sw" }, 2000);
  transition(r, "p3", { action: "join", name: "Moussa", language: "fr" }, 2000);
  transition(r, "kelvin", { action: "speechStart" }, 3000);
  assert.equal(r.active, "kelvin");

  r.members[0].seen = 3000;
  r.members[1].seen = 33_000;
  r.members[2].seen = 33_000;
  maintain(r, 33_001);
  assert.equal(r.members[0].connected, false);
  assert.equal(r.active, null);

  transition(r, "kelvin", { action: "state" }, 36_000);
  assert.equal(r.members[0].connected, true);
  assert.equal(r.members[0].status, "joined");

  r.members[0].seen = 36_000;
  r.members[1].seen = 130_000;
  r.members[2].seen = 130_000;
  maintain(r, 130_001);
  assert.equal(r.host, "p2");
});

test("group host safety removal works and non-hosts cannot remove others", () => {
  const r = makeGroup(4);
  transition(r, "p2", { action: "join", name: "Guest 1", language: "fr" }, 2000);
  transition(r, "p3", { action: "join", name: "Guest 2", language: "ar" }, 2000);

  assert.throws(
    () => transition(r, "p2", { action: "remove", target: "p3" }, 3000),
    /host/i
  );
  transition(r, "kelvin", { action: "remove", target: "p3" }, 3500);
  assert.throws(
    () => transition(r, "p3", { action: "join", name: "Guest 2" }, 4000),
    /removed/i
  );
});

test("QR creator is never auto-charged for guests unless sponsorship is explicitly enabled", () => {
  const r = makeDuo(); // Kelvin has 1200s, sponsorGuests defaults to false
  assert.equal(r.sponsorshipEnabled, false);
  transition(
    r,
    "juma",
    { action: "join", name: "Juma", language: "sw", walletSeconds: 0 },
    2000
  );

  // Unfunded guest is NOT auto-funded by QR creator
  const before = resolveTranslationPayer(r, "juma");
  assert.equal(before.funded, false);
  assert.equal(before.payerId, null);

  // Kelvin explicitly opts to sponsor the conversation
  transition(r, "kelvin", { action: "sponsor", enabled: true }, 2500);
  assert.equal(r.sponsorshipEnabled, true);
  const after = resolveTranslationPayer(r, "juma");
  assert.equal(after.funded, true);
  assert.equal(after.payerId, "kelvin");
});

test("authoritative pricing model has zero free minutes, updated Personal/PAYG tiers, and Custom Business pricing", () => {
  assert.equal(INITIAL_WALLET_SECONDS, 0);

  assert.deepEqual(
    PERSONAL_PLANS.map((p) => [
      p.id,
      p.priceUsd,
      p.includedMinutes,
      p.maxGroupParticipants,
      Boolean(p.recommended),
    ]),
    [
      ["starter", 10, 80, 4, false],
      ["plus", 25, 220, 10, true],
      ["pro", 50, 500, 10, false],
    ]
  );

  // Business uses Custom pricing only (zero numerical price)
  assert.equal(BUSINESS_OFFERING.priceLabel, "Custom pricing");
  assert.equal(BUSINESS_OFFERING.ctaLabel, "Talk to sales");
  assert.equal(getPlan("business").priceUsd, null);

  // Exact 6 Pay As You Go packages
  assert.deepEqual(
    PAYG_PACKAGES.map((p) => [p.minutes, p.priceUsd]),
    [
      [20, 3],
      [50, 7.5],
      [100, 15],
      [200, 30],
      [500, 75],
      [1000, 150],
    ]
  );

  assert.equal(getPlan("payg").priceUsd, 0.15);
  assert.equal(dollarsToPaygMinutes(3), 20);
  assert.equal(dollarsToPaygMinutes(7.5), 50);
  assert.equal(dollarsToPaygMinutes(150), 1000);

  // Untranslated silence or same-language audio (0 streams) is NEVER charged
  assert.equal(calculateBillableSeconds(0, 2), 0);
  assert.equal(calculateBillableSeconds(30, 0), 0);
  assert.equal(calculateBillableSeconds(15, 2), 30);
});
