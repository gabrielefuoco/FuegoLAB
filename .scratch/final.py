import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1280, "height": 950})
        pg = await ctx.new_page()
        errs = []
        pg.on("console", lambda m: errs.append(m.text[:120]) if m.type == "error" else None)
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2600)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1400)

        # 1. pannello libreria + header (icone convertite)
        await pg.locator("button").filter(has_text="Libreria").first.click()
        await pg.wait_for_timeout(1500)
        await pg.screenshot(path=".scratch/f1-pannello.png")
        # 2. selettore agente (ListRow) — nuova conversazione
        await pg.locator("button[aria-label*='uova']").first.click()
        await pg.wait_for_timeout(1500)
        await pg.screenshot(path=".scratch/f2-agente.png")
        # 3. cronologia (focus trap)
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(600)
        await pg.locator("button[aria-label*='ronologia']").first.click()
        await pg.wait_for_timeout(1200)
        await pg.screenshot(path=".scratch/f3-cronologia.png")
        misure = await pg.evaluate("""() => {
          const d = document.querySelector('[role=dialog][aria-label]:not([aria-label*="OpenUI"])');
          return { dentro: !!d?.contains(document.activeElement) };
        }""")
        print("cronologia focus dentro:", misure["dentro"])
        print("errori console:", errs[:3] if errs else "nessuno")
        await b.close()

asyncio.run(main())
