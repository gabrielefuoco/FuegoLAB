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
        await pg.wait_for_timeout(1200)
        await pg.tap('button[aria-label*="rtefatt"]')
        await pg.wait_for_timeout(1500)
        info = await pg.evaluate("""() => {
          const out = [];
          for (const el of document.querySelectorAll('[role=dialog] button')) {
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            out.push({ t: (el.textContent||el.getAttribute('aria-label')||'').trim().slice(0,16),
                       tap: el.classList.contains('tap-target'),
                       h: Math.round(r.height), minH: cs.minHeight });
          }
          return out.slice(0, 6);
        }""")
        for i in info: print(i)
        await b.close()

asyncio.run(main())
