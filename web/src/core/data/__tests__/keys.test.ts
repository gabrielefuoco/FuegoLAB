import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  artifactsKeys,
  booksKeys,
  chatKeys,
  fitnessKeys,
  keyHasUser,
  surfaceRoots,
} from "../keys";

/**
 * Il contratto delle chiavi: **ogni** chiave nomina l'utente.
 *
 * Non è una formalità. La cache di React Query vive nel browser e sopravvive al logout:
 * una chiave senza `userId` (`["books", "library"]`) è una chiave che due account sullo
 * stesso telefono si contendono, e il secondo vede i dati del primo. I test qui sotto
 * recitano quella regola per ogni famiglia, e poi la verificano sui **sorgenti** (nessuna
 * chiave letterale residua), perché la prossima query aggiunta è quella che conta.
 */
const UTENTE = "u-1";
const ALTRO_UTENTE = "u-2";

function chiaviUtente(userId: string): Array<[string, readonly unknown[]]> {
  const fitness = fitnessKeys(userId);
  return [
    ["books.root", booksKeys.root(userId)],
    ["books.library", booksKeys.library(userId)],
    ["artifacts.root", artifactsKeys.root(userId)],
    ["artifacts.byApp", artifactsKeys.byApp(userId, "books")],
    ["chat.root", chatKeys.root(userId)],
    ["chat.chats", chatKeys.chats(userId, "books")],
    ["chat.messages", chatKeys.messages(userId, "chat-1")],
    ["fitness.root", fitness.root],
    ["fitness.profileCompleteness", fitness.profileCompleteness],
    ["fitness.exercises", fitness.exercises],
    ["fitness.templates", fitness.templates],
    ["fitness.activeWorkout", fitness.activeWorkout],
    ["fitness.todaySchedule", fitness.todaySchedule],
    ["fitness.completedWorkouts", fitness.completedWorkouts],
    ["fitness.plannedWorkouts", fitness.plannedWorkouts],
    ["fitness.workoutDetail", fitness.workoutDetail("w-1")],
    ["fitness.metrics", fitness.metrics(42)],
    ["fitness.nutritionState", fitness.nutritionState],
    ["fitness.activePlan", fitness.activePlan],
    ["fitness.recipes", fitness.recipes],
  ];
}

describe("chiavi per utente", () => {
  test("ogni chiave contiene l'utente", () => {
    for (const [nome, chiave] of chiaviUtente(UTENTE)) {
      expect([nome, keyHasUser(chiave, UTENTE)]).toEqual([nome, true]);
    }
  });

  test("due utenti non condividono nessuna chiave", () => {
    const mie = chiaviUtente(UTENTE);
    const sue = chiaviUtente(ALTRO_UTENTE);
    for (let i = 0; i < mie.length; i += 1) {
      expect([mie[i]![0], JSON.stringify(mie[i]![1])]).not.toEqual([
        sue[i]![0],
        JSON.stringify(sue[i]![1]),
      ]);
    }
  });

  test("gli artefatti sono per utente **e** per app", () => {
    const libri = artifactsKeys.byApp(UTENTE, "books");
    const fitness = artifactsKeys.byApp(UTENTE, "fitness");
    expect(libri).not.toEqual(fitness);
    expect(libri).toContain("books");
    expect(fitness).toContain("fitness");
  });

  test("i messaggi sono per chat: due chat non si sovrascrivono", () => {
    expect(chatKeys.messages(UTENTE, "a")).not.toEqual(
      chatKeys.messages(UTENTE, "b"),
    );
  });

  test("le chiavi fitness sono separate per istanza e sotto la root utente", () => {
    const a = fitnessKeys(UTENTE, "inst-a");
    const b = fitnessKeys(UTENTE, "inst-b");
    const rootUtente = fitnessKeys(UTENTE).root;
    const coppie: Array<[string, readonly unknown[], readonly unknown[]]> = [
      ["root", a.root, b.root],
      ["profileCompleteness", a.profileCompleteness, b.profileCompleteness],
      ["exercises", a.exercises, b.exercises],
      ["templates", a.templates, b.templates],
      ["activeWorkout", a.activeWorkout, b.activeWorkout],
      ["todaySchedule", a.todaySchedule, b.todaySchedule],
      ["completedWorkouts", a.completedWorkouts, b.completedWorkouts],
      ["plannedWorkouts", a.plannedWorkouts, b.plannedWorkouts],
      ["workoutDetail", a.workoutDetail("w-1"), b.workoutDetail("w-1")],
      ["metrics", a.metrics(42), b.metrics(42)],
      ["nutritionState", a.nutritionState, b.nutritionState],
      ["checkins", a.checkins, b.checkins],
      ["activePlan", a.activePlan, b.activePlan],
      ["recipes", a.recipes, b.recipes],
    ];
    for (const [nome, keyA, keyB] of coppie) {
      expect([nome, keyHasUser(keyA, UTENTE)]).toEqual([nome, true]);
      expect([nome, keyHasUser(keyB, UTENTE)]).toEqual([nome, true]);
      expect([nome, keyA.includes("inst-a")]).toEqual([nome, true]);
      expect([nome, keyB.includes("inst-b")]).toEqual([nome, true]);
      expect([nome, keyA.slice(0, rootUtente.length)]).toEqual([nome, rootUtente]);
      expect([nome, keyB.slice(0, rootUtente.length)]).toEqual([nome, rootUtente]);
      expect([nome, JSON.stringify(keyA)]).not.toEqual([nome, JSON.stringify(keyB)]);
    }
    // Anche un instanceId che coincide col nome di una foglia non collide col default.
    expect(fitnessKeys(UTENTE, "workouts").activeWorkout).not.toEqual(
      fitnessKeys(UTENTE).activeWorkout,
    );
  });
});

