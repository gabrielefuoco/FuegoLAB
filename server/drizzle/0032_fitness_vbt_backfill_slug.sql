-- Ticket 257 (deploy): correzione del backfill VBT per gli ID di catalogo storici.
-- La 0031 riconosceva solo `cat:<instance_id>:<slug>`, ma nel DB reale gli ID di catalogo
-- hanno un segmento diverso (`cat:<chiave>:<slug>`, es. `cat:Ti23...:panca-piana-bilanciere`):
-- nel backfill 0031 nessuna riga combaciava. Qui si riconosce lo slug in coda all'ID
-- (`cat:%:<slug>`); idempotente, non tocca esercizi custom né profili già impostati.
UPDATE `exercises`
SET `vbt_profile` = m.profile
FROM (
	SELECT 'military-press-bilanciere' AS slug, 'overhead_press' AS profile
	UNION ALL SELECT 'lento-avanti-manubri', 'overhead_press'
	UNION ALL SELECT 'chest-press-macchina', 'chest_press'
	UNION ALL SELECT 'panca-piana-bilanciere', 'chest_press'
	UNION ALL SELECT 'panca-inclinata-bilanciere', 'chest_press'
	UNION ALL SELECT 'panca-piana-manubri', 'chest_press'
	UNION ALL SELECT 'panca-inclinata-manubri', 'chest_press'
	UNION ALL SELECT 'curl-bilanciere', 'curl'
	UNION ALL SELECT 'curl-bilanciere-ez', 'curl'
	UNION ALL SELECT 'curl-alternato-manubri', 'curl'
	UNION ALL SELECT 'hammer-curl-manubri', 'curl'
	UNION ALL SELECT 'curl-ai-cavi-bassi', 'curl'
	UNION ALL SELECT 'alzate-laterali-manubri', 'lateral_raise'
	UNION ALL SELECT 'alzate-laterali-ai-cavi', 'lateral_raise'
	UNION ALL SELECT 'pushdown-ai-cavi-corda', 'pushdown'
	UNION ALL SELECT 'pushdown-ai-cavi-barra', 'pushdown'
	UNION ALL SELECT 'rematore-bilanciere', 'row'
	UNION ALL SELECT 'rematore-manubrio-singolo', 'row'
	UNION ALL SELECT 'pulley-basso', 'row'
	UNION ALL SELECT 't-bar-row', 'row'
) AS m
WHERE `exercises`.`vbt_profile` IS NULL
	AND `exercises`.`id` LIKE 'cat:%:' || m.slug;
