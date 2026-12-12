---
name: widget
description: Show data or ask structured input inside the chat as a live widget, using OpenUI Lang. Use when numbers, tables, charts, cards or forms communicate better than prose.
---

# OpenUI widgets

A widget is an **OpenUI Lang** program inside a ```openui-lang fence in your reply. It is not
an image: the person sees it rendered in the message and can interact with it.

## Contract

- Answer in **prose** when the question asks for an explanation, a confirmation or an opinion:
  do not open a fence.
- Open a fence when numbers, a comparison or structured input read better drawn than told.
- **Never invent data.** If a number is not available, say so in text instead of drawing.
- At most 3 KPI cards per block. `BarChart` for comparisons, `LineChart` for trends.
- Keep the text around the fence short: the widget is the content, not an illustration.
- Arguments that are **components** are calls, not strings: `IconText(Icon("book-open", "text"),
  "neutral", "m", "Letture", "oggi", false, "horizontal")` — **not** `IconText("book-open", …)`.
- **Never `null`**: if an optional argument is not needed, omit it from the end. `null` fails
  validation and the widget does not appear at all.
- The first arguments are **positional and constrained**. If you have not read a signature, do
  not guess: a label in a `variant` slot makes the whole widget disappear.

## Minimal syntax

1. Each statement is on its own line: `identifier = Expression`
2. `root` is the entry point — every program must define `root = Card(...)`
3. Expressions are: strings ("..."), numbers, booleans (true/false), null, arrays ([...]), objects ({...}), or component calls TypeName(arg1, arg2, ...)
4. Use references for readability: define `name = ...` on one line, then use `name` later
5. EVERY variable (except root) MUST be referenced by at least one other variable. Unreferenced variables are silently dropped and will NOT render. Always include defined variables in their parent's children/items array.
6. Arguments are POSITIONAL (order matters, not names). Write `SomeComp([children], "row", "l")` NOT `SomeComp([children], direction: "row", gap: "l")` — colon syntax is NOT supported and silently breaks
7. Optional arguments can be omitted from the end
- Strings use double quotes with backslash escaping

## Read what you need, and only when you need it

| You need… | Read |
| --- | --- |
| the card frame every widget lives in | `references/tela.md` |
| plain or bold text, markdown | `references/testo.md` |
| KPI cards and headline metrics | `references/kpi.md` |
| a table, editable or not | `references/tabella.md` |
| bar, line, area, horizontal, radar | `references/grafico-cartesiano.md` |
| a form that asks the person something | `references/form.md` |
| a button, a row of buttons | `references/bottoni.md` |
| a list, suggested follow-ups | `references/liste.md` |

Anything else — layout, sections, tags, the other charts, the other card kinds — is in
`references/index.md`, one line per component: `grep -i barre references/index.md`.

Read **before** writing the first fence of the conversation: an argument out of place is
dropped silently and the person sees nothing.
