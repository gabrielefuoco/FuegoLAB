import { and, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { workoutExercises, workoutSets, workouts } from "./schema";
import type { FitnessDatabase } from "./seed/seedBase";

/**
 * La **sessione dimenticata** (mappa 12, ticket 235): una sessione `active` di oltre 4 ore
 * si chiude da sola — `completed`, `endedAt` all'ultima serie registrata (o a `startedAt` se
 * non ce n'è nessuna), la nota «Chiusa in automatico dopo 4 ore», `autoClosed = true`.
 *
 * La regola è **deterministica e sta qui**, non nel prompt: la chiama il battito del plugin
 * (ogni 5 minuti) e, come guardia, l'avvio di una nuova sessione (una sola `active` per
 * istanza). Il fatto poi lo racconta l'agente: RPE e durata stimati dalle sedute simili.
 */
export const STALE_SESSION_AFTER_MS = 4 * 60 * 60 * 1000;
export const STALE_SESSION_NOTE = "Chiusa in automatico dopo 4 ore";

export interface ClosedStaleSession {
  instanceId: string;
  workoutId: string;
  title: string;
  startedAt: string;
  endedAt: string;
  setsLogged: number;
  lastSetAt: string | null;
}

function appendNote(existing: string | null, addition: string): string {
  const base = existing?.trim();
  if (!base) return addition;
  if (base.includes(addition)) return base;
  return `${base} · ${addition}`;
}

/**
 * Chiude le sessioni `active` più vecchie di 4 ore (di una sola istanza o di tutte) e
 * restituisce i fatti per l'agente. Idempotente: una sessione già chiusa non torna.
 */
export function closeStaleActiveWorkouts(
  db: FitnessDatabase,
  instanceId: string | null,
  now: Date = new Date(),
): ClosedStaleSession[] {
  const cutoff = new Date(now.getTime() - STALE_SESSION_AFTER_MS);
  const stale = db
    .select()
    .from(workouts)
    .where(
      and(
        eq(workouts.status, "active"),
        isNotNull(workouts.startedAt),
        lte(workouts.startedAt, cutoff),
        ...(instanceId ? [eq(workouts.instanceId, instanceId)] : []),
      ),
    )
    .all();
  if (stale.length === 0) return [];

  const closed: ClosedStaleSession[] = [];
  for (const row of stale) {
    const woExIds = db
      .select({ id: workoutExercises.id })
      .from(workoutExercises)
      .where(eq(workoutExercises.workoutId, row.id))
      .all()
      .map((r) => r.id);
    const setRows =
      woExIds.length > 0
        ? db
            .select({ createdAt: workoutSets.createdAt })
            .from(workoutSets)
            .where(inArray(workoutSets.workoutExerciseId, woExIds))
            .all()
        : [];
    const lastSet = setRows.reduce<Date | null>(
      (max, s) => (max === null || s.createdAt > max ? s.createdAt : max),
      null,
    );
    const startedAt = row.startedAt ?? now;
    const endedAt = lastSet ?? startedAt;

    db.update(workouts)
      .set({
        status: "completed",
        endedAt,
        notes: appendNote(row.notes, STALE_SESSION_NOTE),
        autoClosed: true,
      })
      .where(and(eq(workouts.id, row.id), eq(workouts.instanceId, row.instanceId)))
      .run();

    closed.push({
      instanceId: row.instanceId,
      workoutId: row.id,
      title: row.title,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      setsLogged: setRows.length,
      lastSetAt: lastSet ? lastSet.toISOString() : null,
    });
  }
  return closed;
}

/** Il testo del fatto per l'agente: dati, non istruzioni (vedi `raiseAgentEvent`). */
export function staleSessionEventText(c: ClosedStaleSession): string {
  const parts = [
    `La sessione "${c.title}" (iniziata ${c.startedAt}) è rimasta aperta: chiusa in automatico dopo ${STALE_SESSION_AFTER_MS / 3_600_000} ore.`,
    `Serie registrate: ${c.setsLogged}${c.lastSetAt ? `, ultima alle ${c.lastSetAt}` : ""}.`,
    `Fine sessione registrata: ${c.endedAt}.`,
    "Stima l'RPE di sessione (a passi di 0,5) e la durata dalle sedute simili con gym_get_history, scrivili con gym_set_session_estimate e avvisa l'utente con notify_user: dimmi se l'RPE era diverso.",
  ];
  return parts.join(" ");
}
