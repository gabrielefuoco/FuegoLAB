import { inferLiquidProps, inferPrepState } from "./foodMetadata";
import { formatSeasonMonthsJson } from "./seasonality";

export interface UsdaBaseFoodSeed {
  externalCode: string;
  name: string;
  category: string;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
  fiberPer100g: number;
  defaultPortionG: number;
}

// 65 alimenti base da USDA FoodData Central (CC0 1.0 Public Domain), tradotti in italiano.
// Valori nutrizionali per 100 g di parte edibile.
export const USDA_BASE_FOODS: readonly UsdaBaseFoodSeed[] = [
  // Carni fresche e pollame
  { externalCode: "usda:171077", name: "Pollo, petto, crudo", category: "Carni fresche", kcalPer100g: 120, proteinPer100g: 22.5, carbsPer100g: 0, fatPer100g: 2.6, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:171477", name: "Pollo, petto, cotto, alla piastra", category: "Carni fresche", kcalPer100g: 165, proteinPer100g: 31.0, carbsPer100g: 0, fatPer100g: 3.6, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:172385", name: "Pollo, coscia senza pelle, cruda", category: "Carni fresche", kcalPer100g: 121, proteinPer100g: 19.6, carbsPer100g: 0, fatPer100g: 4.1, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:171494", name: "Tacchino, fesa, cruda", category: "Carni fresche", kcalPer100g: 114, proteinPer100g: 23.7, carbsPer100g: 0.1, fatPer100g: 1.5, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:174036", name: "Manzo, macinato magro (95%), crudo", category: "Carni fresche", kcalPer100g: 137, proteinPer100g: 21.4, carbsPer100g: 0, fatPer100g: 5.0, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:173110", name: "Manzo, filetto magro, crudo", category: "Carni fresche", kcalPer100g: 143, proteinPer100g: 22.2, carbsPer100g: 0, fatPer100g: 5.4, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:167820", name: "Maiale, filetto, crudo", category: "Carni fresche", kcalPer100g: 120, proteinPer100g: 21.0, carbsPer100g: 0, fatPer100g: 3.5, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:167812", name: "Maiale, lonza magra, cotta, arrosto", category: "Carni fresche", kcalPer100g: 173, proteinPer100g: 27.3, carbsPer100g: 0, fatPer100g: 6.2, fiberPer100g: 0, defaultPortionG: 100 },

  // Uova
  { externalCode: "usda:171287", name: "Uova di gallina, intero, crudo", category: "Uova", kcalPer100g: 143, proteinPer100g: 12.6, carbsPer100g: 0.7, fatPer100g: 9.5, fiberPer100g: 0, defaultPortionG: 50 },
  { externalCode: "usda:172183", name: "Uova di gallina, albume, crudo", category: "Uova", kcalPer100g: 52, proteinPer100g: 10.9, carbsPer100g: 0.7, fatPer100g: 0.2, fiberPer100g: 0, defaultPortionG: 35 },
  { externalCode: "usda:172184", name: "Uova di gallina, tuorlo, crudo", category: "Uova", kcalPer100g: 322, proteinPer100g: 15.9, carbsPer100g: 3.6, fatPer100g: 26.5, fiberPer100g: 0, defaultPortionG: 20 },

  // Prodotti della pesca
  { externalCode: "usda:175167", name: "Salmone atlantico, fresco, crudo", category: "Prodotti della pesca", kcalPer100g: 208, proteinPer100g: 20.4, carbsPer100g: 0, fatPer100g: 13.4, fiberPer100g: 0, defaultPortionG: 150 },
  { externalCode: "usda:171955", name: "Merluzzo atlantico, fresco, crudo", category: "Prodotti della pesca", kcalPer100g: 82, proteinPer100g: 17.8, carbsPer100g: 0, fatPer100g: 0.7, fiberPer100g: 0, defaultPortionG: 150 },
  { externalCode: "usda:175159", name: "Tonno al naturale, in scatola, sgocciolato", category: "Prodotti della pesca", kcalPer100g: 116, proteinPer100g: 25.5, carbsPer100g: 0, fatPer100g: 0.8, fiberPer100g: 0, defaultPortionG: 80 },
  { externalCode: "usda:175153", name: "Spigola o branzino, fresco, crudo", category: "Prodotti della pesca", kcalPer100g: 97, proteinPer100g: 18.4, carbsPer100g: 0, fatPer100g: 2.0, fiberPer100g: 0, defaultPortionG: 150 },
  { externalCode: "usda:175180", name: "Gamberi, freschi, crudi", category: "Prodotti della pesca", kcalPer100g: 85, proteinPer100g: 20.1, carbsPer100g: 0, fatPer100g: 0.5, fiberPer100g: 0, defaultPortionG: 150 },
  { externalCode: "usda:175119", name: "Sgombro atlantico, fresco, crudo", category: "Prodotti della pesca", kcalPer100g: 205, proteinPer100g: 18.6, carbsPer100g: 0, fatPer100g: 13.9, fiberPer100g: 0, defaultPortionG: 150 },

  // Latte, yogurt e formaggi
  { externalCode: "usda:746776", name: "Latte di vacca, parzialmente scremato", category: "Latte e yogurt", kcalPer100g: 50, proteinPer100g: 3.4, carbsPer100g: 4.9, fatPer100g: 1.9, fiberPer100g: 0, defaultPortionG: 125 },
  { externalCode: "usda:746782", name: "Latte di vacca, intero", category: "Latte e yogurt", kcalPer100g: 61, proteinPer100g: 3.2, carbsPer100g: 4.8, fatPer100g: 3.3, fiberPer100g: 0, defaultPortionG: 125 },
  { externalCode: "usda:170903", name: "Yogurt greco, 0% lipidi", category: "Latte e yogurt", kcalPer100g: 59, proteinPer100g: 10.2, carbsPer100g: 3.6, fatPer100g: 0.4, fiberPer100g: 0, defaultPortionG: 150 },
  { externalCode: "usda:171284", name: "Yogurt bianco, da latte intero", category: "Latte e yogurt", kcalPer100g: 61, proteinPer100g: 3.5, carbsPer100g: 4.7, fatPer100g: 3.3, fiberPer100g: 0, defaultPortionG: 125 },
  { externalCode: "usda:170853", name: "Ricotta di vacca, parzialmente scremata", category: "Formaggi e latticini", kcalPer100g: 138, proteinPer100g: 11.4, carbsPer100g: 5.1, fatPer100g: 7.9, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:170845", name: "Mozzarella di vacca, parzialmente scremata", category: "Formaggi e latticini", kcalPer100g: 254, proteinPer100g: 24.3, carbsPer100g: 2.8, fatPer100g: 15.9, fiberPer100g: 0, defaultPortionG: 100 },
  { externalCode: "usda:170848", name: "Parmigiano, grattugiato", category: "Formaggi e latticini", kcalPer100g: 431, proteinPer100g: 38.5, carbsPer100g: 4.1, fatPer100g: 28.6, fiberPer100g: 0, defaultPortionG: 30 },

  // Cereali e derivati
  { externalCode: "usda:168927", name: "Pasta di semola, secca", category: "Cereali e derivati", kcalPer100g: 371, proteinPer100g: 13.0, carbsPer100g: 74.7, fatPer100g: 1.5, fiberPer100g: 3.2, defaultPortionG: 80 },
  { externalCode: "usda:168932", name: "Pasta integrale, secca", category: "Cereali e derivati", kcalPer100g: 348, proteinPer100g: 14.6, carbsPer100g: 71.2, fatPer100g: 2.5, fiberPer100g: 10.7, defaultPortionG: 80 },
  { externalCode: "usda:169756", name: "Riso bianco, crudo", category: "Cereali e derivati", kcalPer100g: 365, proteinPer100g: 7.1, carbsPer100g: 80.0, fatPer100g: 0.7, fiberPer100g: 1.3, defaultPortionG: 80 },
  { externalCode: "usda:169704", name: "Riso integrale, crudo", category: "Cereali e derivati", kcalPer100g: 362, proteinPer100g: 7.5, carbsPer100g: 76.2, fatPer100g: 2.7, fiberPer100g: 3.4, defaultPortionG: 80 },
  { externalCode: "usda:173904", name: "Fiocchi d'avena", category: "Cereali e derivati", kcalPer100g: 389, proteinPer100g: 16.9, carbsPer100g: 66.3, fatPer100g: 6.9, fiberPer100g: 10.6, defaultPortionG: 40 },
  { externalCode: "usda:172687", name: "Pane comune bianco", category: "Cereali e derivati", kcalPer100g: 266, proteinPer100g: 8.9, carbsPer100g: 49.4, fatPer100g: 3.3, fiberPer100g: 2.7, defaultPortionG: 50 },
  { externalCode: "usda:172688", name: "Pane integrale", category: "Cereali e derivati", kcalPer100g: 252, proteinPer100g: 12.5, carbsPer100g: 42.7, fatPer100g: 3.5, fiberPer100g: 6.0, defaultPortionG: 50 },
  { externalCode: "usda:168871", name: "Farina di frumento tenero", category: "Cereali e derivati", kcalPer100g: 364, proteinPer100g: 10.3, carbsPer100g: 76.3, fatPer100g: 1.0, fiberPer100g: 2.7, defaultPortionG: 50 },
  { externalCode: "usda:168917", name: "Quinoa, cruda", category: "Cereali e derivati", kcalPer100g: 368, proteinPer100g: 14.1, carbsPer100g: 64.2, fatPer100g: 6.1, fiberPer100g: 7.0, defaultPortionG: 80 },
  { externalCode: "usda:168937", name: "Gallette di riso", category: "Cereali e derivati", kcalPer100g: 387, proteinPer100g: 8.2, carbsPer100g: 81.5, fatPer100g: 2.8, fiberPer100g: 4.2, defaultPortionG: 30 },

  // Legumi
  { externalCode: "usda:173756", name: "Ceci, secchi", category: "Legumi", kcalPer100g: 378, proteinPer100g: 20.5, carbsPer100g: 63.0, fatPer100g: 6.0, fiberPer100g: 12.2, defaultPortionG: 50 },
  { externalCode: "usda:172420", name: "Lenticchie, secche", category: "Legumi", kcalPer100g: 352, proteinPer100g: 24.6, carbsPer100g: 63.4, fatPer100g: 1.1, fiberPer100g: 10.7, defaultPortionG: 50 },
  { externalCode: "usda:175200", name: "Fagioli bianchi cannellini, secchi", category: "Legumi", kcalPer100g: 333, proteinPer100g: 23.4, carbsPer100g: 60.3, fatPer100g: 0.8, fiberPer100g: 15.2, defaultPortionG: 50 },
  { externalCode: "usda:173735", name: "Fagioli neri, cotti, bolliti", category: "Legumi", kcalPer100g: 132, proteinPer100g: 8.9, carbsPer100g: 23.7, fatPer100g: 0.5, fiberPer100g: 8.7, defaultPortionG: 150 },
  { externalCode: "usda:168411", name: "Edamame o fagioli di soia verdi, cotti", category: "Legumi", kcalPer100g: 121, proteinPer100g: 11.9, carbsPer100g: 8.9, fatPer100g: 5.2, fiberPer100g: 5.2, defaultPortionG: 100 },

  // Oli, grassi e frutta secca
  { externalCode: "usda:171413", name: "Olio di oliva extra vergine", category: "Oli e grassi", kcalPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 100.0, fiberPer100g: 0, defaultPortionG: 10 },
  { externalCode: "usda:170567", name: "Mandorle dolci, secche", category: "Frutta secca a guscio e semi oleaginosi", kcalPer100g: 579, proteinPer100g: 21.2, carbsPer100g: 21.6, fatPer100g: 49.9, fiberPer100g: 12.5, defaultPortionG: 30 },
  { externalCode: "usda:170187", name: "Noci, secche", category: "Frutta secca a guscio e semi oleaginosi", kcalPer100g: 654, proteinPer100g: 15.2, carbsPer100g: 13.7, fatPer100g: 65.2, fiberPer100g: 6.7, defaultPortionG: 30 },
  { externalCode: "usda:172470", name: "Burro d'arachidi", category: "Oli e grassi", kcalPer100g: 598, proteinPer100g: 22.2, carbsPer100g: 22.3, fatPer100g: 51.4, fiberPer100g: 5.0, defaultPortionG: 20 },
  { externalCode: "usda:170554", name: "Semi di chia, secchi", category: "Frutta secca a guscio e semi oleaginosi", kcalPer100g: 486, proteinPer100g: 16.5, carbsPer100g: 42.1, fatPer100g: 30.7, fiberPer100g: 34.4, defaultPortionG: 15 },
  { externalCode: "usda:173410", name: "Burro vaccino", category: "Oli e grassi", kcalPer100g: 717, proteinPer100g: 0.9, carbsPer100g: 0.1, fatPer100g: 81.1, fiberPer100g: 0, defaultPortionG: 10 },

  // Verdure e ortaggi
  { externalCode: "usda:170457", name: "Pomodori rossi, freschi", category: "Verdure e ortaggi", kcalPer100g: 18, proteinPer100g: 0.9, carbsPer100g: 3.9, fatPer100g: 0.2, fiberPer100g: 1.2, defaultPortionG: 200 },
  { externalCode: "usda:169291", name: "Zucchine, crude", category: "Verdure e ortaggi", kcalPer100g: 17, proteinPer100g: 1.2, carbsPer100g: 3.1, fatPer100g: 0.3, fiberPer100g: 1.0, defaultPortionG: 200 },
  { externalCode: "usda:168462", name: "Spinaci, crudi", category: "Verdure e ortaggi", kcalPer100g: 23, proteinPer100g: 2.9, carbsPer100g: 3.6, fatPer100g: 0.4, fiberPer100g: 2.2, defaultPortionG: 200 },
  { externalCode: "usda:170379", name: "Broccoli, crudi", category: "Verdure e ortaggi", kcalPer100g: 34, proteinPer100g: 2.8, carbsPer100g: 6.6, fatPer100g: 0.4, fiberPer100g: 2.6, defaultPortionG: 200 },
  { externalCode: "usda:169385", name: "Finocchi, crudi", category: "Verdure e ortaggi", kcalPer100g: 31, proteinPer100g: 1.2, carbsPer100g: 7.3, fatPer100g: 0.2, fiberPer100g: 3.1, defaultPortionG: 200 },
  { externalCode: "usda:170393", name: "Carote, crude", category: "Verdure e ortaggi", kcalPer100g: 41, proteinPer100g: 0.9, carbsPer100g: 9.6, fatPer100g: 0.2, fiberPer100g: 2.8, defaultPortionG: 150 },
  { externalCode: "usda:169228", name: "Melanzane, crude", category: "Verdure e ortaggi", kcalPer100g: 25, proteinPer100g: 1.0, carbsPer100g: 5.9, fatPer100g: 0.2, fiberPer100g: 3.0, defaultPortionG: 200 },
  { externalCode: "usda:170108", name: "Peperoni rossi, crudi", category: "Verdure e ortaggi", kcalPer100g: 31, proteinPer100g: 1.0, carbsPer100g: 6.0, fatPer100g: 0.3, fiberPer100g: 2.1, defaultPortionG: 150 },
  { externalCode: "usda:169247", name: "Lattuga romana, fresca", category: "Verdure e ortaggi", kcalPer100g: 17, proteinPer100g: 1.2, carbsPer100g: 3.3, fatPer100g: 0.3, fiberPer100g: 2.1, defaultPortionG: 80 },
  { externalCode: "usda:170026", name: "Patate, crude", category: "Verdure e ortaggi", kcalPer100g: 77, proteinPer100g: 2.0, carbsPer100g: 17.5, fatPer100g: 0.1, fiberPer100g: 2.2, defaultPortionG: 200 },
  { externalCode: "usda:168482", name: "Patate dolci, crude", category: "Verdure e ortaggi", kcalPer100g: 86, proteinPer100g: 1.6, carbsPer100g: 20.1, fatPer100g: 0.1, fiberPer100g: 3.0, defaultPortionG: 200 },

  // Frutta
  { externalCode: "usda:171688", name: "Mele, fresche, con buccia", category: "Frutta", kcalPer100g: 52, proteinPer100g: 0.3, carbsPer100g: 13.8, fatPer100g: 0.2, fiberPer100g: 2.4, defaultPortionG: 150 },
  { externalCode: "usda:173944", name: "Banane, fresche", category: "Frutta", kcalPer100g: 89, proteinPer100g: 1.1, carbsPer100g: 22.8, fatPer100g: 0.3, fiberPer100g: 2.6, defaultPortionG: 150 },
  { externalCode: "usda:167762", name: "Fragole, fresche", category: "Frutta", kcalPer100g: 32, proteinPer100g: 0.7, carbsPer100g: 7.7, fatPer100g: 0.3, fiberPer100g: 2.0, defaultPortionG: 150 },
  { externalCode: "usda:169097", name: "Arance, fresche", category: "Frutta", kcalPer100g: 47, proteinPer100g: 0.9, carbsPer100g: 11.8, fatPer100g: 0.1, fiberPer100g: 2.4, defaultPortionG: 150 },
  { externalCode: "usda:169118", name: "Pere, fresche", category: "Frutta", kcalPer100g: 57, proteinPer100g: 0.4, carbsPer100g: 15.2, fatPer100g: 0.1, fiberPer100g: 3.1, defaultPortionG: 150 },
  { externalCode: "usda:168153", name: "Kiwi, freschi", category: "Frutta", kcalPer100g: 61, proteinPer100g: 1.1, carbsPer100g: 14.7, fatPer100g: 0.5, fiberPer100g: 3.0, defaultPortionG: 150 },
  { externalCode: "usda:171711", name: "Mirtilli, freschi", category: "Frutta", kcalPer100g: 57, proteinPer100g: 0.7, carbsPer100g: 14.5, fatPer100g: 0.3, fiberPer100g: 2.4, defaultPortionG: 100 },
  { externalCode: "usda:169928", name: "Pesche, fresche", category: "Frutta", kcalPer100g: 39, proteinPer100g: 0.9, carbsPer100g: 9.5, fatPer100g: 0.3, fiberPer100g: 1.5, defaultPortionG: 150 },
  { externalCode: "usda:171705", name: "Avocado, fresco", category: "Frutta", kcalPer100g: 160, proteinPer100g: 2.0, carbsPer100g: 8.5, fatPer100g: 14.7, fiberPer100g: 6.7, defaultPortionG: 80 },
];

export function buildUsdaFoodInsertRows() {
  return USDA_BASE_FOODS.map((item) => {
    const liquid = inferLiquidProps(item.name, item.category);
    return {
      id: `usda-${item.externalCode.replace("usda:", "")}`,
      instanceId: null,
      source: "usda" as const,
      externalCode: item.externalCode,
      name: item.name,
      category: item.category,
      kcalPer100g: item.kcalPer100g,
      proteinPer100g: item.proteinPer100g,
      carbsPer100g: item.carbsPer100g,
      fatPer100g: item.fatPer100g,
      fiberPer100g: item.fiberPer100g,
      seasonMonthsJson: formatSeasonMonthsJson(item.name, item.category),
      defaultPortionG: item.defaultPortionG,
      prepState: inferPrepState(item.name, item.category),
      densityGPerMl: liquid.densityGPerMl,
      displayUnit: liquid.displayUnit,
      fetchedAt: null,
    };
  });
}
