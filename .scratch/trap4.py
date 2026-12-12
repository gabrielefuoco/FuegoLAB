import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1280, "height": 900})
        pg = await ctx.new_page()
        pg.on("console", lambda m: print("C", m.type, m.text[:120]) if m.type == "error" else None)
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2600)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1400)
        await pg.locator("button[aria-label*='ronologia']").first.click()
        await pg.wait_for_timeout(800)
        prima = await pg.evaluate("() => [...document.querySelectorAll('[role=dialog]')].map(d => d.getAttribute('aria-label'))")
        print("dialoghi aperti:", prima)
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(800)
        dopo = await pg.evaluate("() => [...document.querySelectorAll('[role=dialog]')].map(d => d.getAttribute('aria-label'))")
        print("dopo Escape:", dopo)
        await b.close()

asyncio.run(main())
