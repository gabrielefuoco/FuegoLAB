/**
 * L'icona di una tappa: l'utente e il modello possono scrivere un'emoji, ma l'agente a volte
 * scrive il **nome di un'icona lucide** («landmark», «tower-control»). Prima quella parola
 * inglese finiva dritta nella timeline al posto del simbolo (QA giro 3, D2). Qui i nomi più
 * comuni diventano l'emoji corrispondente; qualunque altra cosa resta com'è, con un'emoji di
 * ripiego per le parole (niente testo inglese nell'icona).
 */
const LUCIDE_TO_EMOJI: Record<string, string> = {
  landmark: "🏛️",
  museum: "🏛️",
  church: "⛪",
  "tower-control": "🗼",
  tower: "🗼",
  palace: "🏰",
  castle: "🏰",
  "utensils": "🍽️",
  "utensils-crossed": "🍽️",
  "chef-hat": "👨‍🍳",
  coffee: "☕",
  wine: "🍷",
  beer: "🍺",
  "ice-cream-cone": "🍦",
  "pizza": "🍕",
  palette: "🎨",
  camera: "📷",
  "map-pin": "📍",
  "map": "🗺️",
  "compass": "🧭",
  "shopping-bag": "🛍️",
  "shopping-cart": "🛒",
  "store": "🏪",
  "tree-pine": "🌳",
  "trees": "🌳",
  mountain: "⛰️",
  waves: "🌊",
  sun: "☀️",
  moon: "🌙",
  music: "🎵",
  "music-2": "🎵",
  theater: "🎭",
  building: "🏢",
  "building-2": "🏛️",
  train: "🚆",
  "train-front": "🚆",
  bus: "🚌",
  plane: "✈️",
  car: "🚗",
  bike: "🚲",
  bed: "🛏️",
  "bed-double": "🛏️",
  star: "⭐",
  heart: "❤️",
  ticket: "🎫",
  "book-open": "📖",
  "graduation-cap": "🎓",
  "baby": "👶",
  dog: "🐕",
  parking: "🅿️",
  info: "ℹ️",
  clock: "🕒",
  footprints: "👣",
  sailboat: "⛵",
  ship: "🚢",
  "ferris-wheel": "🎡",
  "flower-2": "🌷",
  "cloud-sun": "⛅",
  "person-standing": "🚶",
  "bath": "♨️",
  "dumbbell": "🏋️",
};

const WORD_RE = /^[a-z0-9][a-z0-9-]*$/i;

export function stageIcon(icon: string | null | undefined): string | null {
  const raw = typeof icon === "string" ? icon.trim() : "";
  if (!raw) return null;
  const mapped = LUCIDE_TO_EMOJI[raw.toLowerCase()];
  if (mapped) return mapped;
  // Una parola (nome di icona sconosciuto) non è un'emoji: meglio il segnaposto che
  // leggere «beaker» accanto al titolo.
  if (WORD_RE.test(raw)) return "📍";
  return raw;
}
