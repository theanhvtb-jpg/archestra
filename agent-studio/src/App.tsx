import { useEffect, useRef, useState } from "react";
import { Markdown } from "./Markdown";
import { Office3D } from "./Office3D";
import { useStudio } from "./useStudio";

const EXAMPLES = [
  "Lên ý tưởng và kịch bản video TikTok 60 giây giới thiệu quán cà phê sách ở Đà Lạt",
  "Lập kế hoạch kênh YouTube review đồ công nghệ giá rẻ cho sinh viên trong tháng đầu",
  "Làm chiến dịch ra mắt khóa học online 'Excel cho dân văn phòng'",
];

type Tab = "result" | "agent" | "log";

export function App() {
  const { state, submit } = useStudio();
  const [brief, setBrief] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("result");
  const logEnd = useRef<HTMLDivElement>(null);

  useEffect(() => logEnd.current?.scrollIntoView({ block: "end" }), [state.log.length, tab]);

  const select = (id: string) => {
    setSelected(id || null);
    if (id) setTab("agent");
  };

  if (!state.team) {
    return <div className="loading">{state.error ?? "Đang mở cửa studio…"}</div>;
  }

  const team = state.team;
  const agent = selected ? team.agents.find((a) => a.id === selected) : null;
  const agentState = agent ? state.agents[agent.id] : null;
  const nameOf = (id: string) => team.agents.find((a) => a.id === id)?.name ?? id;

  return (
    <div className="app">
      <section className="stage">
        <Office3D
          team={team}
          agents={state.agents}
          handoffs={state.handoffs}
          selected={selected}
          onSelect={select}
        />
        <div className="stage-header">
          <div className="brand">{team.studioName}</div>
          <div className="tagline">{team.tagline}</div>
        </div>
        <div className="ticker">
          {state.running
            ? `● ${state.log[state.log.length - 1]?.text ?? "Đang làm việc…"}`
            : `${team.agents.length} agent sẵn sàng nhận lệnh — bấm vào một agent để xem chi tiết`}
        </div>
      </section>

      <aside className="panel">
        <header className="panel-head">
          <h1>Bảng điều khiển</h1>
          <span className={`mode ${state.mode}`} title={state.mode === "demo" ? "Đặt ANTHROPIC_API_KEY để chạy thật" : ""}>
            {state.mode === "live" ? "Claude · Live" : "Demo"}
          </span>
        </header>

        <form
          className="brief"
          onSubmit={(e) => {
            e.preventDefault();
            if (brief.trim() && !state.running) {
              submit(brief.trim());
              setTab("result");
            }
          }}
        >
          <textarea
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="Giao việc cho đội… (Ctrl+Enter để gửi)"
            rows={3}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
            }}
          />
          <div className="brief-row">
            <div className="chips">
              {EXAMPLES.map((x) => (
                <button type="button" key={x} className="chip" onClick={() => setBrief(x)} title={x}>
                  {x.slice(0, 28)}…
                </button>
              ))}
            </div>
            <button className="primary" disabled={state.running || !brief.trim()}>
              {state.running ? "Đang làm…" : "Giao việc"}
            </button>
          </div>
        </form>

        {state.error && <div className="error">{state.error}</div>}

        {state.plan && (
          <div className="plan">
            <div className="plan-summary">{state.plan.summary}</div>
            <ol>
              {state.plan.stages.map((s, i) => (
                <li key={i}>
                  <div className="stage-title">{s.title}</div>
                  <div className="stage-tasks">
                    {s.tasks.map((t) => {
                      const st = state.agents[t.agent_id]?.status ?? "idle";
                      return (
                        <button key={t.agent_id} className={`task ${st}`} onClick={() => select(t.agent_id)} title={t.task}>
                          {nameOf(t.agent_id)}
                        </button>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        <nav className="tabs">
          <button className={tab === "result" ? "on" : ""} onClick={() => setTab("result")}>
            Kết quả
          </button>
          <button className={tab === "agent" ? "on" : ""} onClick={() => setTab("agent")}>
            {agent ? agent.name : "Agent"}
          </button>
          <button className={tab === "log" ? "on" : ""} onClick={() => setTab("log")}>
            Nhật ký
          </button>
        </nav>

        <div className="tab-body">
          {tab === "result" &&
            (state.final ? (
              <Markdown text={state.final} />
            ) : state.running ? (
              <Markdown text={state.agents[team.agents.find((a) => a.coordinator)?.id ?? ""]?.output || "_Đội đang làm việc. Bản tổng hợp sẽ xuất hiện ở đây._"} />
            ) : (
              <p className="muted">Giao một việc để bắt đầu. Bản tổng hợp cuối cùng của đội sẽ hiện ở đây.</p>
            ))}

          {tab === "agent" &&
            (agent && agentState ? (
              <div>
                <div className="agent-head">
                  <span className="dot big" style={{ background: agent.color }} />
                  <div>
                    <div className="agent-name">{agent.name}</div>
                    <div className="muted">{agent.role}</div>
                  </div>
                </div>
                <p className="muted small">{agent.expertise}</p>
                {agentState.task && (
                  <p className="small">
                    <strong>Việc hiện tại:</strong> {agentState.task}
                  </p>
                )}
                {agentState.output ? <Markdown text={agentState.output} /> : <p className="muted">Chưa có kết quả.</p>}
              </div>
            ) : (
              <p className="muted">Bấm vào một agent trong văn phòng để xem họ đang làm gì.</p>
            ))}

          {tab === "log" && (
            <ul className="log">
              {state.log.map((l, i) => (
                <li key={i}>
                  <time>{new Date(l.at).toLocaleTimeString("vi-VN")}</time> {l.text}
                </li>
              ))}
              <div ref={logEnd} />
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
