import asyncio
from playwright.async_api import async_playwright

async def verifica(pg, apri, nome):
    await apri()
    await pg.wait_for_timeout(900)
    info = await pg.evaluate("""() => {
      const d = document.querySelector('[role=dialog][aria-label]:not([aria-label*="OpenUI"])');
      return { aperto: !!d, dentro: !!d?.contains(document.activeElement) };
    }""")
    fuori = 0
    for _ in range(10):
        await pg.keyboard.press("Tab")
        r = await pg.evaluate("""() => {
          const d = document.querySelector('[role=dialog][aria-label]:not([aria-label*="OpenUI"])');
          return !!d?.contains(document.activeElement);
        }""")
        if not r: fuori += 1
    await pg.keyboard.press("Escape")
    await pg.wait_for_timeout(700)
    chiuso = await pg.evaluate("""() => !document.querySelector('[role=dialog][aria-label]:not([aria-label*="OpenUI"])')""")
    torna = await pg.evaluate("""() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName""")
    print(f"{nome:12} aperto={info['aperto']} focus-dentro={info['dentro']} uscite={fuori} esc-chiude={chiuso} focus-ritorna={torna}")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1280, "height": 900})
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2600)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1400)
        await verifica(pg, lambda: pg.locator("button[aria-label*='ronologia']").first.click(), "cronologia")
        await verifica(pg, lambda: pg.locator("button[aria-label*='rtefatt']").first.click(), "artefatti")
        await b.close()

asyncio.run(main())
