"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";

const FAQ_ITEMS = [
  {
    q: "What is WeLingo?",
    a: "WeLingo is a real-time multilingual voice communication platform. People who speak different languages join the same conversation using a QR code or link, speak naturally in their own language, and hear translated audio through ordinary earphones or headphones.",
  },
  {
    q: "How does voice translation work?",
    a: "When you speak, WeLingo detects your voice automatically, translates your speech into each listener's selected language, and plays natural translated audio to them in near real time—without typing or reading captions.",
  },
  {
    q: "Do I need to install an application?",
    a: "No installation is required. WeLingo runs directly in modern mobile and desktop web browsers, and can optionally be added to your phone's home screen for quick access.",
  },
  {
    q: "Is registration free?",
    a: "Yes. Creating a WeLingo account is completely free. You can set your name and preferred language once so you never have to re-enter them.",
  },
  {
    q: "Are translation minutes free?",
    a: "No. Registration is free, and translation requires purchased minutes or an active Personal or Business plan. New accounts start with zero translation minutes. A participant or business with purchased minutes can also explicitly choose to sponsor another participant.",
  },
  {
    q: "Can I use WeLingo without a subscription?",
    a: "Yes. With WeLingo Pay As You Go, you can buy translation minutes whenever you need them at $0.15 per minute with a $3 minimum purchase (20 minutes) and no monthly commitment.",
  },
  {
    q: "Can businesses pay for their customers?",
    a: "Yes. WeLingo Business includes shared company translation minutes, employee access, centralized billing, and branded business QR codes so your business can sponsor customer conversations effortlessly.",
  },
  {
    q: "How do group conversations work?",
    a: "Start a Group talk and share your QR code or invitation link via WhatsApp, SMS, or Copy link. Everyone chooses their language and speaks naturally. Starter supports up to 4 participants, Plus and Pro support up to 10, and Business offers flexible capacity.",
  },
  {
    q: "Which languages are supported?",
    a: "WeLingo's initial language set covers Kiswahili, English, French, Arabic (with full right-to-left display support), and Portuguese. Additional languages are planned and are only labeled as available once verified end to end.",
  },
  {
    q: "Can I use ordinary headphones?",
    a: "Yes. WeLingo works with standard wired earphones, AirPods, Bluetooth earbuds, or over-ear headphones—no proprietary hardware is required.",
  },
  {
    q: "Does WeLingo save conversation transcripts?",
    a: "No. WeLingo is built for live voice conversations, not text archives. Temporary speech processing is used internally to generate translated audio, and conversation transcripts are not displayed or stored for users.",
  },
] as const;

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section
      id="faq"
      className="scroll-mt-20 border-t border-[var(--border-subtle)] bg-[var(--bg-main)] py-20 sm:py-24"
    >
      <div className="mx-auto max-w-3xl px-5 sm:px-6 lg:px-8">
        <div className="text-center">
          <p className="text-xs font-medium tracking-wider text-[var(--brand-text)] uppercase">
            Questions
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-4xl">
            Frequently asked questions
          </h2>
        </div>

        <div className="mt-10 divide-y divide-[var(--border-subtle)] rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-5 sm:px-7">
          {FAQ_ITEMS.map((item, idx) => {
            const open = openIndex === idx;
            const panelId = `faq-panel-${idx}`;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => setOpenIndex(open ? null : idx)}
                  className="flex min-h-[58px] w-full items-center justify-between gap-4 py-4 text-left transition-colors"
                >
                  <span className="text-[15px] font-medium text-[var(--text-primary)] sm:text-base">
                    {item.q}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-200 ${
                      open ? "rotate-180 text-[var(--brand)]" : ""
                    }`}
                    strokeWidth={1.85}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.div
                      id={panelId}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className="overflow-hidden"
                    >
                      <p className="pr-8 pb-5 text-sm leading-relaxed text-[var(--text-secondary)]">
                        {item.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
