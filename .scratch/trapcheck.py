import asyncio
from playwright.async_api import async_playwright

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
        await pg.wait_for_timeout(1500)

        # apre la cronologia dal suo bottone
        bottone = pg.locator("button[aria-label*='ronologia']").first
        await bottone.click()
        await pg.wait_for_timeout(900)
        dentro = await pg.evaluate("""() => {
          const dlg = document.querySelector('[role=dialog]');
          return { dentro: dlg?.contains(document.activeElement), tag: document.activeElement?.tagName };
        }""")
        print("focus all'apertura:", dentro)

        # 12 Tab: deve restare dentro
        fuori = []
        for _ in range(12):
            await pg.keyboard.press("Tab")
            r = await pg.evaluate("""() => {
              const dlg = document.querySelector('[role=dialog]');
              return { dentro: !!dlg?.contains(document.activeElement), chi: (document.activeElement?.textContent || document.activeElement?.tagName || '').trim().slice(0,18) };
            }""")
            if not r["dentro"]:
                fuori.append(r["chi"])
        print("uscite dal drawer in 12 Tab:", fuori if fuori else "nessuna")

        # Escape chiude e restituisce il focus
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(700)
        dopo = await pg.evaluate("""() => {
          const el = document.activeElement;
          return { aperto: !!document.querySelector('[role=dialog]'), label: el?.getAttribute('aria-label'), tag: el?.tagName };
        }""")
        print("dopo Escape:", dopo)
        await b.close()

asyncio.run(main())
