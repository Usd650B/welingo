"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  AudioLines,
  Briefcase,
  Building2,
  Check,
  Globe2,
  Headphones,
  MessageSquareOff,
  QrCode,
  ShieldCheck,
  Smartphone,
  Users,
  Volume2,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { BusinessInquiryModal } from "../BusinessInquiryModal";
import { EarlyAccessModal } from "../EarlyAccessModal";
import { ConnectedPhonesDemo } from "./ConnectedPhonesDemo";
import { CountdownBadge } from "./CountdownBadge";
import { FaqSection } from "./FaqSection";
import {
  StepHomeMockup,
  StepQrMockup,
  StepSpeakMockup,
} from "./HowItWorksMockups";
import { LandingFooter } from "./LandingFooter";
import { LandingNavbar, type SignedInNavUser } from "./LandingNavbar";
import { PricingSection } from "./PricingSection";
import { LANGUAGE_LIST, PLANNED_LANGUAGES } from "../../lib/languages";
import type { PublicAppConfig } from "../../lib/config";

const HERO_TRUST_ITEMS = [
  { icon: QrCode, label: "Instant QR join" },
  { icon: Headphones, label: "Ordinary earphones" },
  { icon: ShieldCheck, label: "No phone numbers" },
  { icon: Globe2, label: "5 verified languages" },
] as const;

const PAIN_POINTS = [
  {
    title: "Lost customers",
    caption: "Retail & local trade",
    body: "Don't lose a sale because you don't speak your customer's language.",
    image: "/images/scene-shop.jpg",
    alt: "A local shop owner communicating warmly with an international customer",
  },
  {
    title: "Difficult travel",
    caption: "Transport & exploring",
    body: "Get where you need to go and ask for what you need without friction.",
    image: "/images/scene-travel.jpg",
    alt: "An international traveler speaking easily with a local driver beside a car",
  },
  {
    title: "Missed opportunities",
    caption: "Hospitality & everyday moments",
    body: "Everyone deserves to feel welcomed and understood without passing a phone back and forth.",
    image: "/images/scene-hotel.jpg",
    alt: "A hotel receptionist welcoming an international guest with a QR code",
  },
] as const;

const SOLUTION_HIGHLIGHTS = [
  {
    icon: AudioLines,
    title: "Real-time voice translation",
    text: "Speak naturally without pausing to type or pass a phone back and forth.",
  },
  {
    icon: QrCode,
    title: "Instant QR connection",
    text: "Show a QR code or share a link. One scan joins the same conversation.",
  },
  {
    icon: Volume2,
    title: "Natural translated audio",
    text: "Hear clear, spoken translation directly in your own language.",
  },
  {
    icon: ShieldCheck,
    title: "No phone number exchange",
    text: "Connect privately in seconds without sharing contacts or social profiles.",
  },
  {
    icon: Headphones,
    title: "Ordinary earphones & headphones",
    text: "Works with the AirPods, earbuds, or wired earphones you already carry.",
  },
  {
    icon: Users,
    title: "One-to-one & group conversations",
    text: "Talk one-on-one across a counter or host multilingual group conversations.",
  },
] as const;

const USE_CASES = [
  {
    title: "Businesses",
    badge: "Retail & commerce",
    description: "Sell to anyone. Understand every customer.",
    image: "/images/scene-shop.jpg",
    isVector: false,
    alt: "Shopkeeper speaking with an international customer in a sunlit shop",
  },
  {
    title: "Travelers",
    badge: "Travel & mobility",
    description: "Explore new places without language barriers.",
    image: "/images/scene-travel.jpg",
    isVector: false,
    alt: "Traveler speaking with a local driver on a coastal city street",
  },
  {
    title: "Hotels",
    badge: "Hospitality",
    description: "Make every guest feel understood from check-in to departure.",
    image: "/images/scene-hotel.jpg",
    isVector: false,
    alt: "Hotel receptionist welcoming a guest scanning a tabletop QR stand",
  },
  {
    title: "International events",
    badge: "Global gatherings",
    description:
      "Different countries. Different languages. One conversation. Ready for major gatherings across the world—including visitors traveling to East Africa for AFCON 2027—and everyday life year-round.",
    image: "/images/scene-stadium.svg",
    isVector: true,
    alt: "Multilingual event conversation connecting Kiswahili, French, Arabic, and English speakers",
  },
  {
    title: "International teams",
    badge: "Group talk",
    description:
      "Work together naturally across languages around one table or across borders without slowing the meeting down.",
    image: "/images/scene-team.svg",
    isVector: true,
    alt: "Multilingual team group conversation connecting Dar es Salaam, Paris, Lisbon, and Cairo",
  },
] as const;

