import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for etichetta, vp, touch in (("desk", {"width": 1280, "height": 900}, False), ("tel", {"width": 390, "height": 844}, True)):
            ctx = await b.new_context(viewport=vp, has_touch=touch, is_mobile=touch)
            pg = await ctx.new_page()
            await pg.goto("http://localhost:5173/login", wait_until="networkidle")
            await pg.fill('input[type="email"]', "drill@fuegolab.local")
            await pg.fill('input[type="password"]', "drill-password-1234")
            await pg.click('button[type="submit"]')
            await pg.wait_for_timeout(2600)
            await pg.goto("http://localhost:5173/books", wait_until="networkidle")
            await pg.wait_for_timeout(1500)
            m = await pg.evaluate("""() => {
              const b = document.querySelector('button[aria-label*="ronologia"]');
              const r = b?.getBoundingClientRect();
              const dopo = b ? getComputedStyle(b, '::after') : null;
              const titolo = document.querySelector('h1')?.innerText;
              return { boxH: r ? Math.round(r.height) : null, boxW: r ? Math.round(r.width) : null,
                       afterInset: dopo?.inset, titolo };
            }""")
            print(etichetta, m)
            await pg.screenshot(path=f".scratch/composer-{etichetta}.png")
            await ctx.close()
        await b.close()

asyncio.run(main())
