"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Clock,
  CreditCard,
  LogOut,
  Monitor,
  Moon,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  Settings,
  Sun,
  User,
  Users,
  X,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { UserAvatar } from "./UserAvatar";
import { getPlan } from "../lib/billing";
import { signOutAccount, type UserProfile } from "../lib/api-client";
import { useTheme, type ThemePreference } from "../lib/theme";

type NavItem = {
  id: "new" | "scan" | "group" | "minutes" | "settings";
  label: string;
  href: string;
  icon: typeof Plus;
};

const NAV_ITEMS: readonly NavItem[] = [
  { id: "new", label: "New conversation", href: "/talk", icon: Plus },
  { id: "scan", label: "Scan QR", href: "/talk?action=scan", icon: QrCode },
  { id: "group", label: "Group talk", href: "/talk?action=group", icon: Users },
  { id: "minutes", label: "My minutes", href: "/minutes", icon: Clock },
  { id: "settings", label: "Settings", href: "/settings", icon: Settings },
] as const;

const THEME_OPTIONS: readonly {
  id: ThemePreference;
  label: string;
  icon: typeof Sun;
}[] = [
  { id: "system", label: "System", icon: Monitor },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
] as const;

export function AppShell({
  profile,
  children,
  maxWidth = "max-w-3xl",
  centerContent = false,
  onNewConversation,
  onScanQr,
  onGroupTalk,
}: {
  title?: string;
  profile: UserProfile | null;
  children: React.ReactNode;
  maxWidth?: string;
  centerContent?: boolean;
  onNewConversation?: () => void;
  onScanQr?: () => void;
  onGroupTalk?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion();
  const { theme, setTheme } = useTheme();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [mobileProfileOpen, setMobileProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const profileMenuRef = useRef<HTMLDivElement>(null);
  const mobileProfileRef = useRef<HTMLDivElement>(null);

  const planName = profile ? getPlan(profile.planId).name : "Free account";
  const displayName = profile?.displayName || "Guest";

  // Close popovers on outside click or Escape
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (
        profileMenuOpen &&
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
      if (
        mobileProfileOpen &&
        mobileProfileRef.current &&
        !mobileProfileRef.current.contains(e.target as Node)
      ) {
        setMobileProfileOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        setProfileMenuOpen(false);
        setMobileProfileOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [profileMenuOpen, mobileProfileOpen]);

  async function handleLogout() {
    setSigningOut(true);
    setProfileMenuOpen(false);
    setMobileProfileOpen(false);
    setDrawerOpen(false);
    try {
      await signOutAccount();
      if (typeof window !== "undefined") {
        sessionStorage.removeItem("wl-active-room");
      }
      router.push("/");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  function isNavSelected(item: NavItem): boolean {
    if (item.id === "new") return pathname === "/talk";
    if (item.id === "minutes") return pathname === "/minutes";
    if (item.id === "settings") return pathname === "/settings";
    return false;
  }

  function handleNavClick(item: NavItem, closeDrawer = false) {
    if (closeDrawer) setDrawerOpen(false);
    if (item.id === "new" && onNewConversation) {
      onNewConversation();
      return;
    }
    if (item.id === "scan" && onScanQr) {
      onScanQr();
      return;
    }
    if (item.id === "group" && onGroupTalk) {
      onGroupTalk();
      return;
    }
    router.push(item.href);
  }

  function renderProfileDropdown(position: "up" | "down") {
    const posClass =
      position === "up"
        ? "bottom-full left-0 mb-2 w-full"
        : "top-full right-0 mt-2 w-64";

    return (
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: position === "up" ? 6 : -6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={prefersReducedMotion ? undefined : { opacity: 0, y: position === "up" ? 6 : -6 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        role="menu"
        aria-label="Account menu"
        className={`absolute z-40 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 shadow-[var(--shadow-md)] ${posClass}`}
      >
        <div className="px-2.5 py-2">
          <p className="truncate text-xs font-medium text-[var(--text-primary)]">
            {displayName}
          </p>
          <p className="truncate text-[11px] text-[var(--text-secondary)]">
            {profile?.email || planName}
          </p>
        </div>

        <div className="my-1 h-px bg-[var(--border-subtle)]" />

        <Link
          href="/settings?tab=account"
          role="menuitem"
          onClick={() => {
            setProfileMenuOpen(false);
            setMobileProfileOpen(false);
            setDrawerOpen(false);
          }}
          className="flex min-h-[38px] items-center gap-2.5 rounded-xl px-2.5 text-sm text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
        >
          <User className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
          Account settings
        </Link>

        <Link
          href="/minutes"
          role="menuitem"
          onClick={() => {
            setProfileMenuOpen(false);
            setMobileProfileOpen(false);
            setDrawerOpen(false);
          }}
          className="flex min-h-[38px] items-center gap-2.5 rounded-xl px-2.5 text-sm text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
        >
          <CreditCard className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
          Subscription
        </Link>

        {/* Compact inline Appearance toggle */}
        <div className="mt-1 px-2.5 py-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Appearance
            </span>
            <Link
              href="/settings?tab=appearance"
              onClick={() => {
                setProfileMenuOpen(false);
                setMobileProfileOpen(false);
                setDrawerOpen(false);
              }}
              className="text-[11px] font-medium text-[var(--brand-text)] hover:underline"
            >
              More
            </Link>
          </div>
          <div
            role="group"
            aria-label="Theme"
            className="mt-1.5 grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-surface)] p-1"
          >
            {THEME_OPTIONS.map(({ id, label, icon: Icon }) => {
              const active = theme === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTheme(id)}
                  className={`inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-[var(--bg-main)] text-[var(--brand-text)] shadow-2xs ring-1 ring-[var(--brand-border)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="my-1 h-px bg-[var(--border-subtle)]" />

        <button
          type="button"
          role="menuitem"
          disabled={signingOut}
          onClick={() => void handleLogout()}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-sm text-[var(--danger-text)] transition hover:bg-[var(--danger-soft)] disabled:opacity-50"
        >
          <LogOut className="h-4 w-4" strokeWidth={1.75} />
          {signingOut ? "Logging out..." : "Log out"}
        </button>
      </motion.div>
    );
  }

  function renderNavList(isDrawer: boolean) {
    return (
      <nav
        aria-label={isDrawer ? "Mobile navigation" : "Sidebar navigation"}
        className="mt-3 space-y-0.5 px-2.5"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isNavSelected(item);
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => handleNavClick(item, isDrawer)}
              className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition ${
                active
                  ? "bg-[var(--brand-soft)] text-[var(--brand-text)]"
                  : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] shrink-0 ${
                  active ? "text-[var(--brand)]" : "text-[var(--text-secondary)]"
                }`}
                strokeWidth={1.8}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="flex min-h-svh bg-[var(--bg-main)] text-[var(--text-primary)]">
      {/* Desktop Persistent Collapsible Sidebar (>= 1024px) */}
      <motion.aside
        aria-label="Application sidebar"
        initial={false}
        animate={{ width: sidebarOpen ? 260 : 0 }}
        transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: "easeOut" }}
        className="hidden shrink-0 overflow-hidden border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] lg:sticky lg:top-0 lg:block lg:h-svh"
        style={{ borderRightWidth: sidebarOpen ? 1 : 0 }}
      >
        <div className="flex h-full w-[260px] flex-col justify-between py-3">
          {/* Sidebar top: Logo + collapse button */}
          <div>
            <div className="flex items-center justify-between px-3.5 py-1">
              <BrandLogo href="/" size="sm" />
              <button
                type="button"
                aria-label="Collapse sidebar"
                onClick={() => setSidebarOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <PanelLeftClose className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </button>
            </div>

            {renderNavList(false)}
          </div>

          {/* Sidebar bottom: Profile + plan + compact dropdown */}
          <div ref={profileMenuRef} className="relative px-2.5 pt-2">
            <AnimatePresence>
              {profileMenuOpen && renderProfileDropdown("up")}
            </AnimatePresence>

            <button
              type="button"
              aria-expanded={profileMenuOpen}
              aria-haspopup="menu"
              data-testid="sidebar-profile-button"
              onClick={() => setProfileMenuOpen((open) => !open)}
              className="flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-[var(--bg-hover)]"
            >
              <UserAvatar
                name={displayName}
                avatarUrl={profile?.avatarUrl}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                  {displayName}
                </p>
                <p className="truncate text-xs text-[var(--text-secondary)]">
                  {planName}
                </p>
              </div>
            </button>
          </div>
        </div>
      </motion.aside>

      {/* Mobile & Tablet Slide-Out Navigation Drawer (< 1024px) */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex bg-[var(--backdrop)] lg:hidden"
            onClick={() => setDrawerOpen(false)}
          >
            <motion.aside
              aria-label="Navigation drawer"
              initial={prefersReducedMotion ? false : { x: -280 }}
              animate={{ x: 0 }}
              exit={prefersReducedMotion ? undefined : { x: -280 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-full w-[272px] max-w-[82vw] flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] py-3 shadow-[var(--shadow-lg)]"
              style={{
                paddingTop: "max(0.75rem, env(safe-area-inset-top))",
                paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
              }}
            >
              <div>
                <div className="flex items-center justify-between px-3.5 py-1">
                  <BrandLogo href="/" size="sm" />
                  <button
                    type="button"
                    aria-label="Close navigation menu"
                    onClick={() => setDrawerOpen(false)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-5 w-5" strokeWidth={1.8} />
                  </button>
                </div>

                {renderNavList(true)}
              </div>

              <div className="border-t border-[var(--border-subtle)] px-2.5 pt-2">
                <Link
                  href="/settings"
                  onClick={() => setDrawerOpen(false)}
                  className="flex min-h-[52px] items-center gap-3 rounded-xl px-2.5 py-2 transition hover:bg-[var(--bg-hover)]"
                >
                  <UserAvatar
                    name={displayName}
                    avatarUrl={profile?.avatarUrl}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                      {displayName}
                    </p>
                    <p className="truncate text-xs text-[var(--text-secondary)]">
                      {planName}
                    </p>
                  </div>
                </Link>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal Top Header */}
        <header
          className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between px-3 sm:px-5"
          style={{
            paddingTop: "max(0.25rem, env(safe-area-inset-top))",
          }}
        >
          <div className="flex items-center gap-2">
            {/* Mobile / Tablet drawer button */}
            <button
              type="button"
              aria-label="Open navigation menu"
              data-testid="mobile-menu-button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] lg:hidden"
            >
              <PanelLeft className="h-5 w-5" strokeWidth={1.8} />
            </button>

            {/* Desktop expand sidebar button when collapsed */}
            {!sidebarOpen && (
              <button
                type="button"
                aria-label="Expand sidebar"
                onClick={() => setSidebarOpen(true)}
                className="hidden h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] lg:inline-flex"
              >
                <PanelLeftOpen className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </button>
            )}

            {/* Top-left wordmark in main area */}
            <Link
              href="/talk"
              className="rounded-lg px-2 py-1 text-[16px] font-semibold tracking-[-0.025em] text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
            >
              WeLingo
            </Link>
          </div>

          {/* Mobile/Tablet right profile menu trigger */}
          <div ref={mobileProfileRef} className="relative lg:hidden">
            <button
              type="button"
              aria-label="Account menu"
              aria-expanded={mobileProfileOpen}
              onClick={() => setMobileProfileOpen((open) => !open)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full transition hover:opacity-90"
            >
              <UserAvatar
                name={displayName}
                avatarUrl={profile?.avatarUrl}
                size="sm"
              />
            </button>
            <AnimatePresence>
              {mobileProfileOpen && renderProfileDropdown("down")}
            </AnimatePresence>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <div
          className={`mx-auto flex w-full flex-1 flex-col px-4 sm:px-6 lg:px-8 ${
            centerContent
              ? "justify-center pb-12 pt-4"
              : "pb-14 pt-4 sm:pt-6"
          } ${maxWidth}`}
          style={{
            paddingBottom: "max(2.5rem, env(safe-area-inset-bottom))",
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
