-- Ticket 154 — attese: l'agente chiude il turno e chiede di essere risvegliato.
--
-- Il problema che risolve: `TURN_TIMEOUT` è 90 s, quindi un import, un sync o una build non
-- possono stare dentro un turno. Con questa tabella l'agente **dichiara** cosa aspetta, il
-- turno finisce normalmente, e il run che porta l'evento apre un turno nuovo nella stessa
-- chat.
--
-- Perché una tabella e non uno stato `waiting` di `chat_turns`: `chat_turns` è invariante e
-- testato (un solo `running` per chat, indice unico parziale, recovery all'avvio, client che
-- leggono `running` come «occupato»). Un'attesa non deve occupare la chat: si può scrivere, e
-- un messaggio dell'utente **non** la chiude.
--
-- Tre scelte che si leggono dallo schema:
--
--   1. `closed_at` / `closed_reason` invece del `DELETE`: le attese chiuse restano leggibili
--      («l'ha chiusa l'agente il 3 marzo»). Aperta = `closed_at IS NULL`.
--   2. `chat_id` è `ON DELETE CASCADE`: cancellare la chat porta via le sue attese, e il run
--      successivo non trova righe orfane. Per questo `closed_reason` non vale mai
--      `chat_deleted` in v1 — il valore è nel vocabolario del ticket, la riga però sparisce.
--   3. `routine_id` è `ON DELETE SET NULL`, come in OpenBot: cancellare la routine **libera**
--      l'attesa, e da lì la sveglia qualunque run dell'agente. Un'attesa legata a una routine
--      viva si sveglia solo con quella (filtro `routine_id IS NULL OR routine_id = ?`).
--
-- Nessun `expires_at`: in v1 un'attesa non scade da sola. Il tetto di 20 attese aperte per
-- (utente, agente) non è un vincolo del DB: è dentro la `INSERT` (`... WHERE (SELECT COUNT(*)
-- ...) < 20`, vedi `waits/store.ts`), perché un `count()` seguito da un `insert` lascia
-- passare la 21ª sotto due turni concorrenti.
CREATE TABLE `agent_waits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`app_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`chat_id` text NOT NULL,
	`opened_turn_id` text NOT NULL,
	`note` text NOT NULL,
	`routine_id` text,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`closed_reason` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`routine_id`) REFERENCES `routines`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_agent_waits_open` ON `agent_waits` (`user_id`,`app_id`,`agent_id`,`closed_at`);--> statement-breakpoint
CREATE INDEX `idx_agent_waits_chat` ON `agent_waits` (`chat_id`,`closed_at`);--> statement-breakpoint
CREATE INDEX `idx_agent_waits_routine` ON `agent_waits` (`routine_id`);
