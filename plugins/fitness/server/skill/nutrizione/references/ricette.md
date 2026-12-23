# Ricette e composizione degli slot

## Come si compone uno slot (esempio: pranzo ~600 kcal, P 45 g)

- 1 fonte proteica (150–200 g di pollo, pesce, legumi, uova) — il motore dà i grammi;
- 1 fonte di carboidrati (80–100 g di pasta/riso/pane, o patate);
- verdure di stagione (150–250 g) + 10 g di olio a crudo;
- frutta se lo slot lo consente.

Preferisci alimenti **di stagione** (`inSeasonNow: true` nei risultati di `diet_search_foods`)
e ingredienti comuni italiani; massimo 6–7 ingredienti per ricetta.

## Come si scrive (diet_propose_recipe)

1. Cerca gli ingredienti con `diet_search_foods` (nome, locale; `barcode` per i confezionati).
2. Passa `ingredients: [{ foodId, grams, scalable }]` a `diet_calculate_recipe` con
   `targetKcal`: il motore riscala gli ingredienti `scalable` a **porzioni tonde** (5/10 g) e
   restituisce i macro esatti.
3. Proponi con `diet_propose_recipe` usando i macro **restituiti dal motore**, non rifatti a
   mano: `name`, `mealSlot`, `ingredients` (con `foodId`), `instructions`, `prepMinutes`,
   `totalKcal`, `proteinG`, `carbsG`, `fatG`, `tags`.

## Porzioni

Mai «73,4 g di pasta»: il motore arrotonda a multipli di 5/10 g. Se l'utente chiede «una
porzione più grande», cambia `targetKcal` (o le grammi `scalable`) e richiama il calcolo.
