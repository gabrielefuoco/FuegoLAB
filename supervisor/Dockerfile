# Supervisor: parla col demone Docker, crea un container per workspace.
#
# È l'unico servizio con il socket di Docker. L'app no, per costruzione.
FROM oven/bun:1-alpine AS bun

FROM docker:27-cli

# bun, copiato dall'immagine ufficiale: il supervisor è scritto in TypeScript.
# Alpine ha bisogno delle libstdc++ per il binario musl di bun.
RUN apk add --no-cache libstdc++ libgcc
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app
COPY supervisor ./supervisor
# I gruppi di processi (ticket 156): i `docker exec` in volo sono leader del proprio gruppo,
# così allo spegnimento si chiudono. Stessa implementazione del server e dell'officina:
# sovrascrive lo shim che il repo tiene accanto a `index.ts` per lo sviluppo locale.
COPY shared/src/process.ts ./supervisor/process.ts

ENV SUPERVISOR_PORT=7100
EXPOSE 7100
CMD ["bun", "run", "/app/supervisor/index.ts"]
