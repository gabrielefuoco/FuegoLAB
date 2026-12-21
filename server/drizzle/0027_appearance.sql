-- Identità editoriale v2 (D9): l'aspetto dell'utente in un solo campo JSON.
-- Additiva: `accent_color` (legacy) resta in lettura; qui si aggiunge `appearance` e lo si
-- deriva una volta sola dall'accento storico (fuego/red→355, green→150, yellow→45, blue→215,
-- purple→272). Un utente senza nulla vale il default { bgStop:0, hue:355, mono:false,
-- systemOn:true, lightStop:0, darkStop:5 }.
ALTER TABLE `user` ADD `appearance` text;--> statement-breakpoint
UPDATE `user`
SET `appearance` =
  '{"bgStop":0,"hue":'
  || CASE `accent_color`
       WHEN 'green' THEN '150'
       WHEN 'yellow' THEN '45'
       WHEN 'blue' THEN '215'
       WHEN 'purple' THEN '272'
       ELSE '355'
     END
  || ',"mono":false,"systemOn":true,"lightStop":0,"darkStop":5}'
WHERE `appearance` IS NULL;
