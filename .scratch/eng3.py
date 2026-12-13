import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1400, "height": 1000})
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2500)
        await pg.goto("http://localhost:5173/__dev/widgets", wait_until="networkidle")
        await pg.wait_for_timeout(2200)
        # i due preset fatti da noi: "Form + azione" e "Liste e sezioni"
        for preset in ["Form + azione", "Liste e sezioni", "Card ricche"]:
            await pg.locator("button", has_text=preset).first.click()
            await pg.wait_for_timeout(1600)
            testo = await pg.evaluate("() => document.body.innerText")
            trovate = [w for w in ["Show more", "Show less", "Submit", "Cancel", "Related Queries", "Load more", "View all", "Save Changes"] if w in testo]
            print(f"{preset:20} → {trovate if trovate else 'nessuna stringa inglese'}")
        await pg.screenshot(path=".scratch/eng-presets.png")
        await b.close()

asyncio.run(main())
