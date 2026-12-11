# Brand FuegoLAB

## Logo

Il logo è un badge circolare rosso/bianco con fiamme a spirale e la scritta **FUEGOLAB**
sull'arco.

| Proprietà | Valore |
| --------- | ------ |
| Sorgente | `logo_FUEGOLAB.png` (fornito dall'utente, **fuori dal repo**) |
| Formato sorgente | PNG, 8 bit/canale, RGBA, non interlacciato |
| Dimensioni sorgente | 4096 × 4096 px (~10,4 MB) |
| Rosso dominante | `#f02030` |
| Ombra | `#b01820` |

Il sorgente a 4096² **non entra nel repo**: nel repository vivono solo il master ridotto a
1024² (`docs/brand/logo-fuegolab-1024.png`, ~500 KB) e le icone generate in
`web/public/icons/`.

## Rigenerare le icone

Serve solo `ffmpeg` nel `PATH` (nessuna dipendenza npm aggiunta: la pipeline è fatta di
invocazioni `ffmpeg` via `Bun.spawnSync`).

```bash
# solo le icone, partendo dal master già nel repo
bun web/scripts/import-logo.ts

# master + icone, partendo dal PNG originale a 4096²
bun web/scripts/import-logo.ts --source /percorso/logo_FUEGOLAB.png

# master alternativo (es. una variante del logo)
bun web/scripts/import-logo.ts docs/brand/mia-variante-1024.png
```

Lo script è idempotente: rilanciato sugli stessi input produce file byte per byte identici.

## Cosa viene generato

Da `web/scripts/import-logo.ts`:

| File | Dimensioni | Fondo | Badge | Peso |
| ---- | ---------- | ----- | ----- | ---- |
| `docs/brand/logo-fuegolab-1024.png` (master) | 1024 × 1024 | trasparente | 100% | ~502 KB |
| `web/public/icons/icon-192.png` | 192 × 192 | trasparente | 100% | ~36 KB |
| `web/public/icons/icon-512.png` | 512 × 512 | trasparente | 100% | ~195 KB |
| `web/public/icons/icon-512-maskable.png` | 512 × 512 | `#f02030` | 80% (safe area Android) | ~90 KB |
| `web/public/icons/apple-touch-icon.png` | 180 × 180 | `#f6f3ec` (tema chiaro) | 90% | ~18 KB |
| `web/public/icons/icon-32.png` | 32 × 32 | trasparente | 100% | ~2 KB |

Il master esporta l'illustrazione a 256 colori con alpha vero: un RGBA a colori pieni a 1024²
pesa ~880 KB, la versione quantizzata ~500 KB ed è indistinguibile a occhio; l'alpha viene
riapplicato dall'originale, così il bordo del badge resta morbido. Le icone sono ritagliate
sul riquadro del badge (il margine trasparente del logo viene misurato sull'alpha, non dato
per scontato), quindi il badge tocca i bordi del riquadro tranne dove serve la safe area.

`icon-512-maskable.png` ha il fondo dello stesso rosso del badge: il cerchio si fonde con lo
sfondo e restano leggibili le fiamme e la scritta. `apple-touch-icon.png` è opaco perché iOS
ignora la trasparenza e riempirebbe i bordi di nero.

## Note

- A 32 px la scritta sull'arco non è più leggibile: resta riconoscibile il segno (fiamme su
  rosso). Se serve un favicon piccolo più pulito, la strada è una variante senza la scritta da
  affiancare al logo, non un ulteriore rimpicciolimento di questo.
- Il logo non è mai servito a 4096²: il master è il riferimento per documenti e slide, le
  icone sono quelle usate dalla PWA.
