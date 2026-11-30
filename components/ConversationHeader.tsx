"use client";

import { ChevronLeft, MoreHorizontal } from "lucide-react";
import { ConnectionStatus, type ConnectionVisualState } from "./ConnectionStatus";
import { UserAvatar } from "./UserAvatar";
import type { Member, Mode } from "../lib/api-client";

export function ConversationHeader({
  mode,
  peerName,
  participants,
  connectionStatus,
  lowMinutesText,
  onBack,
  onOpenMenu,
  onOpenParticipants,
}: {
  mode: Mode;
  peerName: string;
  participants: Member[];
  connectionStatus: ConnectionVisualState;
  lowMinutesText?: string | null;
  onBack: () => void;
  onOpenMenu: () => void;
  onOpenParticipants?: () => void;
}) {
  return (
    <header className="w-full">
      {/* Top Bar: Back left · WeLingo centered · Overflow menu right */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          aria-label="Leave conversation"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-95"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={1.85} />
        </button>

        <span className="text-[16px] font-semibold tracking-[-0.025em] text-[var(--brand-text)]">
          WeLingo
        </span>

        <button
          type="button"
          onClick={onOpenMenu}
          aria-label="Conversation options"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-95"
        >
          <MoreHorizontal className="h-5 w-5" strokeWidth={1.85} />
        </button>
      </div>

      {/* Centered Participant Identity */}
      <div className="mt-7 text-center">
        {mode === "duo" ? (
          <>
            <p className="text-sm text-[var(--text-secondary)]">
              You&apos;re speaking with
            </p>
            <h1
              data-testid="peer-display-name"
              className="mt-1.5 text-[28px] leading-tight font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[32px]"
            >
              {peerName}
            </h1>
          </>
        ) : (
          <>
            <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[26px]">
              Group conversation
            </h1>
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                onClick={onOpenParticipants}
                className="inline-flex items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 transition hover:bg-[var(--bg-hover)]"
              >
                <span className="flex -space-x-2">
                  {participants.slice(0, 4).map((member) => (
                    <UserAvatar
                      key={member.id}
                      name={member.name}
                      avatarUrl={member.avatarUrl}
                      size="xs"
                      className="ring-2 ring-[var(--bg-main)]!"
                    />
                  ))}
                </span>
                <span
                  data-testid="group-connected-count"
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  {participants.length}{" "}
                  {participants.length === 1
                    ? "person connected"
                    : "people connected"}
                </span>
              </button>
            </div>
          </>
        )}

        <ConnectionStatus status={connectionStatus} />

        {lowMinutesText && (
          <p className="mt-1.5 text-xs font-medium text-[var(--warning-text)]">
            {lowMinutesText}
          </p>
        )}
      </div>
    </header>
  );
}
