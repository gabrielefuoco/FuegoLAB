# Contesto

Repo: `C:\Users\gabri\APP\multipiagent` — piattaforma multi-agente self-hosted (FuegoLAB).
Frontend: `web/` (React + Vite + Tailwind v4 + token CSS in `web/src/core/theme/tokens.css`).
Le app (`plugins/books` = Libri, `plugins/fitness` = Fitness, `web/src/core/layout/FilePage` = File)
sono superfici **pari** alla chat.
HEAD: `78ecd85`.

## Regola numero uno: SOLO ANALISI

**Non modificare nessun file del repo.** Niente edit, niente `git add`, niente commit, niente
"quick fix", anche se il difetto è di una riga: se è di una riga, scrivilo nel piano.
Puoi creare SOLO file in `.scratch/analisi/` e nelle **tue** cartelle `.scratch/slave-<nome>/`
(script e screenshot). Chi esegue è un altro agente.

## Serve la skill impeccable

Attiva la skill: `C:\Users\gabri\.pi\agent\skills\impeccable\SKILL.md`.
- una volta: `C:\Users\gabri\.pi\agent\skills\impeccable\scripts\impeccable.cmd context --target web/src/core/layout/AppWorkspace.tsx`
- leggi **prima** di giudicare: `C:\Users\gabri\.pi\agent\skills\impeccable\reference\craft-floor.md`
- carica solo il playbook che ti serve: `reference/layout.md`, `reference/typeset.md`,
  `reference/critique.md`, `reference/critique-rubric.md`, `reference/adapt.md`.
Non riscrivere il design: cerca **incongruenze e divergenze**, non gusti personali.
Ogni finding deve avere una prova misurabile.

## Come si guarda (misurare, non dedurre)

I server sono **già** in esecuzione: Vite su `http://localhost:5173`, API su `http://localhost:3000`.
NON avviarli, non fermarli, non cambiare porte. NON toccare il DB in `data/app.db`.
Login di prova: `drill@fuegolab.local` / `drill-password-1234` (26+ libri).
Playwright è installato per Python: usa **`py -3`** (il comando `python` NON è nel PATH).

Scheletro di script (salvalo in `.scratch/slave-<nome>/`):

```python
import asyncio
from playwright.async_api import async_playwright
AT = "http://localhost:5173"

async def login(pg):
    await pg.goto(AT + "/login", wait_until="networkidle")
    await pg.fill('input[type="email"]', "drill@fuegolab.local")
    await pg.fill('input[type="password"]', "drill-password-1234")
    await pg.click('button[type="submit"]')
    await pg.wait_for_timeout(2600)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1360, "height": 880})
        pg = await ctx.new_page()
        await login(pg)
        await pg.goto(AT + "/books", wait_until="networkidle")
        await pg.wait_for_timeout(1800)
        # misure: pg.evaluate("() => ({...})"), screenshot: pg.screenshot(path="...")
        await b.close()

asyncio.run(main())
```

Viste da coprire **sempre**: `1360x880`, `1024x800`, `768x900`, `390x844`
(`is_mobile=True, has_touch=True` per il telefono). Tema chiaro **e** scuro
(`localStorage.setItem('fuegolab:theme-mode','dark')` prima del `goto`).
App da guardare: `/books` (un agente) e `/fitness` (tre agenti: coach, dietista, + ).
Prefissa i nomi dei file con il tuo nome per non pestare gli altri slave.

## Cosa consegnare

Un report `.scratch/analisi/<area>.md` con:

1. **Tabella delle divergenze** — `elemento | dove (file:riga) | misurato | atteso | perché è un difetto`.
   Numeri veri (`getBoundingClientRect`, `getComputedStyle`, colori, px), non impressioni.
2. **Gravi** (rompono l'esperienza) separati dai **leggeri** (incoerenza).
3. **Piano d'esecuzione preciso**: passi ordinati; per ognuno i file da toccare, **la regola unica
   che si stabilisce**, come si verifica (test o misura), il rischio. Deve essere eseguibile da un
   altro agente senza rileggere tutto.
4. **Regole proposte per `DESIGN.md`**: frasi brevi, normative, verificabili.

Scrivi il file di report, poi chiama `slaves done` con **una riga** di sintesi
(non incollare il report nel body).
