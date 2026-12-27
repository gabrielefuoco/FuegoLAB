import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MealSlot, RecipeDto } from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, ResponsiveSheet } from "@/core/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/core/ui/shadcn/table";
import { fetchRecipes, useFitnessKeys } from "../fitnessApi";
import { MEAL_SLOT_LABELS, PLAN_MEAL_SLOTS } from "../fitnessUtils";
import type { FitnessAgentId } from "../fitnessDraftContext";
import { useActiveFitnessInstance } from "../useActiveFitnessInstance";

export interface RicetteViewProps {
  onOpenChatDraft: (text: string, agentId: FitnessAgentId) => void;
}

/**
 * La sezione **Ricette** del pannello Nutrizione, in **lettura** (ticket 231): filtro per
 * pasto, elenco, foglio con ingredienti e preparazione. Registrare una ricetta o eliminarla
 * si chiede in chat («Chiedi di registrarla» lascia la frase pronta).
 */
export function RicetteView({ onOpenChatDraft }: RicetteViewProps) {
  const { instanceId, ready } = useActiveFitnessInstance();
  const keys = useFitnessKeys(instanceId);
  const [recipeSlotFilter, setRecipeSlotFilter] = useState<MealSlot | "all">(
    "all",
  );
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeDto | null>(null);

  const { data: recipes = [], isLoading } = useQuery<RecipeDto[]>({
    queryKey: keys.recipes,
    queryFn: () => fetchRecipes(instanceId),
    enabled: ready,
  });

  const filteredRecipes = useMemo(() => {
    if (recipeSlotFilter === "all") return recipes;
    return recipes.filter((r) => r.mealSlot === recipeSlotFilter);
  }, [recipes, recipeSlotFilter]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-wrap gap-1.5 border-b border-subtle px-4 py-3">
          <Chip
            size="sm"
            tone={recipeSlotFilter === "all" ? "accent" : "neutral"}
            aria-pressed={recipeSlotFilter === "all"}
            onClick={() => setRecipeSlotFilter("all")}
          >
            {t("fitnessDiet.allRecipes", { count: recipes.length })}
          </Chip>
          {PLAN_MEAL_SLOTS.map((slot) => (
            <Chip
              key={slot}
              size="sm"
              tone={recipeSlotFilter === slot ? "accent" : "neutral"}
              aria-pressed={recipeSlotFilter === slot}
              onClick={() => setRecipeSlotFilter(slot)}
            >
              {MEAL_SLOT_LABELS[slot]}
            </Chip>
          ))}
        </div>

        {!ready || isLoading ? null : filteredRecipes.length === 0 ? (
          <div className="px-6 py-12 text-center text-meta text-muted">
            {t("fitnessDiet.noRecipes")}
          </div>
        ) : (
          filteredRecipes.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedRecipe(r)}
              className="flex w-full items-center gap-3 border-b border-subtle px-4 py-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-body font-medium text-primary">
                  {r.name}
                </div>
                <div className="truncate text-meta text-secondary">
                  {MEAL_SLOT_LABELS[r.mealSlot]} · {Math.round(r.totalKcal)}{" "}
                  kcal · P {Math.round(r.proteinG)} C{" "}
                  {Math.round(r.carbsG)} G {Math.round(r.fatG)}
                </div>
              </div>
            </button>
          ))
        )}
      </div>

      {/* Sheet dettaglio ricetta: in lettura, con la frase pronta per registrarla */}
      <ResponsiveSheet
        open={selectedRecipe !== null}
        onClose={() => setSelectedRecipe(null)}
        title={selectedRecipe?.name ?? t("fitnessDiet.recipeFallbackTitle")}
        subtitle={
          selectedRecipe
            ? `${MEAL_SLOT_LABELS[selectedRecipe.mealSlot]} · ${selectedRecipe.prepMinutes} min`
            : undefined
        }
        footer={
          selectedRecipe ? (
            <Button
              variant="soft"
              size="md"
              fullWidth
              onClick={() => {
                onOpenChatDraft(
                  t("fitnessDiet.registerRecipePrompt", {
                    name: selectedRecipe.name,
                  }),
                  "dietitian",
                );
                setSelectedRecipe(null);
              }}
            >
              {t("fitnessDiet.askRegisterRecipe")}
            </Button>
          ) : undefined
        }
      >
        {selectedRecipe && (
          <div className="space-y-4 text-meta">
            <div className="flex items-center justify-between border-b border-subtle pb-3 tabular-nums">
              <span className="font-semibold text-primary">
                {Math.round(selectedRecipe.totalKcal)} kcal
              </span>
              <span className="text-secondary">
                P {Math.round(selectedRecipe.proteinG)}g · C{" "}
                {Math.round(selectedRecipe.carbsG)}g · G{" "}
                {Math.round(selectedRecipe.fatG)}g
              </span>
            </div>

            <Table
              aria-label={t("fitnessDiet.ingredientsAria", {
                name: selectedRecipe.name,
              })}
            >
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("fitnessDiet.ingredientCol")}</TableHead>
                  <TableHead className="text-right">
                    {t("fitnessDiet.quantityCol")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {selectedRecipe.ingredients.map((ing, i) => (
                  <TableRow key={`${ing.foodId}-${i}`}>
                    <TableCell>{ing.name}</TableCell>
                    <TableCell className="text-right tabular-nums text-secondary">
                      {ing.grams} g
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {selectedRecipe.instructions && (
              <div className="border-t border-subtle pt-3">
                <p className="mb-1 font-medium text-muted">
                  {t("fitnessDiet.prepTitle")}
                </p>
                <p className="whitespace-pre-wrap text-secondary">
                  {selectedRecipe.instructions}
                </p>
              </div>
            )}
          </div>
        )}
      </ResponsiveSheet>
    </div>
  );
}
