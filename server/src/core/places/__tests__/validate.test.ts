import { describe, expect, test } from "bun:test";
import {
  GOOGLE_MAPS_SANITY_MAX_METERS,
  validateGoogleMapsMatch,
  type GoogleMapsValidationCandidate,
} from "../index";

const METERS_PER_DEG_LAT = 111_320;

function offsetLat(lat: number, meters: number): number {
  return lat + meters / METERS_PER_DEG_LAT;
}

const REF = { lat: 37.97772, lng: 23.74076 };

const BASE_GOOGLE: GoogleMapsValidationCandidate = {
  name: "Kora Bakery",
  addressLocal: "Skoufa 4, Athina 106 73",
  addressEn: "Skoufa 4, Athina 106 73, Greece",
  lat: REF.lat,
  lng: REF.lng,
};

const BASE_PARTS = { road: "Skoufa", house_number: "4" };

describe("validate: addressMatches", () => {
  test("considera square, pedestrian e place oltre a road", () => {
    const google: GoogleMapsValidationCandidate = {
      name: "Confeitaria Nacional",
      addressLocal: "Praça da Figueira 18B, 1100-241 Lisboa",
      lat: 38.7139,
      lng: -9.1333,
    };
    for (const field of ["square", "pedestrian", "place"] as const) {
      const result = validateGoogleMapsMatch({
        google,
        wantedName: "Confeitaria Nacional",
        reference: { lat: google.lat, lng: google.lng },
        addressParts: { [field]: "Praça da Figueira", house_number: "18B" },
      });
      expect(result.accepted).toBe(true);
      expect(result.addressMatched).toBe(true);
    }
  });

  test('civici con spazio: "15 A" combacia con "15A" (e viceversa)', () => {
    const google: GoogleMapsValidationCandidate = {
      name: "Versailles",
      addressLocal: "Avenida da República 15A, Lisboa",
      lat: REF.lat,
      lng: REF.lng,
    };
    const spaced = validateGoogleMapsMatch({
      google,
      wantedName: "Versailles",
      reference: REF,
      addressParts: { road: "Avenida da República", house_number: "15 A" },
    });
    expect(spaced.accepted).toBe(true);
    expect(spaced.addressMatched).toBe(true);

    const reverse = validateGoogleMapsMatch({
      google: {
        ...google,
        addressLocal: "Avenida da República 15 A, Lisboa",
      },
      wantedName: "Versailles",
      reference: REF,
      addressParts: { road: "Avenida da República", house_number: "15A" },
    });
    expect(reverse.accepted).toBe(true);
    expect(reverse.addressMatched).toBe(true);
  });
});

describe("validate: soglia ibrida e tetto di sanità", () => {
  test("match forte (nome + via/civico) oltre 200 m ma entro 1000 m: accetta", () => {
    expect(GOOGLE_MAPS_SANITY_MAX_METERS).toBe(1000);
    const result = validateGoogleMapsMatch({
      google: { ...BASE_GOOGLE, lat: offsetLat(REF.lat, 300) },
      wantedName: "Kora Bakery",
      reference: REF,
      addressParts: BASE_PARTS,
    });
    expect(result.accepted).toBe(true);
    expect(result.nameMatched).toBe(true);
    expect(result.addressMatched).toBe(true);
    expect(Math.round(result.distanceMeters!)).toBe(300);
  });

  test("match forte oltre 1000 m: rifiuta comunque", () => {
    const result = validateGoogleMapsMatch({
      google: { ...BASE_GOOGLE, lat: offsetLat(REF.lat, 1500) },
      wantedName: "Kora Bakery",
      reference: REF,
      addressParts: BASE_PARTS,
    });
    expect(result.accepted).toBe(false);
    expect(result.nameMatched).toBe(true);
    expect(result.addressMatched).toBe(true);
    expect(result.reason).toContain("tetto di sanità");
    expect(result.distanceMeters!).toBeGreaterThan(1400);
  });

  test("match debole (solo nome) oltre 200 m: resta rifiutato", () => {
    const result = validateGoogleMapsMatch({
      google: {
        ...BASE_GOOGLE,
        addressLocal: "Indirizzo senza civico, Athina",
        addressEn: "Indirizzo senza civico, Athina",
        lat: offsetLat(REF.lat, 300),
      },
      wantedName: "Kora Bakery",
      reference: REF,
      addressParts: BASE_PARTS,
    });
    expect(result.accepted).toBe(false);
    expect(result.nameMatched).toBe(true);
    expect(result.addressMatched).toBe(false);
    expect(result.reason).toContain("oltre i 200 m");
  });

  test("match forte senza punto di riferimento: accetta come prima", () => {
    const result = validateGoogleMapsMatch({
      google: { ...BASE_GOOGLE, lat: 45, lng: 9 },
      wantedName: "Kora Bakery",
      reference: null,
      addressParts: BASE_PARTS,
    });
    expect(result.accepted).toBe(true);
    expect(result.distanceMeters).toBeNull();
  });
});
