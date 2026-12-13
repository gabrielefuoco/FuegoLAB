import fs from "node:fs";
const p = "web/src/core/ui/__tests__/render.test.tsx";
let s = fs.readFileSync(p, "utf8");
s = s.replace(
  `    expect(render(<ResponsiveSheet open={false} onClose={() => {}} title="No" />)).toBe("");`,
  `    expect(\n      render(\n        <ResponsiveSheet open={false} onClose={() => {}} title="No">\n          <p>x</p>\n        </ResponsiveSheet>,\n      ),\n    ).toBe("");`,
);
s = s.replace(
  `      expect(html, \`\${classe} è un primitivo: serve un token\`).not.toContain(classe);`,
  `      // Un primitivo al posto di un token: la regressione si vede qui, non fra un mese.\n      expect(html.includes(classe)).toBe(false);`,
);
fs.writeFileSync(p, s);
console.log("test sistemato");
