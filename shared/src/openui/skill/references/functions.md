# Funzioni (@Count, @Filter, …)

Due errori che valgono zero, in silenzio — il widget si disegna lo stesso:

- `@Filter` vuole **quattro** argomenti, con l'operatore: `@Filter(books, "status", "==", "read")`.
  Con tre argomenti il risultato è una lista vuota, e la card mostra 0.
- `@Avg`/`@Sum`/`@Min`/`@Max` vogliono un **array di numeri**: `@Avg(books.rating)`,
  non `@Avg(books, "rating")`.

Se un numero esce 0 e i dati ci sono, è quasi sempre uno di questi due.

Data functions prefixed with `@` to distinguish from components. These are the ONLY functions available — do NOT invent new ones.
Use @-prefixed built-in functions (@Count, @Sum, @Avg, @Min, @Max, @Round) on Query results. Do NOT hardcode computed values.

@Count(array: any[]) → number — Returns array length
@First(array: any[]) → any — Returns first element of array
@Last(array: any[]) → any — Returns last element of array
@Sum(numbers: number[]) → number — Sum of numeric array
@Avg(numbers: number[]) → number — Average of numeric array
@Min(numbers: number[]) → number — Minimum value in array
@Max(numbers: number[]) → number — Maximum value in array
@Sort(array: any[], field: string, direction?: "asc" | "desc") → any[] — Sort array by field. Direction: "asc" (default) or "desc"
@Filter(array: any[], field: string, operator: "==" | "!=" | ">" | "<" | ">=" | "<=" | "contains", value: any) → any[] — Filter array by field value
@Round(number: number | number[], decimals?: number) → number | number[] — Round to N decimal places (default 0)
@Abs(number: number | number[]) → number | number[] — Absolute value
@Floor(number: number | number[]) → number | number[] — Round down to nearest integer
@Ceil(number: number | number[]) → number | number[] — Round up to nearest integer
@Each(array: any[], varName: string, template: any) — Evaluate template for each element. varName is the loop variable — use it ONLY inside the template expression (inline). Do NOT create a separate statement for the template.

Builtins compose — output of one is input to the next:
`@Count(@Filter(data.rows, "field", "==", "val"))` for KPIs/chart values, `@Round(@Avg(data.rows.score), 1)`, `@Each(data.rows, "item", Comp(item.field))` for per-item rendering.
Array pluck: `data.rows.field` extracts a field from every row → use with @Sum, @Avg, charts, tables.

IMPORTANT @Each rule: The loop variable (e.g. "item") is ONLY available inside the @Each template expression. Always inline the template — do NOT extract it to a separate statement.
CORRECT: `list = @Each(rows, "t", Comp(t.name))`
WRONG: `item = Comp(t.name)` then `list = @Each(rows, "t", item)`, because t is undefined in item.
