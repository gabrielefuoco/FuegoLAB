import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MealSlot, RecipeDto } from "@fuegolab/shared/fitness";
import { useApiErrorToast } from "@/core/http/useApiErrorToast";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  ResponsiveSheet,
  useToast,
} from "@/core/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/core/ui/shadcn/table";
import {
  deleteRecipe,
  fetchRecipes,
  logNutritionMeal,
  useFitnessKeys,
} from "../fitnessApi";
import { MEAL_SLOT_LABELS, PLAN_MEAL_SLOTS, todayIso } from "../fitnessUtils";

/**
 * La sezione **Ricette** del pannello Nutrizione: le ricette calcolate dal motore, il filtro
 * per pasto, il foglio con ingredienti e preparazione, «Logga» e l'eliminazione.
 */
export function RicetteView() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const keys = useFitnessKeys();
  const handleApiError = useApiErrorToast();

  const [recipeSlotFilter, setRecipeSlotFilter] = useState<MealSlot | "all">(
    "all",
  );
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeDto | null>(null);

  const { data: recipes = [] } = useQuery<RecipeDto[]>({
    queryKey: keys.recipes,
    queryFn: fetchRecipes,
  });

  const filteredRecipes = useMemo(() => {
    if (recipeSlotFilter === "all") return recipes;
    return recipes.filter((r) => r.mealSlot === recipeSlotFilter);
  }, [recipes, recipeSlotFilter]);

  const invalidateDiet = () => {
    void queryClient.invalidateQueries({ queryKey: keys.nutritionState });
    void queryClient.invalidateQueries({ queryKey: keys.recipes });
  };

  const handleQuickLogRecipe = async (recipe: RecipeDto) => {
    try {
      await logNutritionMeal({
        date: todayIso(),
        mealSlot: recipe.mealSlot,
        recipeId: recipe.id,
        description: recipe.name,
        adherence: "on_plan",
        kcal: recipe.totalKcal,
        proteinG: recipe.proteinG,
        carbsG: recipe.carbsG,
        fatG: recipe.fatG,
      });
      invalidateDiet();
      setSelectedRecipe(null);
      showToast(
        t("fitnessDiet.recipeLoggedToast", { name: recipe.name }),
        "success",
      );
    } catch (err) {
      handleApiError(err, t("fitnessDiet.recipeLogError"));
    }
  };

  const handleDeleteRecipe = async (id: string) => {
    try {
      await deleteRecipe(id);
      setSelectedRecipe(null);
      invalidateDiet();
      showToast(t("fitnessDiet.recipeDeletedToast"), "info");
    } catch (err) {
      handleApiError(err, t("fitnessDiet.recipeDeleteError"));
    }
  };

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

        {filteredRecipes.length === 0 ? (
          <div className="px-6 py-12 text-center text-meta text-muted">
            {t("fitnessDiet.noRecipes")}
          </div>
        ) : (
          filteredRecipes.map((r) => (
            <div
              key={r.id}
              className="flex w-full items-center gap-3 border-b border-subtle px-4 py-3 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
            >
              <button
                type="button"
                onClick={() => setSelectedRecipe(r)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="truncate text-body font-medium text-primary">
                  {r.name}
                </div>
                <div className="truncate text-meta text-secondary">
                  {MEAL_SLOT_LABELS[r.mealSlot]} · {Math.round(r.totalKcal)}{" "}
                  kcal · P {Math.round(r.proteinG)} C{" "}
                  {Math.round(r.carbsG)} G {Math.round(r.fatG)}
                </div>
              </button>
              <div className="shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleQuickLogRecipe(r)}
                >
                  {t("fitnessDiet.logRecipeBtn")}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Sheet dettaglio ricetta */}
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
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="danger"
                size="md"
                onClick={() => void handleDeleteRecipe(selectedRecipe.id)}
              >
                {t("fitnessDiet.deleteRecipeBtn")}
              </Button>
              <Button
                variant="primary"
                size="md"
                className="flex-1"
                onClick={() => void handleQuickLogRecipe(selectedRecipe)}
              >
                {t("fitnessDiet.logMealTodayBtn")}
              </Button>
            </div>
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
