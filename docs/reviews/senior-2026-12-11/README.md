# Review senior — 2026-12-11

Risposta completa del review esterno sul commit `f554346`.

- Sorgente originale: [`2026-12-11-senior-analisi-codice.pdf`](../2026-12-11-senior-analisi-codice.pdf)
- Estratto testuale diviso per domanda: questa cartella (UTF-8, contenuto non riscritto).
- L'indentazione del codice viene dal PDF: se un blocco sembra ambiguo, il PDF è la fonte.
- Il codice del senior **non è stato applicato**: è materiale di riferimento per i ticket.

| Sezione | File | Ticket che la usano |
|---|---|---|
| Q0 | [Verdetto di architettura](Q0-verdetto-di-architettura.txt) | — |
| Q1 | [Il confine del plugin regge?](Q1-il-confine-del-plugin-regge.txt) | 133 |
| Q2 | [Composition root vs singleton](Q2-composition-root-vs-singleton.txt) | 132 |
| Q3 | [Ordinamento e paginazione (P1)](Q3-ordinamento-e-paginazione-p1.txt) | 122 |
| Q4 | [Modello di turno durevole (P2, P7)](Q4-modello-di-turno-durevole-p2-p7.txt) | 123 |
| Q5 | [Disconnessione vs Stop](Q5-disconnessione-vs-stop.txt) | 125 |
| Q6 | [Steering idempotente (P2)](Q6-steering-idempotente-p2.txt) | 124 |
| Q7 | [Invalidazione delle sessioni in pool (P3)](Q7-invalidazione-delle-sessioni-in-pool-p3.txt) | 129 |
| Q8 | [Superficie dei tool: fail-closed o fail-open?](Q8-superficie-dei-tool-fail-closed-o-fail-open.txt) | 130 |
| Q9 | [Memoria, contesto e backpressure (P10)](Q9-memoria-contesto-e-backpressure-p10.txt) | 131, 142, 143 |
| Q10 | [Rendere impossibile il confirm asincrono (P6)](Q10-rendere-impossibile-il-confirm-asincrono-p6.txt) | 126 |
| Q11 | [Idempotenza oltre il tap (P6, P7)](Q11-idempotenza-oltre-il-tap-p6-p7.txt) | 127, 141 |
| Q12 | [Ciclo di vita delle proposte](Q12-ciclo-di-vita-delle-proposte.txt) | 128, 141 |
| Q13 | [Il confine delle tabelle è verificabile?](Q13-il-confine-delle-tabelle-e-verificabile.txt) | 134 |
| Q14 | [Ownership nelle FK](Q14-ownership-nelle-fk.txt) | 136 |
| Q15 | [La rotta monolitica (P13)](Q15-la-rotta-monolitica-p13.txt) | 135 |
| Q16 | [Quando (e come) uscire da SQLite](Q16-quando-e-come-uscire-da-sqlite.txt) | 121, 138, 144, 145 |
| Q17 | [Modello di minaccia della sandbox](Q17-modello-di-minaccia-della-sandbox.txt) | 137, 140 |
| Q18 | [Osservabilità e test per un'app LLM](Q18-osservabilita-e-test-per-un-app-llm.txt) | 138, 139 |

## Quadro e note

- [Quadro assimilato e note sui digest](00-quadro-e-note-digest.txt)
