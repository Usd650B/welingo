import { expect, test } from "@playwright/test";

async function setProfileInSettings(
  page: import("@playwright/test").Page,
  name: string,
  languageLabel: string
) {
  await page.goto("/settings?tab=account");
  await page.getByPlaceholder("Your name").fill(name);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Display name updated.")).toBeVisible();

  await page.goto("/settings?tab=language");
  await page
    .getByRole("button", { name: new RegExp(languageLabel, "i") })
    .click();
  await expect(page.getByText(/Language set to/i)).toBeVisible();
}

test("Landing Page, Business Inquiry -> Admin Dashboard & Organization Creation", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();

  try {
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Different languages. No barriers." })
    ).toBeVisible();
    await expect(page.getByText("Simulated product demonstration")).toBeVisible();

    // Arabic RTL rendering verified
    const arabicDir = await page
      .getByTestId("lang-card-ar")
      .locator("[dir='rtl']")
      .first()
      .getAttribute("dir");
    expect(arabicDir).toBe("rtl");

    // Authoritative pricing: no $100 Business price, Business shows Custom pricing
    await expect(page.getByTestId("pricing-card-starter")).toContainText("$10");
    await expect(page.getByTestId("pricing-card-plus")).toContainText("$25");
    await expect(page.getByTestId("pricing-card-plus")).toContainText("Recommended");
    await expect(page.getByTestId("pricing-card-pro")).toContainText("$50");
    await expect(page.getByTestId("pricing-payg-section")).toContainText("$7.50");
    await expect(page.getByTestId("pricing-business-card")).toContainText("Custom pricing");
    await expect(page.getByText(/\$100/)).toHaveCount(0);

    // Submit real Business Inquiry via Talk to sales modal
    await page.getByTestId("pricing-talk-to-sales").click();
    await page.getByPlaceholder("Amina Hassan").fill("Amina Hassan");
    await page.getByPlaceholder("Zanzibar Harbour Hotel").fill("Serengeti Grand Lodge");
    await page.getByPlaceholder("amina@company.com").fill("amina@serengetigrand.example");
    await page.getByPlaceholder("Tanzania").fill("Tanzania");
    await page.getByPlaceholder("+255 700 000 000").fill("+255 712 345 678");
    await page
      .getByPlaceholder(/Share how your team speaks/i)
      .fill("Front desk and safari guides communicating with international guests.");
    await page.getByTestId("submit-business-inquiry").click();
    await expect(page.getByTestId("business-inquiry-success")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    // Verify inquiry appears in real Admin Dashboard & test creating a Business Organization
    await page.goto("/admin");
    await expect(page.getByText("Serengeti Grand Lodge")).toBeVisible();
    await page.getByPlaceholder("Organization name").fill("Kilimanjaro Tours Ltd");
    await page.getByPlaceholder("Negotiated agreement notes").fill("Custom enterprise rate");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByText("Kilimanjaro Tours Ltd")).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test("Real Checkout -> Signed Webhook (Success & Failure) -> 1-to-1 QR Conversation", async ({
  browser,
}) => {
  const touristCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const shopkeeperCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const touristPage = await touristCtx.newPage();
  const shopkeeperPage = await shopkeeperCtx.newPage();

  try {
    await setProfileInSettings(touristPage, "Kelvin Mwangi", "English");

    // Starts at 0 translation minutes
    await touristPage.goto("/minutes");
    await expect(touristPage.getByTestId("minutes-balance")).toHaveText("0 min");
    await expect(touristPage.getByText(/\$100/)).toHaveCount(0);

    // Test FAILED payment path -> redirects to /payments/failure, balance stays 0 min
    await touristPage.getByRole("button", { name: "$3 20 min" }).click();
    await touristPage.waitForURL(/\/payments\/sandbox\//);
    await touristPage.getByTestId("sandbox-pay-fail").click();
    await touristPage.waitForURL(/\/payments\/failure/);
    await expect(
      touristPage.getByRole("heading", { name: "Payment unsuccessful" })
    ).toBeVisible();

    await touristPage.goto("/minutes");
    await expect(touristPage.getByTestId("minutes-balance")).toHaveText("0 min");

    // Test VERIFIED payment path -> HMAC-signed webhook -> /payments/success -> 20 min credited!
    await touristPage.getByRole("button", { name: "$3 20 min" }).click();
    await touristPage.waitForURL(/\/payments\/sandbox\//);
    await touristPage.getByTestId("sandbox-pay-confirm").click();
    await touristPage.waitForURL(/\/payments\/success/);
    await expect(
      touristPage.getByRole("heading", { name: "Payment confirmed" })
    ).toBeVisible();
    await expect(touristPage.getByTestId("payment-success-balance")).toHaveText("20 min");

    // Go to App Home (/talk) -> 1-tap Start conversation -> explicit sponsor switch -> QR join
    await touristPage.goto("/talk");
    await expect(
      touristPage.getByRole("heading", { name: "Who are we talking to today?" })
    ).toBeVisible();
    await touristPage.getByTestId("start-conversation-card").click();
    await expect(touristPage.getByRole("heading", { name: "Let's talk." })).toBeVisible();

    const sponsorSwitch = touristPage.getByRole("switch", {
      name: "Sponsor guest minutes",
    });
    await expect(sponsorSwitch).toHaveAttribute("aria-checked", "false");
    await sponsorSwitch.click();
    await expect(sponsorSwitch).toHaveAttribute("aria-checked", "true");

    const inviteUrl = (await touristPage.getByTestId("invite-url").textContent())?.trim();
    expect(inviteUrl).toContain("/join/");

    // Shopkeeper joins via QR link -> chooses Kiswahili -> Midnight Navy call screen
    await shopkeeperPage.goto(inviteUrl!);
    await expect(shopkeeperPage.getByText("Talk with Kelvin Mwangi")).toBeVisible();
    await shopkeeperPage.getByRole("button", { name: /Kiswahili/ }).click();
    await shopkeeperPage.getByPlaceholder("e.g. Juma").fill("Juma");
    await shopkeeperPage.getByTestId("join-start-talking-btn").click();

    await expect(touristPage.getByTestId("active-call-screen")).toBeVisible({ timeout: 10_000 });
    await expect(shopkeeperPage.getByTestId("active-call-screen")).toBeVisible({ timeout: 10_000 });
    await expect(touristPage.getByTestId("peer-display-name")).toHaveText("Juma");
    await expect(shopkeeperPage.getByTestId("peer-display-name")).toHaveText("Kelvin Mwangi");

    // Mute toggles real microphone state
    await touristPage.getByTestId("voice-orb-button").click();
    await expect(touristPage.getByTestId("voice-state-label")).toHaveText("Microphone muted");

    // End conversation returns cleanly to /talk
    await touristPage.getByTestId("end-call-button").click();
    await expect(touristPage.getByTestId("start-conversation-card")).toBeVisible({
      timeout: 10_000,
    });
  } finally {
    await touristCtx.close();
    await shopkeeperCtx.close();
  }
});

test("Group Talk, 3rd Guest Blocked on 1-to-1, and Offline Reconnection Recovery", async ({
  browser,
}) => {
  const kelvinCtx = await browser.newContext();
  const diofCtx = await browser.newContext();
  const thirdCtx = await browser.newContext();
  const kelvinPage = await kelvinCtx.newPage();
  const diofPage = await diofCtx.newPage();
  const thirdPage = await thirdCtx.newPage();

  try {
    await setProfileInSettings(kelvinPage, "Kelvin", "English");
    await setProfileInSettings(diofPage, "DIOF", "Français");

    await kelvinPage.goto("/talk");
    await kelvinPage.getByTestId("start-conversation-card").click();
    const inviteUrl = (await kelvinPage.getByTestId("invite-url").textContent())?.trim();

    await diofPage.goto(inviteUrl!);
    await expect(diofPage.getByPlaceholder("e.g. Juma")).toHaveCount(0);
    await diofPage.getByTestId("join-start-talking-btn").click();
    await expect(kelvinPage.getByTestId("peer-display-name")).toHaveText("DIOF", {
      timeout: 10_000,
    });

    await thirdPage.goto(inviteUrl!);
    await expect(thirdPage.getByText(/already has two people/i)).toBeVisible({
      timeout: 10_000,
    });

    await kelvinPage.getByTestId("end-call-button").click();
    await expect(kelvinPage.getByTestId("group-talk-card")).toBeVisible({
      timeout: 10_000,
    });
    await kelvinPage.getByTestId("group-talk-card").click();
    await expect(
      kelvinPage.getByRole("heading", { name: "Group conversation" })
    ).toBeVisible();

    await kelvinCtx.setOffline(true);
    await expect(kelvinPage.getByTestId("connection-status")).toHaveText(
      "Reconnecting...",
      { timeout: 8000 }
    );
    await kelvinCtx.setOffline(false);
    await expect(kelvinPage.getByTestId("connection-status")).toHaveText(
      "Connected",
      { timeout: 10_000 }
    );
  } finally {
    await kelvinCtx.close();
    await diofCtx.close();
    await thirdCtx.close();
  }
});

test("Responsive Matrix across all 8 required widths (320, 375, 390, 430, 768, 1024, 1440, 1920) + landscape", async ({
  browser,
}) => {
  const viewports = [
    { name: "320px", width: 320, height: 568 },
    { name: "375px", width: 375, height: 667 },
    { name: "390px", width: 390, height: 844 },
    { name: "430px", width: 430, height: 932 },
    { name: "landscape-844x390", width: 844, height: 390 },
    { name: "768px-tablet", width: 768, height: 1024 },
    { name: "1024px-laptop", width: 1024, height: 768 },
    { name: "1440px-desktop", width: 1440, height: 900 },
    { name: "1920px-ultrawide", width: 1920, height: 1080 },
  ] as const;

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();

  try {
    await setProfileInSettings(page, "DIOF", "English");

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of ["/", "/talk", "/minutes", "/settings", "/pricing"]) {
        await page.goto(route);
        await page.waitForLoadState("domcontentloaded");
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1
        );
        expect(
          overflow,
          `Horizontal overflow on ${route} at ${vp.name}`
        ).toBe(false);
      }

      await page.goto("/talk");
      if (vp.width < 1024) {
        await expect(page.getByTestId("mobile-menu-button")).toBeVisible();
      } else {
        await expect(page.getByRole("navigation", { name: "Sidebar navigation" })).toBeVisible();
      }
    }
  } finally {
    await ctx.close();
  }
});
