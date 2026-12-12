import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.tap('button[type="submit"]')
        await pg.wait_for_timeout(3000)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1500)
        await pg.screenshot(path=".scratch/ui-touch.png")
        misure = await pg.evaluate("""() => {
          const coarse = matchMedia('(pointer: coarse)').matches;
          const b = [...document.querySelectorAll('button')].slice(0, 8).map(e => {
            const r = e.getBoundingClientRect();
            return (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 18) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height);
          });
          return { coarse, b };
        }""")
        print("pointer coarse:", misure["coarse"])
        for m in misure["b"]:
            print("  ", m)
        await b.close()

asyncio.run(main())
