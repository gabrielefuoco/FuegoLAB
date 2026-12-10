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

ENV SUPERVISOR_PORT=7100
EXPOSE 7100
CMD ["bun", "run", "/app/supervisor/index.ts"]
