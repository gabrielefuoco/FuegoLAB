import asyncio
from playwright.async_api import async_playwright

SPEC = """root = Card([h, form, lista, tabs_])
h = CardHeader("Prova", "componenti con microcopy")
form = Form("newsletter", [campo], [btn])
campo = FormControl("email", "Email", Input("Email", "mario@esempio.it"), true)
btn = SubmitButton("Iscrivimi")
lista = ListBlock([Liste([li1, li2, li3, li4, li5, li6, li7])])
li1 = ListItem(Text("text", "uno"), null)
li2 = ListItem(Text("text", "due"), null)
li3 = ListItem(Text("text", "tre"), null)
li4 = ListItem(Text("text", "quattro"), null)
li5 = ListItem(Text("text", "cinque"), null)
li6 = ListItem(Text("text", "sei"), null)
li7 = ListItem(Text("text", "sette"), null)
tabs_ = SectionBlock(Text("text", "sezione"), true)
"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1280, "height": 1000})
        pg = await ctx.new_page()
        await pg.goto("http://localhost:5173/login", wait_until="networkidle")
        await pg.fill('input[type="email"]', "drill@fuegolab.local")
        await pg.fill('input[type="password"]', "drill-password-1234")
        await pg.click('button[type="submit"]')
        await pg.wait_for_timeout(2500)
        await pg.goto("http://localhost:5173/__dev/widgets", wait_until="networkidle")
        await pg.wait_for_timeout(2000)
        print("textarea:", await pg.locator("textarea").count())
        await pg.locator("textarea").first.fill(SPEC)
        await pg.wait_for_timeout(500)
        bottone = pg.locator("button", has_text="Render").first
        if await bottone.count():
            await bottone.click()
        await pg.wait_for_timeout(2500)
        testo = await pg.evaluate("() => document.body.innerText")
        inglese = [w for w in ["Show more", "Show less", "Submit", "Cancel", "Related Queries", "Load more", "View all", "Save Changes", "Reset"] if w in testo]
        print("stringhe inglesi visibili:", inglese if inglese else "nessuna")
        await pg.screenshot(path=".scratch/eng.png")
        await b.close()

asyncio.run(main())
