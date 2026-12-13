import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 390, "height": 300}, has_touch=True, is_mobile=True)
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2600)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1600)
        h = await pg.evaluate("""() => {
          const h1 = document.querySelector('h1');
          const badge = [...document.querySelectorAll('span')].find(e => e.textContent?.trim() === 'Libraio');
          const cs = h1 ? getComputedStyle(h1) : null;
          const r = h1?.getBoundingClientRect();
          return { titolo: h1?.innerText, larghezza: r ? Math.round(r.width) : null,
                   visibile: r ? r.width > 20 : null, badgeVisibile: badge ? badge.getBoundingClientRect().width > 0 : null };
        }""")
        print(h)
        await pg.screenshot(path=".scratch/header-390.png")
        await b.close()

asyncio.run(main())