describe("surfaceRoots", () => {
  test("ogni superficie ha le sue famiglie, e sono sotto l'utente", () => {
    const chat = surfaceRoots(UTENTE, "chat");
    const libreria = surfaceRoots(UTENTE, "libreria");
    const artifacts = surfaceRoots(UTENTE, "artifacts");

    expect(chat).toEqual([chatKeys.root(UTENTE)]);
    expect(libreria).toEqual([
      booksKeys.root(UTENTE),
      fitnessKeys(UTENTE).root,
    ]);
    expect(artifacts).toEqual([artifactsKeys.root(UTENTE)]);

    for (const famiglia of [...chat, ...libreria, ...artifacts]) {
      expect(keyHasUser(famiglia, UTENTE)).toBe(true);
    }
  });
});

/**
 * Nessuna chiave letterale nei sorgenti.
 *
 * La regola non si difende con la buona volontà: `queryKey: ["books", "library"]` è più
 * corto da scrivere e tornerà. Qui si legge il codice e si fallisce. La cartella dei test
 * è esclusa (contiene le sregolatezze di esempio nella documentazione).
 */
describe("nessuna chiave costante residua", () => {
  const RADICE = path.resolve(
    fileURLToPath(new URL(".", import.meta.url)),
    "../../../../..",
  );
  const CARTELLE = [path.join(RADICE, "web", "src"), path.join(RADICE, "plugins")];

  // Le regex sono costruite a pezzi così questo file non trova sé stesso.
  const VIETATE = [
    new RegExp("queryKey:\\s*\\["),
    new RegExp("queryKey:\\s*[\"'`]"),
    new RegExp("QUERY_KEY[S]?\\s*=\\s*\\["),
  ];

  function fileSorgente(cartella: string): string[] {
    const trovati: string[] = [];
    for (const voce of fs.readdirSync(cartella, {
      withFileTypes: true,
      recursive: true,
    })) {
      if (!voce.isFile()) continue;
      const completo = path.join(voce.parentPath ?? cartella, voce.name);
      if (completo.includes("__tests__")) continue;
      if (completo.includes(`node_modules`)) continue;
      if (!/\.(ts|tsx)$/.test(voce.name)) continue;
      trovati.push(completo);
    }
    return trovati;
  }

  test("i sorgenti usano solo le chiavi condivise", () => {
    const colpevoli: string[] = [];
    for (const cartella of CARTELLE) {
      if (!fs.existsSync(cartella)) continue;
      for (const file of fileSorgente(cartella)) {
        const testo = fs.readFileSync(file, "utf8");
        for (const divieto of VIETATE) {
          if (divieto.test(testo)) {
            colpevoli.push(`${path.relative(RADICE, file)} → ${divieto}`);
          }
        }
      }
    }
    expect(colpevoli).toEqual([]);
  });
});
