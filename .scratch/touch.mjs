import fs from "node:fs";

// Button: tap-target su tutte le taglie (min-height, quindi non rompe h-8/h-9)
{
  const p = "web/src/core/ui/Button.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `        "inline-flex items-center justify-center rounded-pill whitespace-nowrap transition-colors disabled:cursor-not-allowed",`,
    `        "tap-target inline-flex items-center justify-center rounded-pill whitespace-nowrap transition-colors disabled:cursor-not-allowed",`,
  );
  // e la tipografia sui token
  s = s.replace(`  lg: "h-11 px-6 text-body gap-2",`, `  lg: "h-11 px-6 text-body gap-2",`);
  s = s.replace(`  sm: "h-8 px-3.5 text-xs gap-1.5",`, `  sm: "h-8 px-3.5 text-meta gap-1.5",`);
  s = s.replace(`  md: "h-9 px-4 text-sm gap-2",`, `  md: "h-9 px-4 text-body gap-2",`);
  fs.writeFileSync(p, s);
  console.log("Button");
}

// IconButton: quadrato comodo col dito
{
  const p = "web/src/core/ui/IconButton.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(/"inline-flex/, '"tap-target tap-target-square inline-flex');
  fs.writeFileSync(p, s);
  console.log("IconButton");
}

// Chip: il badge non è un bersaglio, il bottone sì
{
  const p = "web/src/core/ui/Chip.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `  return <button type={type} onClick={onClick} className={sharedClass} {...rest}>`,
    `  return (\n    <button\n      type={type}\n      onClick={onClick}\n      className={cn("tap-target", sharedClass)}\n      {...rest}\n    >`,
  );
  s = s.replace(`    </button>\n  );`, `    </button>\n    );\n  );`);
  fs.writeFileSync(p, s);
  console.log("Chip");
}
