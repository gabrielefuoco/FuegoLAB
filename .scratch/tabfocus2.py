import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1280, "height": 950})
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2600)
        await pg.goto("http://localhost:5173/books", wait_until="networkidle")
        await pg.wait_for_timeout(1200)
        await pg.locator("button").filter(has_text="Libreria").first.click()
        await pg.wait_for_timeout(1400)
        # apre la scheda di un libro (dove ho cambiato i campi)
        await pg.locator("text=Fondazione").first.click()
        await pg.wait_for_timeout(1400)
        await pg.screenshot(path=".scratch/scheda-libro.png")
        # cerca il campo con l'anello
        info = await pg.evaluate("""() => {
          const campi = [...document.querySelectorAll('input,textarea,select')].filter(e => e.getBoundingClientRect().width > 40);
          const c = campi.find(e => e.className.includes('focus-visible:ring-2'));
          if (!c) return { trovato: false, quanti: campi.length };
          c.focus();
          const cs = getComputedStyle(c);
          return { trovato: true, cls: c.className.slice(0,80), shadow: cs.boxShadow.slice(0,40) };
        }""")
        print(info)
        await b.close()

asyncio.run(main())
