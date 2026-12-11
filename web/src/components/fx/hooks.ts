"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { responseError, type AppState, type Fixture } from "@/lib/fixproof";

/** Seconds since epoch, ticking once a second. 0 until mounted, so server and client render the same. */
export function useNow(): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Polls /api/state every 5 s. Keeps the last good state when a poll fails, and says so. */
export function useAppState() {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) throw new Error(await responseError(res, "Reading contract state"));
      const data = (await res.json()) as AppState;
      if (!data || !Array.isArray(data.bounties) || !data.mandate) throw new Error("The server returned state in an unexpected shape.");
      setState(data);
      setError(null);
      setUpdatedAt(Date.now());
    } catch (e) {
      setError(e instanceof TypeError ? "Can't reach the Fixproof server. Check that it's running." : (e as Error).message);
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [refresh]);

  return { state, error, updatedAt, refresh };
}

export function useFixtures() {
  const [fixtures, setFixtures] = useState<Fixture[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/fixtures", { cache: "no-store" });
        if (!res.ok) throw new Error(await responseError(res, "Loading the bounty targets"));
        const data = (await res.json()) as { fixtures?: Fixture[] };
        if (!Array.isArray(data.fixtures)) throw new Error("The server returned no bounty targets.");
        if (alive) setFixtures(data.fixtures);
      } catch (e) {
        if (alive) setError(e instanceof TypeError ? "Can't reach the Fixproof server to load bounty targets." : (e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return { fixtures, error };
}
