# Officina: qui girano i comandi degli agenti, e nient'altro.
#
# Nessun segreto dentro (il compose non passa `env_file`), rootfs in sola lettura, un
# solo volume: i workspace. La rete e' APERTA (rete `egress` nel compose) perche' serve a
# `apt`/`pip`/`npm`: e' una decisione esplicita (ticket 140), non una svista.
#
# Lo strato base è volutamente piccolo: bash + coreutils + python3. Pandoc, ffmpeg e
# imagemagick si aggiungono nello strato `tools`, sotto: più pesante da costruire e da
# tirare giù, ma è quello che serve per convertire documenti e media.
FROM oven/bun:1-slim AS base

USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       bash coreutils ca-certificates python3 python3-pip poppler-utils \
       git curl unzip xz-utils build-essential nodejs npm \
  && rm -rf /var/lib/apt/lists/*

# --- strato "officina completa" (attivabile con --build-arg WITH_TOOLS=1) ---------------
ARG WITH_TOOLS=0
RUN if [ "$WITH_TOOLS" = "1" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends \
           pandoc ffmpeg imagemagick python3-pil python3-pandas \
      && rm -rf /var/lib/apt/lists/* ; \
    fi

WORKDIR /app
COPY sandbox/exec-server.ts ./exec-server.ts
# Verifica della firma delle richieste (ticket 137): file suo, accanto all'executor.
COPY sandbox/auth.ts ./auth.ts
# I gruppi di processi (ticket 156): l'executor chiude il gruppo del comando quando il
# comando finisce o il client sparisce. **Una sola** implementazione, in `shared/`; qui si
# copia sopra il file che `./process.ts` (lo shim nel repo) esporta in sviluppo.
COPY shared/src/process.ts ./process.ts

# Gira con lo stesso uid dell'app (`user:` nel compose): il volume è condiviso, quindi
# identità uguale = nessun muro di permessi fra chi scrive e chi legge.
ENV SANDBOX_WORKSPACES=/work \
    SANDBOX_PORT=7100 \
    HOME=/work

EXPOSE 7100
CMD ["bun", "run", "/app/exec-server.ts"]
