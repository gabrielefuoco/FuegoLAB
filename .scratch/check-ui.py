import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1280, "height": 900})
        pg = await ctx.new_page()
        errs = []
        pg.on("console", lambda m: errs.append(m.text[:100]) if m.type == "error" else None)
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2600)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1400)
        # pannello File (dove ho cambiato i bottoni)
        await pg.locator("button[aria-label*=\"File dell\"]").first.click()
        await pg.wait_for_timeout(1600)
        await pg.screenshot(path=".scratch/files-sheet.png")
        # pannello Istruzioni (skills)
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(500)
        await pg.locator("button[aria-label*=\"Istruzioni\"]").first.click()
        await pg.wait_for_timeout(1600)
        await pg.screenshot(path=".scratch/skills-sheet.png")
        print("errori console:", errs[:3] if errs else "nessuno")
        await b.close()

asyncio.run(main())
