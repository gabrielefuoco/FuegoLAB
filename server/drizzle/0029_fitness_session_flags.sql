-- Sessione dimenticata (mappa 12, ticket 235): due bandierine sulla sessione.
-- `auto_closed` = chiusa in automatico dopo 4 ore; `session_rpe_estimated` = l'RPE di
-- sessione l'ha stimato l'agente (e si può correggere in chat).
ALTER TABLE `workouts` ADD `auto_closed` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `workouts` ADD `session_rpe_estimated` integer DEFAULT false NOT NULL;
