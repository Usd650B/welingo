"use client";

import { useState } from "react";
import { BusinessInquiryModal } from "./BusinessInquiryModal";
import { EarlyAccessModal } from "./EarlyAccessModal";
import { FaqSection } from "./landing/FaqSection";
import { LandingFooter } from "./landing/LandingFooter";
import { LandingNavbar } from "./landing/LandingNavbar";
import { PricingSection } from "./landing/PricingSection";
import type { PublicAppConfig } from "../lib/config";

export function PricingPageView({ config }: { config: PublicAppConfig }) {
  const [salesOpen, setSalesOpen] = useState(false);
  const [earlyAccessOpen, setEarlyAccessOpen] = useState(false);
  const isPrelaunch = config.launchStage === "prelaunch";

  return (
    <div className="min-h-svh overflow-x-clip bg-[var(--bg-main)] text-[var(--text-primary)]">
      <LandingNavbar
        launchStage={config.launchStage}
        onPrimaryAction={
          isPrelaunch ? () => setEarlyAccessOpen(true) : undefined
        }
      />
      <main>
        <PricingSection
          launchStage={config.launchStage}
          onPrimaryAction={() => setEarlyAccessOpen(true)}
          onTalkToSales={() => setSalesOpen(true)}
        />
        <FaqSection />
      </main>
      <LandingFooter onTalkToSales={() => setSalesOpen(true)} />

      <BusinessInquiryModal
        open={salesOpen}
        onClose={() => setSalesOpen(false)}
      />
      <EarlyAccessModal
        open={earlyAccessOpen}
        onClose={() => setEarlyAccessOpen(false)}
      />
    </div>
  );
}
