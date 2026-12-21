import { useCallback, useEffect, useRef, useState } from "react";
import { DIFFICULTY_LABELS } from "./Admin";
import { ParticipantKind, Room, RoomEvent, Track } from "livekit-client";

const MIC_TAIL_MS = 900;
const MERGE_MS = 2500;

const icons = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  send: <path d="m4 4 16 8-16 8 3-8-3-8Zm3 8h13" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  file: <><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v5h5M10 13h4M10 17h4" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  download: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5M5 21h14" /></>,
  refresh: <><path d="M20 11a8 8 0 1 0 2 5" /><path d="M20 4v7h-7" /></>,
};

function Icon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>;
}

function initials(name) {
  return name.split(" ").slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function duration(startedAt) {
  if (!startedAt) return "00:00";
  const seconds = Math.floor((Date.now() - startedAt) / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function isAgent(participant) {
  return participant?.isAgent === true || participant?.kind === ParticipantKind.AGENT || String(participant?.identity || "").startsWith("agent");
}

// Accepts "Label: 28/35" lines as well as single-line markdown such as
// "- **Label (28/35):** ... **Strength:** ... **Improvements:** 1. ... 2. ...".
function parseDebrief(text) {
  const clean = text.replace(/\*\*/g, "");
  const scoreMatch = clean.match(/Analyst score:\s*(\d{1,3})\s*\/\s*100/i);
  const categories = [...clean.matchAll(/(?:^|[\n•-]\s*)([A-Z][^\n:()]{2,80}?)\s*(?:\((\d{1,3})\s*\/\s*(\d{1,3})\)\s*:|:\s*(\d{1,3})\s*\/\s*(\d{1,3}))/gm)]
    .filter((match) => !/analyst score/i.test(match[1]))
    .map((match) => ({ label: match[1].trim(), score: Number(match[2] ?? match[4]), total: Number(match[3] ?? match[5]) }));
  const strength = clean.match(/(?:strength|what worked)\s*:\s*(.+?)(?=\s*(?:improvements?|next steps?)\s*:|\n|$)/is)?.[1]?.trim();
  let improvements = [...clean.matchAll(/(?:improvement|next step)\s*:\s*([^\n]+)/gi)].map((match) => match[1].trim());
  const section = clean.match(/(?:improvements?|next steps?)\s*:\s*([\s\S]+)/i)?.[1];
  if (section && /(?:^|\s)\d[.)]\s/.test(section)) {
    improvements = section.split(/(?:^|\s)\d[.)]\s+/).map((item) => item.replace(/\s*Thank you\b[\s\S]*$/i, "").trim()).filter(Boolean);
  }
  return { score: scoreMatch?.[1] ?? "—", categories, strength, improvements, raw: text };
}

function messageRole(type) {
  if (type === "agent_response") return "client";
  if (type === "user_input") return "analyst";
  return "system";
}

export default function App() {
  const [session, setSession] = useState(null);
  const [messages, setMessages] = useState([]);
  const [connection, setConnection] = useState("loading");
  const [agentState, setAgentState] = useState("initializing");
  const [micOn, setMicOn] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [caseOpen, setCaseOpen] = useState(false);
  const [input, setInput] = useState("");
  const [notice, setNotice] = useState("");
  const [startedAt, setStartedAt] = useState(null);
  const [elapsed, setElapsed] = useState("00:00");
  const [debriefRequested, setDebriefRequested] = useState(false);
  const [debrief, setDebrief] = useState(null);

  const roomRef = useRef(null);
  const audioElementsRef = useRef([]);
  const noticeTimerRef = useRef(null);
  const voiceOnRef = useRef(voiceOn);
  const suppressAudioRef = useRef(false);

  const showNotice = useCallback((text) => {
    setNotice(text);
    window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 6000);
  }, []);

  const addMessage = useCallback((role, text, options = {}) => {
    const cleaned = text?.trim();
    if (!cleaned) return;
    setMessages((current) => {
      const now = Date.now();
      const normalized = cleaned.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
      const recent = current.slice(-6);
      if (role !== "system" && recent.some((message) => message.role === role && message.normalized === normalized && now - message.createdAt < 10000)) return current;
      const last = current.at(-1);
      if (role === "analyst" && last?.role === "analyst" && now - last.createdAt < MERGE_MS) {
        return [...current.slice(0, -1), { ...last, text: `${last.text} ${cleaned}`, createdAt: now }];
      }
      return [...current, { id: crypto.randomUUID(), role, text: cleaned, normalized, createdAt: now, typed: options.typed, speaker: options.speaker }];
    });
  }, []);

  const loadSession = useCallback(async () => {
    roomRef.current?.disconnect();
    audioElementsRef.current.forEach((element) => element.remove());
    audioElementsRef.current = [];
    setConnection("loading");
    setMessages([]);
    setAgentState("initializing");
    setMicOn(false);
    setDebriefRequested(false);
    setDebrief(null);
    suppressAudioRef.current = false;
    setStartedAt(null);
    setElapsed("00:00");
    try {
      const response = await fetch("/api/session");
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail || "Unable to prepare a new session.");
      setSession(payload);
      setConnection("ready");
    } catch (error) {
      setConnection("error");
      showNotice(error.message || "Unable to reach the practice server.");
    }
  }, [showNotice]);

  useEffect(() => { loadSession(); }, [loadSession]);
  useEffect(() => () => {
    roomRef.current?.disconnect();
    audioElementsRef.current.forEach((element) => element.remove());
    window.clearTimeout(noticeTimerRef.current);
  }, []);
  useEffect(() => {
    if (!startedAt || connection !== "connected") return undefined;
    setElapsed(duration(startedAt));
    const interval = window.setInterval(() => setElapsed(duration(startedAt)), 1000);
    return () => window.clearInterval(interval);
  }, [connection, startedAt]);
  useEffect(() => {
    voiceOnRef.current = voiceOn;
    audioElementsRef.current.forEach((element) => { element.muted = suppressAudioRef.current || !voiceOn; });
  }, [voiceOn]);

  const join = async () => {
    if (!session || connection === "connecting") return;
    let room;
    try {
      setConnection("connecting");
      room = new Room({ adaptiveStream: true, dynacast: true });
      roomRef.current = room;
      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio) return;
        const element = track.attach();
        element.muted = suppressAudioRef.current || !voiceOnRef.current;
        element.style.display = "none";
        document.body.appendChild(element);
        audioElementsRef.current.push(element);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((element) => element.remove()));
      room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        if (topic !== "transcript") return;
        try {
          const event = JSON.parse(new TextDecoder().decode(payload));
          if (event.type === "debrief") {
            setDebrief(parseDebrief(event.text || ""));
            setDebriefRequested(false);
            return;
          }
          addMessage(messageRole(event.type), event.text || "Transcript update", { speaker: event.speaker || participant?.name });
        } catch (error) { console.error("Could not process a transcript event", error); }
      });
      room.on(RoomEvent.ParticipantAttributesChanged, (changed, participant) => {
        if (isAgent(participant) && Object.hasOwn(changed || {}, "lk.agent.state")) setAgentState(changed["lk.agent.state"]);
      });
      room.on(RoomEvent.ParticipantConnected, (participant) => {
        if (isAgent(participant)) {
          setAgentState("listening");
          addMessage("system", `${session.scenario.avatar.name} joined the call.`);
        }
      });
      room.on(RoomEvent.ParticipantDisconnected, (participant) => {
        if (isAgent(participant)) addMessage("system", `${session.scenario.avatar.name} left the call.`);
      });
      room.on(RoomEvent.Disconnected, () => {
        setConnection("ended");
        setMicOn(false);
        setAgentState("ended");
      });
      await room.connect(session.livekitUrl, session.token);
      await room.startAudio();
      setConnection("connected");
      setStartedAt(Date.now());
      addMessage("system", "You joined with your microphone muted.");
      room.remoteParticipants.forEach((participant) => {
        if (isAgent(participant)) setAgentState(participant.attributes?.["lk.agent.state"] || "listening");
      });
    } catch (error) {
      room?.disconnect();
      roomRef.current = null;
      setConnection("ready");
      showNotice(`Could not connect: ${error.message || "unknown error"}. Check LiveKit and try again.`);
    }
  };

  const setMicrophone = async (enabled) => {
    const room = roomRef.current;
    if (!room || micBusy || connection !== "connected" || debriefRequested || debrief) return;
    setMicBusy(true);
    try {
      if (enabled) {
        await room.localParticipant.setMicrophoneEnabled(true);
        setMicOn(true);
      } else {
        setMicOn(false);
        await new Promise((resolve) => window.setTimeout(resolve, MIC_TAIL_MS));
        await room.localParticipant.setMicrophoneEnabled(false);
      }
    } catch {
      setMicOn(false);
      showNotice("Microphone access was not available. Allow it in your browser or type your reply instead.");
    } finally {
      setMicBusy(false);
    }
  };

  const sendTyped = async () => {
    const text = input.trim();
    if (!text || !roomRef.current || connection !== "connected" || debriefRequested || debrief) return;
    setInput("");
    addMessage("analyst", text, { typed: true, speaker: "You" });
    try {
      await roomRef.current.localParticipant.sendText(text, { topic: "lk.chat" });
    } catch {
      showNotice("Message did not send. Check your connection and try again.");
    }
  };

  const endAndDebrief = async () => {
    if (!roomRef.current || debriefRequested || debrief) return;
    if (micOn) await setMicrophone(false);
    setDebriefRequested(true);
    suppressAudioRef.current = true;
    audioElementsRef.current.forEach((element) => { element.muted = true; });
    try {
      await roomRef.current.localParticipant.sendText("End simulation. Please give me my debrief.", { topic: "lk.chat" });
    } catch {
      setDebriefRequested(false);
      showNotice("Could not request your debrief. Check your connection and try again.");
    }
  };

  useEffect(() => {
    const toggleMic = (event) => {
      if (event.code !== "Space" || event.repeat || connection !== "connected") return;
      if (["INPUT", "TEXTAREA", "BUTTON"].includes(document.activeElement?.tagName)) return;
      event.preventDefault();
      setMicrophone(!micOn);
    };
    document.addEventListener("keydown", toggleMic);
    return () => document.removeEventListener("keydown", toggleMic);
  }, [connection, micOn]);

  if (!session) {
    return <main className="loading-screen"><div className="loading-mark">P</div><p>{connection === "error" ? "Practice room unavailable" : "Preparing your practice room"}</p>{notice && <><small>{notice}</small><button className="button secondary" onClick={loadSession}>Try again</button></>}</main>;
  }

  const { avatar, stockCase } = session.scenario;
  const interactionLocked = connection !== "connected" || debriefRequested || Boolean(debrief);
  const statusLabels = { initializing: "Waiting for client", listening: "Listening", thinking: "Thinking", speaking: "Speaking", ended: "Call ended" };

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">P</span><span>Pitchroom</span><span className="brand-context">IB practice</span></div>
      <div className="topbar-actions">{session.settings && <span className={`mode-badge ${session.settings.difficulty}`} title="Set on the /admin page">{DIFFICULTY_LABELS[session.settings.difficulty] ?? session.settings.difficulty}{session.settings.interruptions !== "off" ? " · interrupts" : ""}</span>}<span className={`connection ${connection}`}><i />{connection === "connected" ? "Live session" : connection === "connecting" ? "Connecting" : "Ready to join"}</span><button className="icon-button" onClick={loadSession} title="Start a new practice session" aria-label="Start a new practice session"><Icon name="refresh" /></button></div>
    </header>

    <main className="workspace">
      <section className="session-panel">
        <div className="session-intro"><span className="eyebrow">Equity research simulation</span><h1>Pitch with clarity.</h1><p>Practice discovery, conviction, and balanced risk framing in a focused client conversation.</p></div>
        <div className="client-card"><div className={`profile-avatar ${agentState === "speaking" ? "speaking" : ""}`}>{initials(avatar.name)}</div><div><span className="eyebrow">Your client</span><strong>{avatar.name}</strong><p>{avatar.role}</p></div></div>
        <button className="case-toggle" onClick={() => setCaseOpen((open) => !open)} aria-expanded={caseOpen}><span><Icon name="file" /><span><b>Case materials</b><small>{stockCase.company} · {stockCase.ticker}</small></span></span><Icon name="chevron" /></button>
        {caseOpen && <CaseSheet stockCase={stockCase} onClose={() => setCaseOpen(false)} />}
        <div className="session-tips"><span className="eyebrow">Session guide</span><p>Use the microphone or type. Your microphone is muted when you join.</p><p>End the session whenever you are ready to receive your score.</p></div>
      </section>

      <section className="conversation-panel">
        <div className="call-header"><div className="call-person"><div className={`mini-avatar ${agentState === "speaking" ? "speaking" : ""}`}>{initials(avatar.name)}</div><div><strong>{avatar.name}</strong><span>{avatar.role}</span></div></div><div className="call-meta"><span className={`agent-state ${agentState}`}><i />{statusLabels[agentState] || agentState}</span><time>{elapsed}</time></div></div>
        <Transcript messages={messages} clientName={avatar.name} agentState={agentState} />
        {notice && <div className="notice" role="status">{notice}</div>}
        <Composer input={input} setInput={setInput} sendTyped={sendTyped} micOn={micOn} micBusy={micBusy} setMicrophone={setMicrophone} disabled={interactionLocked} voiceOn={voiceOn} setVoiceOn={setVoiceOn} endAndDebrief={endAndDebrief} debriefRequested={debriefRequested} leave={() => roomRef.current?.disconnect()} />
      </section>
    </main>
    {connection === "ready" && <JoinDialog avatar={avatar} join={join} />}
    {connection === "connecting" && <div className="dialog-backdrop"><div className="dialog compact"><span className="spinner" />Connecting to your practice room…</div></div>}
    {debrief && <Debrief debrief={debrief} onClose={() => setDebrief(null)} onNewSession={loadSession} />}
  </div>;
}

