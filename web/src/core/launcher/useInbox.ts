import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { InboxDto } from "@fuegolab/shared/inbox";

/**
 * La pagina dell'inbox nel launcher (ticket 168): quanta parte del riepilogo si chiede.
 * Cinque righe per sezione alla prima apertura — il launcher è una home, non un archivio —
 * e «Mostra altri» allarga la finestra di una pagina (il tetto lo mette il server).
 */
export const INBOX_PAGE_SIZE = 5;

export interface UseInboxResult {
  /** `null` finché la prima risposta non arriva: è il segnale di caricamento. */
  data: InboxDto | null;
  /** La lettura è fallita. Con `data` già presente i dati vecchi restano a schermo. */
  error: boolean;
  loadingMore: boolean;
  hasMoreHitl: boolean;
  hasMoreRuns: boolean;
  reload: () => void;
  loadMore: () => void;
  /** Tolta dall'inbox dopo una conferma o uno scarto riuscito (o un 409 riconciliato). */
  removeHitl: (id: string) => void;
}

export function useInbox(): UseInboxResult {
  const navigate = useNavigate();
  const [limit, setLimit] = useState(INBOX_PAGE_SIZE);
  const [data, setData] = useState<InboxDto | null>(null);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Le risposte possono arrivare fuori ordine (un reload mentre una pagina è in volo):
  // si applica solo l'ultima richiesta partita.
  const lastRequest = useRef(0);

  const load = useCallback(
    async (currentLimit: number) => {
      const seq = ++lastRequest.current;
      try {
        const res = await fetch(`/api/inbox?limit=${currentLimit}`, {
          credentials: "include",
        });
        if (seq !== lastRequest.current) return;
        if (res.status === 401) {
          navigate("/login");
          return;
        }
        if (!res.ok) {
          setError(true);
          return;
        }
        const body = (await res.json()) as InboxDto;
        if (seq !== lastRequest.current) return;
        setError(false);
        setData(body);
      } catch {
        if (seq === lastRequest.current) setError(true);
      } finally {
        if (seq === lastRequest.current) setLoadingMore(false);
      }
    },
    [navigate],
  );

  useEffect(() => {
    void load(limit);
  }, [load, limit]);

  const reload = useCallback(() => {
    void load(limit);
  }, [load, limit]);

  const loadMore = useCallback(() => {
    setLoadingMore(true);
    setLimit((current) => current + INBOX_PAGE_SIZE);
  }, []);

  const removeHitl = useCallback((id: string) => {
    setData((previous) => {
      if (!previous || !previous.hitl.some((item) => item.id === id)) return previous;
      return {
        ...previous,
        hitl: previous.hitl.filter((item) => item.id !== id),
        counts: {
          ...previous.counts,
          hitl: Math.max(0, previous.counts.hitl - 1),
        },
      };
    });
  }, []);

  return {
    data,
    error,
    loadingMore,
    hasMoreHitl: data ? data.counts.hitl > data.hitl.length : false,
    hasMoreRuns: data ? data.counts.routineRuns > data.routineRuns.length : false,
    reload,
    loadMore,
    removeHitl,
  };
}
