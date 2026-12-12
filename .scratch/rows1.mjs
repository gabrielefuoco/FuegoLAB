import fs from "node:fs";

// ChatWorkspace: il selettore agente usa ListRow (è esattamente titolo + sottotitolo)
{
  const p = "web/src/core/chat/ChatWorkspace.tsx";
  let s = fs.readFileSync(p, "utf8");
  s = s.replace(
    `        <div className="divide-y divide-subtle">
          {agents.map((agent: AgentMeta) => (
            <button
              key={agent.id}
              type="button"
              onClick={() => void createChat(agent.id)}
              className="flex w-full flex-col gap-0.5 py-3 text-left transition-colors hover:bg-elevated"
            >
              <div className="text-body font-medium text-primary">
                {agent.name}
              </div>
              <div className="text-meta text-secondary">{agent.description}</div>
            </button>
          ))}
        </div>`,
    `        <div className="divide-y divide-subtle">
          {agents.map((agent: AgentMeta) => (
            <ListRow
              key={agent.id}
              title={agent.name}
              subtitle={agent.description}
              onClick={() => void createChat(agent.id)}
            />
          ))}
        </div>`,
  );
  if (!s.includes("<ListRow")) throw new Error("ListRow non inserito");
  fs.writeFileSync(p, s);
  console.log("ChatWorkspace: selettore agente → ListRow");
}