function CaseSheet({ stockCase, onClose }) {
  return <section className="case-sheet"><div className="case-sheet-header"><div><span className="eyebrow">Fictional training case</span><h2>{stockCase.company}</h2><p>{stockCase.ticker}</p></div><button className="icon-button" onClick={onClose} aria-label="Hide case materials"><Icon name="close" /></button></div><p className="case-business">{stockCase.business}</p><div className="thesis"><span>Investment thesis</span><p>{stockCase.investment_thesis}</p></div><dl className="facts">{Object.entries(stockCase.fictional_case_facts).map(([key, value]) => <div key={key}><dt>{key.replaceAll("_", " ")}</dt><dd>{value}</dd></div>)}</dl><Details title="Catalysts" items={stockCase.potential_catalysts} /><Details title="Risks to be ready for" items={stockCase.material_risks} /><div className="expectation"><b>A balanced pitch</b><p>{stockCase.balanced_pitch_expectation}</p></div></section>;
}

function Details({ title, items }) { return <details><summary>{title}<Icon name="chevron" size={16} /></summary><ul>{items.map((item) => <li key={item}>{item}</li>)}</ul></details>; }

function Transcript({ messages, clientName, agentState }) {
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, agentState]);
  return <div className="transcript" aria-live="polite">{messages.length === 0 && <div className="empty-transcript"><span className="empty-icon">✦</span><h2>Your conversation starts here</h2><p>Join the meeting when you are ready. {clientName} will open the discussion.</p></div>}{messages.map((message) => <article className={`message ${message.role}`} key={message.id}>{message.role !== "system" && <div className="message-meta"><span>{message.speaker || (message.role === "client" ? clientName : "You")}</span><time>{formatTime(message.createdAt)}</time>{message.typed && <em>Typed</em>}</div>}<p>{message.text}</p></article>)}{agentState === "thinking" && <div className="typing-indicator" aria-label={`${clientName} is thinking`}><i /><i /><i /></div>}<div ref={endRef} /></div>;
}

