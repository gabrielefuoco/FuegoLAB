-- Migration del plugin Viaggi: `place_id` Google sulla tappa.
-- Il link a Google Maps di una tappa si costruisce con nome + indirizzo e, quando c'è,
-- `query_place_id`: senza la colonna il place_id che arriva da Places (search_places,
-- geocodifica dei tool) andrebbe perso alla conferma della proposta.
-- Le tappe già esistenti restano con `place_id` NULL: il loro link è la ricerca testuale.
ALTER TABLE `trips_stages` ADD COLUMN `place_id` text;
