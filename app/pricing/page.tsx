import type { Metadata } from "next";
import { PricingPageView } from "../../components/PricingPageView";
import { getPublicConfig } from "../../lib/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Simple personal subscriptions, Pay As You Go translation minutes ($0.15/min, $3 minimum), and Custom pricing for WeLingo Business.",
};

export default function PricingPage() {
  return <PricingPageView config={getPublicConfig()} />;
}