function Composer({ input, setInput, sendTyped, micOn, micBusy, setMicrophone, disabled, voiceOn, setVoiceOn, endAndDebrief, debriefRequested, leave }) {
  const micLabel = micOn ? "Mute microphone" : "Unmute microphone";
  return <footer className="composer"><div className="reply-row"><button className={`mic-button ${micOn ? "live" : ""} ${micBusy ? "busy" : ""}`} disabled={disabled || (micBusy && !micOn)} onClick={() => setMicrophone(!micOn)} aria-label={micLabel} title={`${micLabel} (Space)`}><Icon name="mic" size={26} />{!micOn && <span className="mic-slash" />}</button><div className="text-composer"><input value={input} disabled={disabled} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); sendTyped(); } }} placeholder="Type a message…" aria-label="Type your reply" /><button className="send-button" disabled={disabled || !input.trim()} onClick={sendTyped} aria-label="Send typed message"><Icon name="send" /></button></div></div><div className="composer-footer"><span className={`mic-hint ${micOn ? "live" : ""}`}>{micOn ? "Microphone is live" : micBusy ? "Finishing your last words…" : "Microphone is muted"}</span><div className="composer-actions"><label className="voice-toggle"><input type="checkbox" checked={voiceOn} onChange={(event) => setVoiceOn(event.target.checked)} disabled={disabled} /><span>Hear client voice</span></label><button className="text-button" disabled={disabled} onClick={endAndDebrief}>{debriefRequested ? "Preparing score…" : "End & get debrief"}</button><button className="text-button subtle" disabled={disabled} onClick={leave}>Leave</button></div></div></footer>;
}

