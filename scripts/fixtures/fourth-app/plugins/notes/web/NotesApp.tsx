import { useEffect, useState } from "react";

interface NoteRow {
  id: string;
  title: string;
  body: string;
}

/**
 * Vista minima del plugin di prova: parla con `GET /api/notes` (la rotta montata dal
 * server) e mostra l'elenco. Nessun import dal core oltre a React: il gate verifica che
 * una quarta app non debba entrare in `web/src/core/`.
 */
export default function NotesApp() {
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/notes", { credentials: "include" })
      .then((res) => (res.ok ? (res.json() as Promise<NoteRow[]>) : Promise.reject(res.status)))
      .then((rows) => {
        if (alive) setNotes(rows);
      })
      .catch((status: number) => {
        if (alive) setError(`Errore caricamento note (${status})`);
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
      {notes.length === 0 ? (
        <p className="text-sm text-secondary">Nessuna nota.</p>
      ) : (
        notes.map((note) => (
          <article key={note.id} className="py-3">
            <h2 className="text-sm font-medium text-primary">{note.title}</h2>
            <p className="mt-1 text-xs text-secondary">{note.body}</p>
          </article>
        ))
      )}
    </div>
  );
}
