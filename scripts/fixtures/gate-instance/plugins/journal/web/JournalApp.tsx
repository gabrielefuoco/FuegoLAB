import { useEffect, useState } from "react";

interface JournalRow {
  id: string;
  title: string;
  body: string;
}

/**
 * Vista minima del plugin di prova del gate `instance`: parla con `GET /api/journal/entries`
 * (l'istanza la risolve il server: l'istanza di default dichiarata dal plugin, oppure
 * `?instance=<id>` per un diario condiviso). Nessun import dal core oltre a React.
 */
export default function JournalApp() {
  const [entries, setEntries] = useState<JournalRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/journal/entries", { credentials: "include" })
      .then((res) =>
        res.ok ? (res.json() as Promise<JournalRow[]>) : Promise.reject(res.status),
      )
      .then((rows) => {
        if (alive) setEntries(rows);
      })
      .catch((status: number) => {
        if (alive) setError(`Errore caricamento diario (${status})`);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (error) {
    return <p className="p-4 text-sm text-secondary">{error}</p>;
  }

  return (
    <div className="divide-y divide-subtle p-4">
      {entries.length === 0 ? (
        <p className="text-sm text-secondary">Nessuna voce.</p>
      ) : (
        entries.map((entry) => (
          <article key={entry.id} className="py-3">
            <h2 className="text-sm font-medium text-primary">{entry.title}</h2>
            <p className="mt-1 text-xs text-secondary">{entry.body}</p>
          </article>
        ))
      )}
    </div>
  );
}
