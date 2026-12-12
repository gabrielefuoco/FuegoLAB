# Grafici cartesiani: barre, linee, aree

Charts take **labels + Series**, never columns: `BarChart(["2025", "2026"], [Series("Letti", [3, 6])])`. `Col` belongs to tables only. The third argument of every chart is `variant` (only `"grouped"` or `"stacked"`), then `xLabel`, `yLabel`, `height` — never a title: a chart has no title slot, put it in `CardHeader`.

BarChart(labels: string[], series: Series[], variant?: "grouped" | "stacked", xLabel?: string, yLabel?: string, height?: number) — Vertical bars; use for comparing values across categories with one or more series
LineChart(labels: string[], series: Series[], variant?: "linear" | "natural" | "step", xLabel?: string, yLabel?: string, height?: number) — Lines over categories; use for trends and continuous data over time
AreaChart(labels: string[], series: Series[], variant?: "linear" | "natural" | "step", xLabel?: string, yLabel?: string, height?: number) — Filled area under lines; use for cumulative totals or volume trends over time
HorizontalBarChart(labels: string[], series: Series[], variant?: "grouped" | "stacked", xLabel?: string, yLabel?: string) — Horizontal bars; prefer when category labels are long or for ranked lists
RadarChart(labels: string[], series: Series[]) — Spider/web chart; use for comparing multiple variables across one or more entities
Series(category: string, values: number[]) — One data series; use null for a missing value
