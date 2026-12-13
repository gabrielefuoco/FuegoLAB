import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for etichetta, vp, touch in (("desk", {"width": 1280, "height": 900}, False), ("tel", {"width": 390, "height": 844}, True)):
            ctx = await b.new_context(viewport=vp, has_touch=touch, is_mobile=touch)
            pg = await ctx.new_page()
            errs = []
            pg.on("console", lambda m: errs.append(m.text[:100]) if m.type == "error" else None)
            await pg.goto("http://localhost:5173/login", wait_until="networkidle")
            await pg.fill('input[type="email"]', "drill@fuegolab.local")
            await pg.fill('input[type="password"]', "drill-password-1234")
            await pg.click('button[type="submit"]')
            await pg.wait_for_timeout(2600)
            await pg.goto("http://localhost:5173/books", wait_until="networkidle")
            await pg.wait_for_timeout(1500)
            misure = await pg.evaluate("""() => {
              const out = {};
              const q = (sel) => document.querySelector(sel);
              const allegato = q('button[aria-label*="Allega"]');
              const invio = q('button[type="submit"]');
              const voce = q('button[aria-label*="vocale"], button[aria-label*="Messaggi vocali"]');
              const m = (e) => e ? Math.round(e.getBoundingClientRect().height) : null;
              return { allegato: m(allegato), invio: m(invio), voce: m(voce),
                       invioDisabled: invio?.disabled ?? null };
            }""")
            print(etichetta, misure, "errori:", errs[:1] if errs else "nessuno")
            await pg.screenshot(path=f".scratch/composer-{etichetta}.png")
            await ctx.close()
        await b.close()

asyncio.run(main())
