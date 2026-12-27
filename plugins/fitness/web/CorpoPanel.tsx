import { useQuery } from "@tanstack/react-query";
import type { BodyCheckinDto } from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { Chip, ListRow, QueryRetryState } from "@/core/ui";
import { SectionHeader } from "@/core/ui/SectionHeader";
import { useFitnessDraft } from "./fitnessDraftContext";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  fetchCheckins,
  fetchProfileCompleteness,
  useFitnessKeys,
  type ProfileCompletenessResponse,
} from "./fitnessApi";
import {
  formatShortDate,
  formatWeightKg,
  GOAL_TYPE_LABELS,
  WORK_ACTIVITY_LABELS,
} from "./fitnessUtils";
import { useActiveFitnessInstance } from "./useActiveFitnessInstance";

/**
 * La vista **Corpo** (mappa 12, ticket 230): profilo e check-in in lettura, la stessa
 * componente nei due pannelli — `Palestra` (perché il Coach legge il corpo) e `Nutrizione`
 * (perché il corpo è l'input del motore dieta). Qui non si scrive: il profilo e il
 * check-in si chiedono in chat (ticket 231/236).
 */
export function CorpoView() {
  const { instanceId, ready } = useActiveFitnessInstance();
  const keys = useFitnessKeys(instanceId);
  const openDraft = useFitnessDraft();
  const profileQuery = useQuery<ProfileCompletenessResponse>({
    queryKey: keys.profileCompleteness,
    queryFn: () => fetchProfileCompleteness(instanceId),
    enabled: ready,
  });
  const checkinsQuery = useQuery<BodyCheckinDto[]>({
    queryKey: keys.checkins,
    queryFn: () => fetchCheckins(undefined, instanceId),
    enabled: ready,
  });

  const loading = !ready || profileQuery.isLoading || checkinsQuery.isLoading;
  const failed = profileQuery.isError || checkinsQuery.isError;
  const unknown = t("fitnessCorpo.unknown");
  const profile = profileQuery.data?.profile ?? null;
  const tdee = profileQuery.data?.tdeeEstimate ?? null;

  const age =
    profile?.birthYear !== null && profile?.birthYear !== undefined
      ? new Date().getFullYear() - profile.birthYear
      : null;
  const tdeeKcal =
    tdee?.ok === true
      ? Math.round(tdee.tdeeKcal)
      : (profile?.estimatedTdeeKcal ?? null);
  const checkins = checkinsQuery.data ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div
            role="status"
            aria-label={t("fitnessCorpo.loading")}
            className="divide-y divide-subtle"
          >
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-4 w-24" />
                </div>
              ))}
            </div>
            {[0, 1].map((i) => (
              <div key={i} className="space-y-1.5 px-4 py-3">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            ))}
          </div>
        ) : failed ? (
          <QueryRetryState
            message={t("fitnessCorpo.loadError")}
            onRetry={() => {
              void profileQuery.refetch();
              void checkinsQuery.refetch();
            }}
          />
        ) : (
          <>
            <SectionHeader title={t("fitnessCorpo.profileTitle")} />
            {!profile ? (
              <p className="px-4 py-4 text-meta text-secondary">
                {t("fitnessCorpo.emptyProfile")}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4">
                  <Kv
                    label={t("fitnessCorpo.sex")}
                    value={
                      profile.sex === "f"
                        ? t("fitnessCorpo.sexFemale")
                        : t("fitnessCorpo.sexMale")
                    }
                  />
                  <Kv
                    label={t("fitnessCorpo.age")}
                    value={
                      age !== null
                        ? t("fitnessCorpo.ageValue", { count: age })
                        : unknown
                    }
                  />
                  <Kv
                    label={t("fitnessCorpo.height")}
                    value={
                      profile.heightCm !== null
                        ? t("fitnessCorpo.heightValue", {
                            cm: profile.heightCm,
                          })
                        : unknown
                    }
                  />
                  <Kv
                    label={t("fitnessCorpo.weight")}
                    value={
                      profile.currentWeightKg !== null
                        ? formatWeightKg(profile.currentWeightKg)
                        : unknown
                    }
                  />
                  <Kv
                    label={t("fitnessCorpo.bodyFat")}
                    value={
                      profile.estimatedBfPct !== null
                        ? t("fitnessCorpo.percentValue", {
                            value: profile.estimatedBfPct,
                          })
                        : unknown
                    }
                  />
                  <Kv
                    label={t("fitnessCorpo.goal")}
                    value={GOAL_TYPE_LABELS[profile.goalType]}
                  />
                  <Kv
                    label={t("fitnessCorpo.steps")}
                    value={String(profile.avgDailySteps)}
                  />
                  <Kv
                    label={t("fitnessCorpo.work")}
                    value={WORK_ACTIVITY_LABELS[profile.workActivity]}
                  />
                  <Kv
                    label={t("fitnessCorpo.workouts")}
                    value={t("fitnessCorpo.workoutsValue", {
                      count: profile.weeklyWorkouts,
                      minutes: profile.avgWorkoutMinutes,
                    })}
                  />
                  <Kv
                    label={t("fitnessCorpo.tdee")}
                    value={
                      tdeeKcal !== null
                        ? t("fitnessCorpo.tdeeValue", { kcal: tdeeKcal })
                        : unknown
                    }
                  />
                </div>
                {tdee?.ok === true && (
                  <div className="flex items-center justify-between border-t border-subtle px-4 py-2 text-meta">
                    <span className="text-muted">
                      {t("fitnessCorpo.formula")}
                    </span>
                    <span className="text-secondary">
                      {tdee.formula === "katch_mcardle"
                        ? t("fitnessDiet.formulaKatch")
                        : t("fitnessDiet.formulaMifflin")}
                    </span>
                  </div>
                )}
              </>
            )}

            <SectionHeader title={t("fitnessCorpo.checkinsTitle")} />
            {checkins.length === 0 ? (
              <p className="px-4 py-4 text-meta text-muted">
                {t("fitnessCorpo.noCheckins")}
              </p>
            ) : (
              checkins.map((ci) => (
                <ListRow
                  key={ci.id}
                  title={`${formatWeightKg(ci.weightKg)}${
                    ci.bfPct !== null
                      ? t("fitnessDiet.bfSuffix", { bf: ci.bfPct })
                      : ""
                  }${
                    ci.energyLevel !== null
                      ? ` · ${t("fitnessCorpo.energy", { level: ci.energyLevel })}`
                      : ""
                  }`}
                  subtitle={`${formatShortDate(ci.date)}${
                    ci.waistCm !== null
                      ? ` · ${t("fitnessCorpo.waist", { cm: ci.waistCm })}`
                      : ""
                  }${ci.notes ? ` · ${ci.notes}` : ""}`}
                />
              ))
            )}

            {/* In lettura: profilo e check-in si aggiornano in chat (ticket 231). */}
            <SectionHeader title={t("fitnessDiet.chatTitle")} />
            <div className="flex flex-wrap gap-1.5 px-4 py-3">
              <Chip
                onClick={() =>
                  openDraft(
                    t("fitnessDiet.updateProfilePrompt"),
                    "dietitian",
                  )
                }
              >
                {t("fitnessDiet.askUpdateProfile")}
              </Chip>
              <Chip
                onClick={() =>
                  openDraft(t("fitnessDiet.checkinPrompt"), "dietitian")
                }
              >
                {t("fitnessDiet.askCheckin")}
              </Chip>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Kv({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-micro font-semibold uppercase tracking-wider text-muted">
        {label}
      </div>
      <div className="mt-0.5 truncate text-body font-medium tabular-nums text-primary">
        {value}
      </div>
    </div>
  );
}
