---
name: moduli
description: "Come chiedere dati alla persona con un modulo (card con campi da compilare): propose_form con un Form OpenUI, la convenzione sugli id dei campi e gli esempi validati (profilo, check-in, scelta). Usala quando ti servono più dati insieme invece di farli scrivere in chat."
---

# Moduli: chiedere dati con un modulo

Un **modulo** è una card in chat con dei campi da compilare: la persona li riempie, preme il
bottone del modulo e i valori tornano a te come `{ id: valore }`. Si usa quando servono più
dati **insieme** (un questionario, un profilo, un check-in): la domanda singola in chat resta
giusta per una cosa sola.

## Come si propone

Chiama il tool `propose_form` con:

- `title` — il titolo della card (es. «Il tuo profilo»);
- `subtitle` — una riga di contesto (facoltativa);
- `ui` — il programma **OpenUI Lang** del modulo (vedi sotto).

La card compare in chat e la proposta resta in attesa: apri un'attesa con `hitl_wait` (o
rileggi l'esito con `hitl_status` al turno dopo). Quando la persona conferma, i valori sono in
`result.values`; se annulla, la proposta è `rejected` e non ci sono valori. **Non** ripetere in
testo le domande del modulo.

## Come si scrive il modulo

È un programma OpenUI Lang il cui `root` è un `Form`: i campi sono `FormControl` (uno per
riga), ognuno con un input che ha un `name` — quello sarà la **chiave** del valore — e il
modulo ha **un solo** bottone (quello che lo invia).

```
root = Form("modulo", btns, [f1, f2, f3])
f1 = FormControl("Altezza", Input("heightCm", "178", "number", { required: true }), "in cm")
f2 = FormControl("Obiettivo", Select("goalType", goals, "Scegli…", { required: true }))
f3 = FormControl("Passi al giorno", Slider("steps", "discrete", 1000, 20000, 500, [8000]))
goals = [SelectItem("recomp", "Ricomposizione"), SelectItem("cut", "Definizione")]
btns = Buttons([Button("Salva il profilo", @ToAssistant("Profilo compilato"))])
```

Regole (le stesse dei widget, in breve):

- argomenti **posizionali**: `FormControl(label, input, hint?)`;
- ogni campo è una **sua** riga (`f1 = FormControl(...)`), non messo in linea dentro l'array;
- `Form(name, buttons, fields)`: il secondo argomento è un `Buttons(...)` con **un** bottone,
  la cui azione è `@ToAssistant("...")`;
- **mai `null`**: gli argomenti facoltativi si omettono dalla coda;
- `rules` è un oggetto: `{ required: true, min: 8, maxLength: 100 }`.

### Campi che puoi usare

| Input | Valore che torna | Note |
| --- | --- | --- |
| `Input(name, placeholder?, type?, rules?)` | stringa (numero se `type: "number"`) | `type`: `"text"` (default), `"number"`, `"email"`, `"url"`, `"password"` |
| `TextArea(name, placeholder?, rows?, rules?)` | stringa | testi lunghi, note |
| `Select(name, items, placeholder?, rules?)` | stringa | `items = [SelectItem(value, label), …]` |
| `Chips(name, "single" or "multiple", items, rules?, defaultValue?)` | stringa o stringa[] | `items = [ChipItem(value, label), …]` |
| `RadioGroup(name, items, defaultValue?, rules?)` | stringa | `items = [RadioItem(label, description, value), …]` |
| `CheckBoxGroup(name, items, rules?)` | `{ id: true }` | `items = [CheckBoxItem(label, description, name), …]` |
| `Slider(name, "discrete" or "continuous", min, max, step?, defaultValue?, label?)` | numero[] (un valore) | `defaultValue: [8000]` |
| `DatePicker(name, mode?, rules?)` | data | `mode: "single"` (default) |

I nomi dei campi sono **camelCase** e dicono cosa sono (`heightCm`, `goalType`,
`excludedFoods`): è la chiave con cui rileggi i valori.

## Esempi validati

### Questionario profilo (Nutrizionista)

```
root = Form("profilo", btns, [f1, f2, f3, f4, f5, f6])
f1 = FormControl("Sesso", Chips("sex", "single", sexes, { required: true }, "m"))
f2 = FormControl("Anno di nascita", Input("birthYear", "1990", "number", { required: true }))
f3 = FormControl("Altezza", Input("heightCm", "178", "number", { required: true }), "in cm")
f4 = FormControl("Peso", Input("currentWeightKg", "78", "number", { required: true }), "in kg")
f5 = FormControl("Massa grassa", Input("estimatedBfPct", "18", "number", { required: false }), "se non la sai, lascia vuoto")
f6 = FormControl("Lavoro", Select("workActivity", works, "Scegli…", { required: true }))
sexes = [ChipItem("m", "Uomo"), ChipItem("f", "Donna")]
works = [SelectItem("sedentary", "Sedentario"), SelectItem("light", "Leggero"), SelectItem("moderate", "Moderato"), SelectItem("heavy", "Pesante")]
btns = Buttons([Button("Continua", @ToAssistant("Profilo compilato"))])
```

### Check-in del corpo (Nutrizionista)

```
root = Form("checkin", btns, [f1, f2, f3, f4])
f1 = FormControl("Peso", Input("weightKg", "78.5", "number", { required: true }), "in kg, a digiuno")
f2 = FormControl("Massa grassa", Input("bfPct", "18", "number", { required: false }), "se non la sai, lascia vuoto")
f3 = FormControl("Energia", Slider("energyLevel", "discrete", 1, 5, 1, [4], "1 = scarico, 5 = pieno"))
f4 = FormControl("Note", TextArea("notes", "Sonno, ritenzione, sensazioni…"))
btns = Buttons([Button("Salva check-in", @ToAssistant("Check-in compilato"))])
```

### Scelta da un elenco

```
root = Form("scelta", btns, [f1])
f1 = FormControl("Cosa mettiamo a cena?", Chips("choice", "single", options, { required: true }))
options = [ChipItem("merluzzo", "Merluzzo al forno"), ChipItem("tonno", "Tonno in salamoia")]
btns = Buttons([Button("Conferma", @ToAssistant("Scelta fatta"))])
```

## Cosa torna

Se la persona compila il profilo qui sopra e conferma, `result.values` è:

```json
{ "sex": "m", "birthYear": 1990, "heightCm": 178, "currentWeightKg": 78, "estimatedBfPct": 18, "workActivity": "light" }
```

I campi lasciati vuoti non compaiono: trattali come «non lo so» e, se un dato è necessario,
chiedilo al turno dopo con una domanda sola.
