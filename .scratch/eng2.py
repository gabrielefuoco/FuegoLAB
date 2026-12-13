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
        await pg.wait_for_timeout(2500)
        bottoni = await pg.evaluate("""() => [...document.querySelectorAll('button')].map(b => (b.textContent||'').trim().slice(0,18)).filter(Boolean).slice(0,20)""")
        print("bottoni:", bottoni)
        aree = await pg.evaluate("""() => [...document.querySelectorAll('textarea, [contenteditable]')].map(e => e.tagName + ':' + (e.className||'').slice(0,30))""")
        print("editor:", aree)
        await pg.screenshot(path=".scratch/devpage.png")
        await b.close()

asyncio.run(main())
