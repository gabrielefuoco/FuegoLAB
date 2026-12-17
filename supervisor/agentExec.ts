/**
 * Il comando di un agente **dentro** il suo container (ticket 215).
 *
 * `docker exec` è un processo del supervisor sull'host: chiuderlo non chiude il comando
 * nel container, perché sono namespace di processi diversi. Il comando quindi nasce come
 * leader del proprio gruppo **dentro** il container (`setsid`), lascia il pid in un file,
 * e il suo pid viaggia al client come evento del protocollo (riga speciale su stderr,
 * filtrata dal supervisor). Il gruppo si chiude con un secondo `docker exec` che manda
 * `SIGTERM` a `-pgid`, aspetta la grazia e manda `SIGKILL`.
 *
 * È lo stesso modello di `shared/src/process.ts`, applicato dall'altra parte del confine:
 * il pid del container non è il pid dell'host, quindi `endProcessGroup` da solo non basta.
 */

/** Prefisso della riga di protocollo che annuncia il pid del gruppo nel container. */
export const PID_MARKER_PREFIX = "__fuegolab_pgid__ ";

/** Grazia prima del `SIGKILL` dentro il container: la stessa dei residui dell'officina. */
export const AGENT_GROUP_GRACE_MS = 250;

/** Path del file del pid dentro il container: uno per esecuzione, in `/tmp` (non nel workspace). */
export function agentPidFile(id: string): string {
  return `/tmp/fuegolab-pgid-${id}`;
}

/**
 * Script che lancia il comando nel proprio gruppo/sessione (`setsid -w`) e lascia il pid.
 *
 * `$$` è letto **dopo** `setsid`: in `bash -c` il pid è quello del leader della nuova
 * sessione (pgid == pid), anche se `setsid` ha dovuto fare fork. `exec bash -lc "$2"`
 * sostituisce lo shell senza cambiare pid né gruppo, quindi tutti i figli del comando
 * restano nel gruppo.
 */
export const AGENT_WRAPPER_SCRIPT =
  `echo $$ > "$1"; printf '${PID_MARKER_PREFIX}%s\\n' "$$" >&2; exec bash -lc "$2"`;

/** Gli argomenti da accodare a `docker exec … <container>` per eseguire il comando. */
export function agentExecArgs(pidFile: string, cmd: string): string[] {
  return [
    "setsid",
    "-w",
    "bash",
    "-c",
    AGENT_WRAPPER_SCRIPT,
    "bash",
    pidFile,
    cmd,
  ];
}

/**
 * Script di chiusura del gruppo nel container. L'argomento è un pid numerico (dal verbo
 * `/kill`) oppure un file che contiene il pid (dalla chiusura interna del supervisor).
 * Idempotente: se il gruppo è già sparito esce 0; se il file non c'è non fa nulla.
 */
export const KILL_GROUP_SCRIPT = `
target=$1
if [[ $target =~ ^[0-9]+$ ]]; then
  pid=$target
else
  pid=$(cat "$target" 2>/dev/null) || exit 0
  rm -f "$target"
fi
[[ $pid =~ ^[0-9]+$ ]] || exit 0
kill -TERM -- "-$pid" 2>/dev/null || exit 0
i=0
while kill -0 -- "-$pid" 2>/dev/null && (( i < 25 )); do
  sleep 0.01
  i=$((i+1))
done
kill -KILL -- "-$pid" 2>/dev/null || true
i=0
while kill -0 -- "-$pid" 2>/dev/null && (( i < 25 )); do
  sleep 0.01
  i=$((i+1))
done
exit 0
`.trim();

/**
 * Filtro della riga `PID_MARKER_PREFIX<pid>` dallo stderr del comando: la toglie
 * dall'output dell'agente e chiama `onPid` una volta sola. Se il primo flusso non è la
 * riga attesa (es. `setsid` manca) lo restituisce intatto, senza mangiarsi l'errore.
 */
export class PidMarkerFilter {
  private buffer = "";
  private done = false;

  constructor(private readonly onPid: (pid: number) => void) {}

  push(text: string): string {
    if (this.done) return text;
    this.buffer += text;
    const newline = this.buffer.indexOf("\n");
    if (newline === -1) {
      if (this.buffer.length > PID_MARKER_PREFIX.length + 32) {
        const out = this.buffer;
        this.buffer = "";
        this.done = true;
        return out;
      }
      return "";
    }
    const line = this.buffer.slice(0, newline);
    const rest = this.buffer.slice(newline + 1);
    this.buffer = "";
    this.done = true;
    if (line.startsWith(PID_MARKER_PREFIX)) {
      const pid = Number(line.slice(PID_MARKER_PREFIX.length).trim());
      if (Number.isInteger(pid) && pid > 0) this.onPid(pid);
      return rest;
    }
    return `${line}\n${rest}`;
  }

  flush(): string {
    if (this.done || this.buffer.length === 0) return "";
    const out = this.buffer;
    this.buffer = "";
    this.done = true;
    return out;
  }
}
