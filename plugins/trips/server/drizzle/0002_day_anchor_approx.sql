-- Migration del plugin Viaggi: `anchor_approx` sull'ancora del giorno (ticket 249).
-- Le coordinate dell'ancora vengono da Nominatim (pin approssimativo): la colonna ricorda
-- che il pin va etichettato «posizione stimata» dalla UI (ticket 251). Le ancore già
-- esistenti restano a 0: erano coordinate scelte a mano o dalla vecchia geocodifica.
ALTER TABLE `trips_days` ADD COLUMN `anchor_approx` integer DEFAULT 0 NOT NULL;
