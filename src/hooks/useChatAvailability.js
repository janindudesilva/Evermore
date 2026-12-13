import { useCallback, useEffect, useRef, useState } from "react";
import { getChatHealth } from "../utils/api";

const POLL_MS = 60_000;
const CACHE_MS = 25_000;
const IDLE_MS = 5 * 60_000;
const CHAT_FAILURE_HOLD_MS = 30_000;
const PROBE_TIMEOUT_MS = 75_000;
const BACKOFF_MS = [2_000, 6_000];

export function useChatAvailability(isOpen) {
  const snapshot = useRef({ status: "connecting", checkedAt: null });
  const [current, setCurrent] = useState(snapshot.current);
  const [fresh, setFresh] = useState(false);
  const chatFailureUntil = useRef(0);
  const controls = useRef(null);

  const publish = useCallback((status, checkedAt = Date.now()) => {
    snapshot.current = { status, checkedAt };
    setCurrent(snapshot.current);
  }, []);

  useEffect(() => {
    const remaining = current.checkedAt === null ? 0 : CACHE_MS - (Date.now() - current.checkedAt);
    setFresh(remaining > 0);
    if (remaining > 0) {
      const expiry = setTimeout(() => setFresh(false), remaining);
      return () => clearTimeout(expiry);
    }
  }, [current]);

  useEffect(() => {
    let timer;
    let inFlight;
    let lastInteraction = Date.now();
    const idle = () => Date.now() - lastInteraction >= IDLE_MS;
    const active = () => isOpen && !idle() && document.visibilityState === "visible" && navigator.onLine !== false;

    function stop() {
      clearTimeout(timer);
      inFlight?.abort();
      inFlight = undefined;
    }

    function schedule(delay, attempt = 0) {
      clearTimeout(timer);
      if (active()) timer = setTimeout(() => check(attempt), delay);
    }

    async function check(attempt = 0) {
      if (!active() || inFlight) return;
      clearTimeout(timer);
      const request = new AbortController();
      inFlight = request;
      let healthy = false;
      try {
        healthy = await getChatHealth(AbortSignal.any([request.signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]));
      } catch {
        // Timeouts, invalid responses and connection errors all count as failed probes.
      }
      if (inFlight !== request) return;
      inFlight = undefined;
      if (!active()) return;

      const hold = chatFailureUntil.current - Date.now();
      if (hold > 0) {
        schedule(hold);
      } else if (healthy) {
        publish("online");
        schedule(POLL_MS);
      } else if (attempt < BACKOFF_MS.length && snapshot.current.status !== "offline") {
        publish("connecting", null);
        schedule(BACKOFF_MS[attempt], attempt + 1);
      } else {
        publish("offline");
        schedule(POLL_MS);
      }
    }

    function resume(force = false) {
      if (!active()) return;
      const { checkedAt } = snapshot.current;
      const age = checkedAt === null ? Infinity : Date.now() - checkedAt;
      const hold = chatFailureUntil.current - Date.now();
      if (hold > 0 && !force) schedule(hold);
      else if (!force && age < CACHE_MS) schedule(POLL_MS - age);
      else {
        if (hold <= 0) publish("connecting", null);
        check();
      }
    }

    function offline() {
      stop();
      publish("offline");
    }

    function online() {
      resume(true);
    }

    function visibilityChanged() {
      if (document.visibilityState === "visible") {
        lastInteraction = Date.now();
        resume();
      }
      else stop();
    }

    controls.current = {
      touch: () => {
        const wasIdle = idle();
        lastInteraction = Date.now();
        if (wasIdle && !inFlight) resume();
      },
      retry: () => {
        lastInteraction = Date.now();
        if (!inFlight) resume(true);
      },
      chatFailed: () => {
        stop();
        chatFailureUntil.current = Date.now() + CHAT_FAILURE_HOLD_MS;
        publish("offline");
        schedule(CHAT_FAILURE_HOLD_MS);
      },
      chatSucceeded: () => {
        if (navigator.onLine === false) return;
        stop();
        chatFailureUntil.current = 0;
        publish("online");
        schedule(POLL_MS);
      },
    };

    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visibilityChanged);
    if (navigator.onLine === false) offline();
    else resume();
    return () => {
      controls.current = null;
      stop();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [isOpen, publish]);

  return {
    status: current.status,
    recent: fresh && current.status !== "connecting",
    touch: () => controls.current?.touch(),
    retry: () => controls.current?.retry(),
    chatFailed: () => controls.current?.chatFailed(),
    chatSucceeded: () => controls.current?.chatSucceeded(),
  };
}