const BUSINESS_HIGHLIGHTS = [
  "Better customer communication",
  "Shared company minutes",
  "Easy employee access",
  "Flexible business solutions",
] as const;

export function LandingPage({
  config,
  signedInUser,
}: {
  config: PublicAppConfig;
  signedInUser?: SignedInNavUser | null;
}) {
  const router = useRouter();
  const [salesOpen, setSalesOpen] = useState(false);
  const [earlyAccessOpen, setEarlyAccessOpen] = useState(false);

  const isPrelaunch = config.launchStage === "prelaunch";
  const primaryCtaLabel = signedInUser
    ? "Open WeLingo"
    : isPrelaunch
    ? "Get early access"
    : "Get started";
  const verifiedSet = new Set(config.verifiedLanguages);

  function handlePrelaunchCta() {
    if (config.hasSupabase) {
      router.push("/login?intent=early-access");
      return;
    }
    setEarlyAccessOpen(true);
  }

  return (
    <div className="min-h-svh overflow-x-clip bg-[var(--bg-main)] text-[var(--text-primary)]">
      {/* Navigation */}
      <LandingNavbar
        launchStage={config.launchStage}
        signedInUser={signedInUser}
        onPrimaryAction={isPrelaunch ? handlePrelaunchCta : undefined}
      />

      <main>
        {/* Hero Section */}
        <section className="bg-[var(--bg-main)] pt-12 pb-16 sm:pt-16 sm:pb-24 lg:pt-20 lg:pb-28">
          <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-5 sm:px-6 lg:grid-cols-12 lg:gap-10 lg:px-8">
            <div className="lg:col-span-6">
              {isPrelaunch && config.launchDateIso && (
                <div className="mb-5">
                  <CountdownBadge targetIso={config.launchDateIso} />
                </div>
              )}

              <p className="inline-flex items-center gap-2 text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--brand)]"
                />
                One conversation. Many languages.
              </p>

              <h1 className="mt-4 text-[38px] leading-[1.06] font-semibold tracking-[-0.035em] text-[var(--text-primary)] sm:text-[50px] lg:text-[56px]">
                Different languages. No barriers.
              </h1>

              <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--text-secondary)] sm:text-lg">
                Speak your language. Hear theirs in yours. Connect with anyone
                through a simple QR code.
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                {isPrelaunch && !signedInUser ? (
                  <button
                    type="button"
                    onClick={handlePrelaunchCta}
                    data-testid="hero-primary-cta"
                    className="inline-flex min-h-[50px] items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-7 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:text-base"
                  >
                    {primaryCtaLabel}
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </button>
                ) : (
                  <Link
                    href="/talk"
                    data-testid="hero-primary-cta"
                    className="inline-flex min-h-[50px] items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-7 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:text-base"
                  >
                    {primaryCtaLabel}
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </Link>
                )}

                <a
                  href="#how-it-works"
                  className="inline-flex min-h-[50px] items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-6 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] sm:text-base"
                >
                  See how it works
                </a>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-[var(--border-subtle)] pt-6">
                {HERO_TRUST_ITEMS.map(({ icon: Icon, label }) => (
                  <span
                    key={label}
                    className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]"
                  >
                    <Icon
                      className="h-3.5 w-3.5 text-[var(--brand)]"
                      strokeWidth={1.85}
                    />
                    {label}
                  </span>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6">
              <ConnectedPhonesDemo />
            </div>
          </div>
        </section>

        {/* Pain Point Section */}
        <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-20 sm:py-24">
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
                Why WeLingo
              </p>
              <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[40px] sm:leading-[1.12]">
                Language shouldn&apos;t cost you an opportunity.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-[var(--text-secondary)]">
                Every day, people lose customers, face difficult travel and miss
                opportunities simply because they don&apos;t speak the same
                language.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
              {PAIN_POINTS.map((item) => (
                <article
                  key={item.title}
                  className="group overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)]"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--bg-surface)]">
                    <Image
                      src={item.image}
                      alt={item.alt}
                      fill
                      loading="eager"
                      sizes="(max-width: 768px) 100vw, 33vw"
                      className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                    />
                  </div>
                  <div className="p-6">
                    <p className="text-[11px] font-medium tracking-wider text-[var(--brand-text)] uppercase">
                      {item.caption}
                    </p>
                    <h3 className="mt-1.5 text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                      {item.body}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Solution Section */}
        <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-main)] py-20 sm:py-24">
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <p className="text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
                  The Solution
                </p>
                <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[40px] sm:leading-[1.12]">
                  Your language is enough.
                </h2>
                <p className="mt-4 text-base leading-relaxed text-[var(--text-secondary)]">
                  With WeLingo, two people speak their own languages and hear
                  the conversation naturally in a language they understand.
                </p>

                <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  <div className="flex items-start gap-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                      <MessageSquareOff className="h-4 w-4" strokeWidth={1.8} />
                    </span>
                    <div>
                      <p className="text-xs font-medium tracking-wider text-[var(--text-muted)] uppercase">
                        Before
                      </p>
                      <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
                        Typing into text apps, passing one phone back and forth,
                        and awkward pauses.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5 rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] p-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand)] text-[var(--brand-fg)]">
                      <Smartphone className="h-4 w-4" strokeWidth={1.8} />
                    </span>
                    <div>
                      <p className="text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
                        With WeLingo
                      </p>
                      <p className="mt-0.5 text-sm text-[var(--text-primary)]">
                        One QR scan, your own earphones, and a natural spoken
                        conversation.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
                {SOLUTION_HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
                  <div
                    key={title}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-5 transition hover:border-[var(--brand-border)]"
                  >
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand-text)]">
                      <Icon className="h-[18px] w-[18px]" strokeWidth={1.85} />
                    </span>
                    <h3 className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">
                      {title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                      {text}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* How It Works — Start. Scan. Speak. */}
        <section
          id="how-it-works"
          className="scroll-mt-20 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-20 sm:py-24"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
                How it works
              </p>
              <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[40px] sm:leading-[1.12]">
                Start. Scan. Speak.
              </h2>
              <p className="mt-3 text-base text-[var(--text-secondary)]">
                As effortless as making a phone call—no contact lists, no room
                setup, no typing.
              </p>
            </div>

            <div className="relative mt-14 grid grid-cols-1 gap-8 md:grid-cols-3">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-4 right-[16%] left-[16%] hidden h-px bg-[var(--border-subtle)] md:block"
              />

              {/* Step 1: Start */}
              <div className="relative flex flex-col items-center text-center">
                <span className="relative z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-semibold text-[var(--brand-fg)] ring-4 ring-[var(--bg-sidebar)]">
                  1
                </span>
                <h3 className="mt-3 text-lg font-semibold text-[var(--text-primary)]">
                  Start
                </h3>
                <p className="mt-1 max-w-xs text-sm text-[var(--text-secondary)]">
                  Open WeLingo and tap to start a conversation.
                </p>
                <div className="mt-6 w-full flex-1">
                  <StepHomeMockup />
                </div>
              </div>

              {/* Step 2: Scan */}
              <div className="relative flex flex-col items-center text-center">
                <span className="relative z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-semibold text-[var(--brand-fg)] ring-4 ring-[var(--bg-sidebar)]">
                  2
                </span>
                <h3 className="mt-3 text-lg font-semibold text-[var(--text-primary)]">
                  Scan
                </h3>
                <p className="mt-1 max-w-xs text-sm text-[var(--text-secondary)]">
                  Let the other person scan your QR code or open your link.
                </p>
                <div className="mt-6 w-full flex-1">
                  <StepQrMockup />
                </div>
              </div>

              {/* Step 3: Speak */}
              <div className="relative flex flex-col items-center text-center">
                <span className="relative z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-semibold text-[var(--brand-fg)] ring-4 ring-[var(--bg-sidebar)]">
                  3
                </span>
                <h3 className="mt-3 text-lg font-semibold text-[var(--text-primary)]">
                  Speak
                </h3>
                <p className="mt-1 max-w-xs text-sm text-[var(--text-secondary)]">
                  Speak naturally in your language and hear translated replies.
                </p>
                <div className="mt-6 w-full flex-1">
                  <StepSpeakMockup />
                </div>
              </div>
            </div>

            <div className="mt-12 flex justify-center">
              {isPrelaunch && !signedInUser ? (
                <button
                  type="button"
                  onClick={handlePrelaunchCta}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-7 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
                >
                  {primaryCtaLabel}
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </button>
              ) : (
                <Link
                  href="/talk"
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-7 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
                >
                  {primaryCtaLabel}
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </Link>
              )}
            </div>
          </div>
        </section>

        {/* Use Cases */}
        <section
          id="use-cases"
          className="scroll-mt-20 border-t border-[var(--border-subtle)] bg-[var(--bg-main)] py-20 sm:py-24"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
                Use cases
              </p>
              <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[40px] sm:leading-[1.12]">
                Built for real life.
              </h2>
              <p className="mt-3 text-base leading-relaxed text-[var(--text-secondary)]">
                Designed for everyday conversations across businesses, travel,
                hotels, international events, and global teams.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-6">
              {USE_CASES.map((uc, idx) => (
                <article
                  key={uc.title}
                  className={`group overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] ${
                    idx < 3 ? "lg:col-span-2" : "lg:col-span-3"
                  }`}
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--bg-surface)]">
                    <Image
                      src={uc.image}
                      alt={uc.alt}
                      fill
                      loading="eager"
                      unoptimized={uc.isVector}
                      sizes={
                        idx < 3
                          ? "(max-width: 1024px) 100vw, 33vw"
                          : "(max-width: 1024px) 100vw, 50vw"
                      }
                      className={
                        uc.isVector
                          ? "object-cover"
                          : "object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                      }
                    />
                  </div>
                  <div className="p-6">
                    <p className="text-[11px] font-medium tracking-wider text-[var(--brand-text)] uppercase">
                      {uc.badge}
                    </p>
                    <h3 className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                      {uc.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                      {uc.description}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Languages Section */}
        <section
          id="languages"
          className="scroll-mt-20 border-t border-[var(--border-subtle)] bg-[var(--bg-main)] py-20 sm:py-24"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="inline-flex items-center gap-1.5 text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
                <Globe2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                Global languages
              </p>
              <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[40px] sm:leading-[1.12]">
                Speak naturally. Be understood worldwide.
              </h2>
              <p className="mt-3 text-base text-[var(--text-secondary)]">
                Built for global conversations across Africa, Europe, Asia, the
                Middle East, the Americas, and Oceania. Languages are marked
                supported only once end-to-end voice output is verified.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
              {LANGUAGE_LIST.filter((l) => l.featured || l.verifiedOutputByDefault)
                .slice(0, 15)
                .map((lang) => {
                  const isAvailable = verifiedSet.has(lang.code);
                  return (
                    <div
                      key={lang.code}
                      data-testid={`lang-card-${lang.code}`}
                      className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-5 transition hover:border-[var(--brand-border)]"
                    >
                      <div>
                        <span className="inline-block rounded-md border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2 py-0.5 font-mono text-[10px] font-medium tracking-wider text-[var(--text-secondary)] uppercase">
                          {lang.locale}
                        </span>
                        <div dir={lang.rtl ? "rtl" : "ltr"} className="mt-3">
                          <p className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                            {lang.nativeName}
                          </p>
                          <p
                            dir="ltr"
                            className="mt-1 text-xs text-[var(--text-secondary)]"
                          >
                            {lang.englishName}
                          </p>
                        </div>
                      </div>
                      <div className="mt-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                            isAvailable
                              ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                              : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full ${
                              isAvailable
                                ? "bg-[var(--brand)]"
                                : "bg-[var(--text-muted)]"
                            }`}
                          />
                          {isAvailable ? "Verified output" : "Input ready · Evaluating output"}
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>

            <div className="mt-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
                    Global expansion ({LANGUAGE_LIST.length}+ languages indexed)
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
                    Additional regional languages across Africa, Asia, Europe,
                    the Middle East, the Americas, and Oceania are enabled as
                    voice output passes quality testing.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {PLANNED_LANGUAGES.slice(0, 10).map((lang) => (
                    <span
                      key={lang.code}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-1 text-xs text-[var(--text-secondary)]"
                    >
                      <span className="font-medium text-[var(--text-primary)]">
                        {lang.nativeName}
                      </span>
                      <span>· {lang.englishName}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing Section */}
        <PricingSection
          launchStage={config.launchStage}
          onPrimaryAction={handlePrelaunchCta}
          onTalkToSales={() => setSalesOpen(true)}
        />

        {/* Dedicated Business Section */}
        <section
          id="business"
          className="scroll-mt-20 border-t border-[var(--border-subtle)] bg-[var(--bg-main)] py-20 sm:py-24"
        >
          <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-5 sm:px-6 lg:grid-cols-12 lg:px-8">
            <div className="lg:col-span-6">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3.5 py-1 text-xs font-medium text-[var(--brand-text)]">
                <Briefcase className="h-3.5 w-3.5" strokeWidth={1.85} />
                WeLingo Business · Custom pricing
              </span>
              <h2 className="mt-5 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[40px] sm:leading-[1.1]">
                Don&apos;t lose a customer because of language.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-[var(--text-secondary)]">
                Help your employees communicate with customers from anywhere in
                the world.
              </p>

              <ul className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {BUSINESS_HIGHLIGHTS.map((item) => (
                  <li
                    key={item}
                    className="flex items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-3 text-sm text-[var(--text-primary)]"
                  >
                    <Check
                      className="h-4 w-4 shrink-0 text-[var(--brand)]"
                      strokeWidth={2.1}
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-8">
                <button
                  type="button"
                  onClick={() => setSalesOpen(true)}
                  data-testid="business-section-cta"
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-7 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)]"
                >
                  Talk to sales
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
                <div className="relative aspect-[16/10] w-full bg-[var(--bg-surface)]">
                  <Image
                    src="/images/scene-hotel.jpg"
                    alt="Customer scanning a WeLingo QR code at a business reception desk"
                    fill
                    loading="eager"
                    sizes="(max-width: 1024px) 100vw, 50vw"
                    className="object-cover"
                  />
                </div>
                <div className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
                  <div>
                    <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--brand-text)]">
                      <Building2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                      Branded counter QR code
                    </p>
                    <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                      Customers scan at reception and speak in their language
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Sponsored directly from your shared company wallet.
                    </p>
                  </div>
                  <div className="shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-white p-2.5">
                    <QRCodeSVG
                      value="https://welingo.app/business-preview"
                      size={66}
                      level="M"
                      fgColor="#171717"
                      bgColor="#FFFFFF"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ Section */}
        <FaqSection />

        {/* Final CTA Section */}
        <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-20 sm:py-24">
          <div className="mx-auto max-w-3xl px-5 text-center sm:px-6 lg:px-8">
            <h2 className="text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[42px] sm:leading-[1.1]">
              The world speaks many languages. You only need yours.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-[var(--text-secondary)]">
              Make your next conversation possible with WeLingo.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              {isPrelaunch && !signedInUser ? (
                <button
                  type="button"
                  onClick={handlePrelaunchCta}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-7 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:w-auto sm:text-base"
                >
                  {primaryCtaLabel}
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </button>
              ) : (
                <Link
                  href="/talk"
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] px-7 text-sm font-medium text-[var(--brand-fg)] transition hover:bg-[var(--brand-hover)] sm:w-auto sm:text-base"
                >
                  {primaryCtaLabel}
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </Link>
              )}

              <button
                type="button"
                onClick={() => setSalesOpen(true)}
                className="inline-flex min-h-[50px] w-full items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] px-7 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)] sm:w-auto sm:text-base"
              >
                Talk to sales
              </button>
            </div>
          </div>
        </section>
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
