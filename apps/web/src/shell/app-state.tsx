import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { currentUser, evictSession, refreshUser } from "../lib/api";
import { ms } from "../motion/tokens";

// App-wide state: the visitor's sample Session, the Guide's one note, the
// Toast stack and the floor a screen may show on the lift. There is no
// backend, so the Session lives in sessionStorage and survives a reload.

export type Session = { signedIn: boolean; installed: boolean };
export type Mood = "idle" | "loading" | "empty" | "error" | "success";
export type Corner = "br" | "bl";
export type GuideNote = { note: string; mood: Mood; corner: Corner; key: number };
export type ToastAction = { label: string; href?: string; onClick?: () => void };
/** An error tape is marked as one: it lands with its own film-burn animation and carries one next step. */
export type Toast = { id: number; text: string; action?: ToastAction; tone?: "error" };
export type NewToast = Omit<Toast, "id">;

type AppState = {
  session: Session;
  signIn: () => void;
  setInstalled: (installed: boolean) => void;
  signOut: () => void;
  guide: GuideNote | null;
  setGuide: (note: string | null, mood?: Mood, corner?: Corner) => void;
  floor: string | null;
  setFloor: (floor: string | null) => void;
  toasts: Toast[];
  toast: (t: NewToast) => number;
  toastLater: (wait: number, t: NewToast) => () => void;
  dismiss: (id: number) => void;
};

const SESSION_KEY = "lich-session";
const SIGNED_OUT: Session = { signedIn: false, installed: false };
const MAX_TOASTS = 3;

const AppContext = createContext<AppState | null>(null);

function readSession(): Session {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw === null) return SIGNED_OUT;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return SIGNED_OUT;
    const { signedIn, installed } = value as Record<string, unknown>;
    // Anything but a real true (an edited or old value) counts as signed out.
    return { signedIn: signedIn === true, installed: installed === true };
  } catch {
    // Storage blocked (private mode, say) or unreadable: start signed out.
    return SIGNED_OUT;
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(readSession);
  const [guide, setGuideNote] = useState<GuideNote | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  // The list is mirrored in a ref so toast() can work out which Toasts it
  // drops, and clear their timers, outside a state updater.
  const toastList = useRef<Toast[]>([]);
  const nextId = useRef(1);
  const removeTimers = useRef(new Map<number, number>());
  const laterTimers = useRef(new Set<number>());

  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // Storage refused the write: the Session carries on in memory.
    }
  }, [session]);

  useEffect(() => {
    const remove = removeTimers.current;
    const later = laterTimers.current;
    return () => {
      for (const timer of remove.values()) window.clearTimeout(timer);
      for (const timer of later) window.clearTimeout(timer);
      remove.clear();
      later.clear();
    };
  }, []);

  const clearRemoveTimer = useCallback((id: number) => {
    const timer = removeTimers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    removeTimers.current.delete(id);
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      clearRemoveTimer(id);
      const next = toastList.current.filter((t) => t.id !== id);
      if (next.length === toastList.current.length) return;
      toastList.current = next;
      setToasts(next);
    },
    [clearRemoveTimer],
  );

  const toast = useCallback(
    (t: NewToast) => {
      // The same note already on screen is not stacked again (a double click,
      // or a screen that mounts twice).
      const same = toastList.current.find((x) => x.text === t.text && x.action?.label === t.action?.label);
      if (same) return same.id;
      const id = nextId.current++;
      const next = [...toastList.current, { ...t, id }];
      // At most three on screen: the oldest goes first.
      for (const dropped of next.splice(0, Math.max(0, next.length - MAX_TOASTS))) {
        clearRemoveTimer(dropped.id);
      }
      toastList.current = next;
      setToasts(next);
      // A Toast with an action stays until the visitor uses or dismisses it.
      if (t.action === undefined) {
        removeTimers.current.set(
          id,
          window.setTimeout(() => dismiss(id), ms("--dur-toast")),
        );
      }
      return id;
    },
    [clearRemoveTimer, dismiss],
  );

  // The timer lives here, not in the screen, so the Toast still appears after
  // the screen that asked for it has unmounted.
  const toastLater = useCallback(
    (wait: number, t: NewToast) => {
      const timer = window.setTimeout(() => {
        laterTimers.current.delete(timer);
        toast(t);
      }, wait);
      laterTimers.current.add(timer);
      return () => {
        window.clearTimeout(timer);
        laterTimers.current.delete(timer);
      };
    },
    [toast],
  );

  const setGuide = useCallback(
    (note: string | null, mood: Mood = "idle", corner: Corner = "br") => {
      setGuideNote((current) => {
        if (note === null) return null;
        // The same note keeps its key, so the Guide does not write it again.
        if (current?.note === note && current.mood === mood && current.corner === corner) {
          return current;
        }
        return { note, mood, corner, key: (current?.key ?? 0) + 1 };
      });
    },
    [],
  );

  const signIn = useCallback(() => {
    setSession((s) => (s.signedIn ? s : { ...s, signedIn: true }));
  }, []);

  // A real session cookie means signed in, even on a fresh tab. A sample user is not one.
  useEffect(() => {
    currentUser().then(
      (user) => {
        if (user !== null && !user.sample) signIn();
      },
      () => {
        // The Session stays as it is when the check fails.
      },
    );
  }, [signIn]);

  // Back on the tab, the session is asked for again, so a sign-in or sign-out
  // in another tab shows here before the next action fails on it. Two seconds
  // apart at most, since focus and visibility fire together.
  const signedIn = session.signedIn;
  useEffect(() => {
    let last = Date.now();
    const again = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 2000) return;
      last = Date.now();
      refreshUser().then(
        (user) => {
          // Only the server's "signed out" ends the Session; a Sample_Site's unanswered check leaves it.
          if (user === null && signedIn) {
            evictSession();
            setSession(SIGNED_OUT);
            toast({ text: "Your GitHub session ended. Sign in again to go on.", tone: "error", action: { label: "Sign in", href: "/sign-in" } });
          } else if (user !== null && !user.sample && !signedIn) {
            signIn();
          }
        },
        () => {
          // No answer: the Session stays as it is.
        },
      );
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [signedIn, signIn, toast]);

  const setInstalled = useCallback((installed: boolean) => {
    setSession((s) => (s.installed === installed ? s : { ...s, installed }));
  }, []);

  const signOut = useCallback(() => setSession(SIGNED_OUT), []);

  const value = useMemo<AppState>(
    () => ({
      session,
      signIn,
      setInstalled,
      signOut,
      guide,
      setGuide,
      floor,
      setFloor,
      toasts,
      toast,
      toastLater,
      dismiss,
    }),
    [session, signIn, setInstalled, signOut, guide, setGuide, floor, toasts, toast, toastLater, dismiss],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (state === null) throw new Error("useApp must be called inside AppProvider.");
  return state;
}

/**
 * Where a scan starts for this visitor: the repo list when signed in, the
 * landing's public scan when signed out (the list needs a sign-in).
 */
export function useScanHome(): { href: string; label: string } {
  const { session } = useApp();
  return session.signedIn ? { href: "/repos", label: "Your repos" } : { href: "/", label: "Scan another repo" };
}

/** Sets the screen's one Guide_Note. It follows the screen's state as it changes. */
export function useGuide(note: string | null, mood: Mood = "idle", corner: Corner = "br"): void {
  const { setGuide } = useApp();
  useEffect(() => {
    setGuide(note, mood, corner);
  }, [note, mood, corner, setGuide]);
}
