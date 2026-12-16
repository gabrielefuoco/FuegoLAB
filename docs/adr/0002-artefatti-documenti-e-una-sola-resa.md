# Gli artefatti sono documenti nel workspace, e la resa è un motore solo

Dal grilling del 2026-12-16 (mappa 5, Briefing). Un **artefatto** è un documento prodotto
dall'agente — markdown (con widget OpenUI, embed, HTML sanificato) o una pagina HTML — che vive nel
workspace e che l'agente **registra** in un tool passando il path; la persona lo ritrova nella
superficie **Artefatti** (il terzo pannello, di pari importanza alla chat) e riceve una notifica se
non sta guardando. I file del workspace si spostano nelle impostazioni, con una vista a pagina
intera raggiunta di lato.

Un solo motore di resa: il renderer della chat (`web/src/core/markdown/Markdown.tsx` +
`web/src/core/widgets/AssistantBody.tsx`) si estende con mermaid, HTML sanificato, embed YouTube e
anteprime dei link, e serve chat, artefatti e viste dei plugin — un'estensione, tutti i benefici.

**Alternative scartate**: una tabella `pages` nuova nel Core (un concetto in più da mantenere); la
pagina come messaggio fissato (una chat non è un archivio); l'artefatto come spec di widget in
tabella (quello che era: non può contenere prosa).

Vedi `.scratch/wayfinder/map-5-briefing.md` e i ticket 181–188. Glossario in `CONTEXT.md`.