function JoinDialog({ avatar, join }) { return <div className="dialog-backdrop"><div className="dialog"><span className="eyebrow">Ready to begin</span><div className="dialog-avatar">{initials(avatar.name)}</div><h2>Meet with {avatar.name}</h2><p>Your microphone starts muted. You can talk using the microphone, type a response, or do both.</p><ul><li>Practice discovery before pitching</li><li>Use the case materials whenever you need them</li><li>Request a score when the conversation ends</li></ul><button className="button primary" onClick={join}>Join practice session</button></div></div>; }

function Debrief({ debrief, onClose, onNewSession }) { return <div className="dialog-backdrop"><section className="debrief-card" role="dialog" aria-modal="true" aria-labelledby="debrief-title"><button className="icon-button close-debrief" onClick={onClose} aria-label="Close debrief"><Icon name="close" /></button><span className="eyebrow">Practice debrief</span><h2 id="debrief-title">Your score</h2><div className="score-orb"><strong>{debrief.score}</strong><span>/ 100</span></div>{debrief.categories.length > 0 ? <div className="score-list">{debrief.categories.map((category) => <div key={category.label}><div><span>{category.label}</span><b>{category.score}/{category.total}</b></div><progress value={category.score} max={category.total} /></div>)}</div> : <p className="debrief-note">{debrief.raw}</p>}{debrief.strength && <div className="feedback strength"><b>Strength</b><p>{debrief.strength}</p></div>}{debrief.improvements.slice(0, 2).map((improvement) => <div className="feedback" key={improvement}><b>Improve next</b><p>{improvement}</p></div>)}<div className="debrief-actions"><button className="button secondary" onClick={onClose}>Review transcript</button><button className="button primary" onClick={onNewSession}>Start another session</button></div></section></div>; }
