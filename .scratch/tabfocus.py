import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1280, "height": 950})
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2600)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1500)
        await pg.locator("button").filter(has_text="Libreria").first.click()
        await pg.wait_for_timeout(1500)
        # porta il focus sulla ricerca con la tastiera e fotografa
        await pg.evaluate("() => document.querySelector('input[type=text]')?.focus()")
        await pg.keyboard.press("Tab")
        await pg.keyboard.press("Shift+Tab")
        await pg.wait_for_timeout(400)
        stile = await pg.evaluate("""() => {
          const el = document.querySelector('input[type=text]');
          const cs = getComputedStyle(el);
          return { boxShadow: cs.boxShadow.slice(0, 60), outline: cs.outlineStyle };
        }""")
        print("campo in focus:", stile)
        await pg.screenshot(path=".scratch/focus-campo.png")
        await b.close()

asyncio.run(main())
