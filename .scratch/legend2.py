import asyncio
from playwright.async_api import async_playwright

SPEC = """root = Card([h, ch])
h = CardHeader("Molte serie", "otto")
ch = BarChart(lbl, [s1, s2, s3, s4, s5, s6, s7, s8], "grouped")
lbl = ["A", "B"]
s1 = Series("uno", [1, 2])
s2 = Series("due", [2, 3])
s3 = Series("tre", [3, 4])
s4 = Series("quattro", [4, 5])
s5 = Series("cinque", [5, 6])
s6 = Series("sei", [6, 7])
s7 = Series("sette", [7, 8])
s8 = Series("otto", [8, 9])
"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1500, "height": 1100})
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2500)
        await pg.goto("http://localhost:5173/__dev/widgets", wait_until="networkidle")
        await pg.wait_for_timeout(2200)
        ta = pg.locator("textarea").first
        await ta.click()
        await ta.press("Control+a")
        await ta.fill(SPEC)
        await pg.wait_for_timeout(500)
        # il pannello devtools può coprire il bottone: lo clicco via JS
        await pg.evaluate("""() => {
          const b = [...document.querySelectorAll('button')].find(x => (x.textContent||'').trim() === 'Render');
          b?.click();
        }""")
        await pg.wait_for_timeout(2500)
        testo = await pg.evaluate("() => document.querySelector('body')?.innerText || ''")
        print("Show more:", "Show more" in testo, "| Show less:", "Show less" in testo)
        await pg.screenshot(path=".scratch/legend.png")
        await b.close()

asyncio.run(main())
