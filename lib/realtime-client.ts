"use client";

import { useEffect, useRef, useState } from "react";
import { createClient, type RealtimeChannel } from "@supabase/supabase-js";

export type RealtimeStatus = "realtime" | "polling" | "offline";

/**
 * Subscribes to Supabase Realtime changes on `public.room_events` and
 * `public.room_members` when Supabase is configured, authenticating with the
 * short-lived server-issued anonymous guest JWT so RLS policies are enforced.
 * Automatically falls back to low-latency HTTP polling in local Demo Mode.
 */
export function useRoomSync({
  roomId,
  active,
  onSync,
}: {
  roomId: string;
  active: boolean;
  onSync: () => Promise<void>;
}) {
  const [syncMode, setSyncMode] = useState<RealtimeStatus>("polling");
  const onSyncRef = useRef(onSync);
  useEffect(() => {
    onSyncRef.current = onSync;
  }, [onSync]);

  useEffect(() => {
    if (!active || !roomId) return;

    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let client: ReturnType<typeof createClient> | null = null;
    let refreshTimer: number | null = null;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    async function fetchRealtimeToken(): Promise<{
      accessToken: string | null;
      expiresAt: number;
    }> {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "realtime", roomId }),
        cache: "no-store",
      });
      if (!res.ok) return { accessToken: null, expiresAt: 0 };
      const data = (await res.json()) as {
        accessToken?: string | null;
        expiresAt?: number;
      };
      return {
        accessToken: data.accessToken ?? null,
        expiresAt: Number(data.expiresAt ?? 0),
      };
    }

    function scheduleTokenRefresh(expiresAtMs: number) {
      if (cancelled || !expiresAtMs) return;
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      // Refresh 60s before JWT expiry (clamped to >= 30s) so 60–120m conversations stay live
      const delayMs = Math.max(30_000, expiresAtMs - Date.now() - 60_000);
      refreshTimer = window.setTimeout(async () => {
        if (cancelled || !client) return;
        try {
          const fresh = await fetchRealtimeToken();
          if (cancelled || !client || !fresh.accessToken) return;
          client.realtime.setAuth(fresh.accessToken);
          scheduleTokenRefresh(fresh.expiresAt);
        } catch {
          if (!cancelled) scheduleTokenRefresh(Date.now() + 90_000);
        }
      }, delayMs);
    }

    async function attachRealtime() {
      if (!supabaseUrl || !supabaseAnon) {
        setSyncMode(navigator.onLine ? "polling" : "offline");
        return;
      }
      try {
        const data = await fetchRealtimeToken();
        if (cancelled || !data.accessToken) return;

        client = createClient(supabaseUrl, supabaseAnon, {
          auth: { persistSession: false, autoRefreshToken: false },
          realtime: { params: { eventsPerSecond: 10 } },
        });
        client.realtime.setAuth(data.accessToken);
        scheduleTokenRefresh(data.expiresAt);

        channel = client
          .channel(`welingo-room-${roomId}`)
          .on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "room_events",
              filter: `room_id=eq.${roomId}`,
            },
            () => {
              if (!cancelled) void onSyncRef.current();
            }
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "room_members",
              filter: `room_id=eq.${roomId}`,
            },
            () => {
              if (!cancelled) void onSyncRef.current();
            }
          )
          .subscribe((status) => {
            if (cancelled) return;
            if (status === "SUBSCRIBED") {
              setSyncMode("realtime");
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              setSyncMode("polling");
            }
          });
      } catch {
        if (!cancelled) setSyncMode("polling");
      }
    }

    void attachRealtime();

    // Heartbeat + resilient fallback poll (keeps `seen` fresh for disconnect detection)
    const pollMs = supabaseUrl && supabaseAnon ? 4500 : 1200;
    const pollTimer = window.setInterval(() => {
      if (cancelled) return;
      if (!navigator.onLine) {
        setSyncMode("offline");
        return;
      }
      void onSyncRef.current();
    }, pollMs);

    const handleOnline = () => {
      setSyncMode(supabaseUrl && supabaseAnon ? "realtime" : "polling");
      void onSyncRef.current();
    };
    const handleOffline = () => setSyncMode("offline");

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      cancelled = true;
      clearInterval(pollTimer);
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (channel && client) {
        void client.removeChannel(channel);
      }
    };
  }, [roomId, active]);

  return syncMode;
}
