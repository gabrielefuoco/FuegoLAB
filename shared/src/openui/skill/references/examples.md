# Esempi che funzionano

## Tabella

```openui-lang
root = Card([head, tbl])
head = CardHeader("Da leggere", "3 volumi")
tbl = Table([Col("Libro", titoli), Col("Pagine", pagine)])
titoli = ["Le città invisibili", "Il nome della rosa"]
pagine = [176, 512]
```

## KPI e grafico

```openui-lang
root = Card([head, kpis, chart])
head = CardHeader("Lettura", "Ultimi 3 mesi")
kpis = OverviewCardBlock([k1], "grid", true)
k1 = OverviewCardItem("pages", k1top, k1metric)
k1top = IconText(k1icon, "neutral", "m", "Pagine", "ultimi 3 mesi", false, "horizontal")
k1icon = Icon("book-open", "text")
k1metric = MetricIndicatorInline("4.312", "pagine", { direction: "up", value: 12 })
chart = BarChart(labels, [s1], "grouped")
labels = ["Gen", "Feb", "Mar"]
s1 = Series("Pagine", [320, 410, 280])
```
