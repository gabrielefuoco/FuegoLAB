import asyncio
from playwright.async_api import async_playwright

async def scatta(pg, nome):
    await pg.wait_for_timeout(1200)
    await pg.screenshot(path=f".scratch/{nome}.png")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for etichetta, vp in (("desk", {"width": 1280, "height": 900}), ("tel", {"width": 390, "height": 844})):
            ctx = await b.new_context(viewport=vp)
            pg = await ctx.new_page()
            await pg.goto("http://localhost:5173/login", wait_until="networkidle")
            await pg.fill('input[type="email"]', "drill@fuegolab.local")
            await pg.fill('input[type="password"]', "drill-password-1234")
            await pg.click('button[type="submit"]')
            await pg.wait_for_timeout(2800)
            await pg.goto("http://localhost:5173/books", wait_until="networkidle")
            await scatta(pg, f"ui-{etichetta}-chat")
            # pannello laterale (contiene chip/bottoni/lista)
            try:
                await pg.locator("button[aria-label*='rtefatt']").first.click()
                await pg.wait_for_timeout(1500)
                await scatta(pg, f"ui-{etichetta}-sheet")
            except Exception as e:
                print(etichetta, "sheet:", e)
            await ctx.close()
        await b.close()

asyncio.run(main())
