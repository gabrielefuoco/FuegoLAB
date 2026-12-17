import type {
  ExerciseDto,
  GymMetricsSummaryDto,
  LoadSuggestionDto,
  LogSetRequest,
  LogSetResponse,
  SetType,
} from "@fuegolab/shared/fitness";
import { appError, usageError } from "../errors";
import { GROUP_HELP } from "../help";
import { createCliApiClient } from "../api";
import type { FetchLike } from "../http";
import { writeJson, writeLine, type OutputWriters } from "../output";
import {
  assertNoExtraPositionals,
  parseCommandArgs,
  parseNumberArg,
  parseRequiredNumberArg,
  parseWindowDays,
} from "../parse";

const VALID_SET_TYPES = new Set<SetType>([
  "warmup",
  "working",
  "backoff",
  "amrap",
]);

export async function runGymCommand(
  subArgs: string[],
  writers: OutputWriters,
  fetchImpl?: FetchLike,
): Promise<void> {
  const [subcommand, ...rest] = subArgs;

  if (!subcommand) {
    throw usageError("Sottocomando gym mancante.");
  }
  if (subcommand === "--help" || subcommand === "-h") {
    writeLine(GROUP_HELP.gym!, writers);
    return;
  }

  if (subcommand === "exercises") {
    const parsed = parseCommandArgs(rest, {
      muscle: { type: "string" },
      q: { type: "string" },
      "include-archived": { type: "boolean" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.gym!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const result = await api.get<ExerciseDto[]>("/api/fitness/exercises", {
      muscle: parsed.values.muscle,
      q: parsed.values.q,
      includeArchived: parsed.values["include-archived"] ? "true" : undefined,
    });

    if (parsed.values.json) {
      writeJson(result, writers);
    } else if (result.length === 0) {
      writeLine("Nessun esercizio trovato.", writers);
    } else {
      for (const ex of result) {
        writeLine(`${ex.id}\t${ex.name}\t[${ex.primaryMuscle}]`, writers);
      }
    }
    return;
  }

  if (subcommand === "history") {
    const parsed = parseCommandArgs(rest, {
      exercise: { type: "string" },
      limit: { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.gym!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);
    throw appError(
      "not implemented: il server non espone GET /api/fitness/history (GET /api/fitness/workouts restituisce solo riepiloghi senza filtro exerciseId né serie).",
    );
  }

  if (subcommand === "suggest") {
    const parsed = parseCommandArgs(rest, {
      exercise: { type: "string" },
      variant: { type: "string" },
      workout: { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.gym!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const exerciseId = parsed.values.exercise?.trim();
    if (!exerciseId) {
      throw usageError("Opzione obbligatoria mancante: --exercise <id>.");
    }

    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const result = await api.get<LoadSuggestionDto>("/api/fitness/suggest-load", {
      exerciseId,
      variantId: parsed.values.variant,
      workoutId: parsed.values.workout,
    });

    if (parsed.values.json) {
      writeJson(result, writers);
    } else {
      const reasons = result.reasons.length > 0 ? ` (${result.reasons.join("; ")})` : "";
      writeLine(`Carico suggerito: ${result.suggestedWeightKg} kg${reasons}`, writers);
    }
    return;
  }

  if (subcommand === "log-set") {
    const parsed = parseCommandArgs(rest, {
      workout: { type: "string" },
      exercise: { type: "string" },
      "workout-exercise": { type: "string" },
      variant: { type: "string" },
      weight: { type: "string" },
      reps: { type: "string" },
      rpe: { type: "string" },
      "set-type": { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.gym!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const workoutId = parsed.values.workout?.trim();
    if (!workoutId) {
      throw usageError("Opzione obbligatoria mancante: --workout <id>.");
    }
    const exerciseId = parsed.values.exercise?.trim();
    const workoutExerciseId = parsed.values["workout-exercise"]?.trim();
    if (!exerciseId && !workoutExerciseId) {
      throw usageError(
        "Specificare --exercise <id> oppure --workout-exercise <id>.",
      );
    }

    const weightKg = parseRequiredNumberArg(parsed.values.weight, "--weight", {
      min: 0,
      max: 1000,
    });
    const reps = parseRequiredNumberArg(parsed.values.reps, "--reps", {
      integer: true,
      min: 1,
      max: 200,
    });
    const rpe = parseNumberArg(parsed.values.rpe, "--rpe", {
      min: 5,
      max: 10,
    });

    const rawSetType = parsed.values["set-type"]?.trim();
    if (rawSetType !== undefined && !VALID_SET_TYPES.has(rawSetType as SetType)) {
      throw usageError(
        `Valore non valido per --set-type: '${rawSetType}' (warmup|working|backoff|amrap).`,
      );
    }

    const body: LogSetRequest = {
      weightKg,
      reps,
      ...(exerciseId ? { exerciseId } : {}),
      ...(workoutExerciseId ? { workoutExerciseId } : {}),
      ...(parsed.values.variant ? { variantId: parsed.values.variant } : {}),
      ...(rpe !== undefined ? { rpe } : {}),
      ...(rawSetType ? { setType: rawSetType as SetType } : {}),
    };

    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const result = await api.post<LogSetResponse>(
      `/api/fitness/workouts/${encodeURIComponent(workoutId)}/sets`,
      body,
    );

    if (parsed.values.json) {
      writeJson(result, writers);
    } else {
      const rpeText = result.set.rpe !== null ? ` @ RPE ${result.set.rpe}` : "";
      writeLine(
        `Serie #${result.set.setNumber} registrata: ${result.set.weightKg} kg x ${result.set.reps}${rpeText}`,
        writers,
      );
    }
    return;
  }

  if (subcommand === "metrics") {
    const parsed = parseCommandArgs(rest, {
      group: { type: "string" },
      muscle: { type: "string" },
      exercise: { type: "string" },
      window: { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.gym!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const muscle = parsed.values.group ?? parsed.values.muscle;
    const windowDays = parseWindowDays(parsed.values.window);

    const api = await createCliApiClient({
      urlFlag: parsed.values.url,
      instance: parsed.values.instance,
      appId: "fitness",
      fetchImpl,
    });
    const result = await api.get<GymMetricsSummaryDto>("/api/fitness/metrics", {
      muscle,
      exerciseId: parsed.values.exercise,
      windowDays,
    });

    if (parsed.values.json) {
      writeJson(result, writers);
    } else {
      writeLine(
        `Finestra: ${result.windowDays}d | Esercizi: ${result.exercises.length} | Gruppi: ${result.muscleGroups.length}`,
        writers,
      );
    }
    return;
  }

  throw usageError(`Sottocomando gym sconosciuto: '${subcommand}'.`);
}
