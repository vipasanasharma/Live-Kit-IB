import { useEffect, useState } from "react";

const DIFFICULTIES = [
  { value: "supportive", label: "Supportive", hint: "Patient and encouraging; gives hints when the analyst struggles." },
  { value: "standard", label: "Standard", hint: "Direct, time-conscious and politely skeptical." },
  { value: "tough", label: "Tough", hint: "Presses for figures and shows impatience with vague answers." },
  { value: "aggressive", label: "Aggressive", hint: "Blunt and combative; challenges every claim. Stays professional." },
];

const INTERRUPTIONS = [
  { value: "off", label: "Off", hint: "Waits until the analyst finishes speaking." },
  { value: "occasional", label: "Occasional", hint: "Cuts in after about 45 words or 18 seconds of talking." },
  { value: "frequent", label: "Frequent", hint: "Cuts in after about 22 words or 9 seconds of talking." },
];

export const DIFFICULTY_LABELS = Object.fromEntries(DIFFICULTIES.map((d) => [d.value, d.label]));

function Segmented({ name, options, value, onChange }) {
  const active = options.find((option) => option.value === value);
  return <fieldset className="admin-field"><legend>{name}</legend><div className="segmented" role="radiogroup" aria-label={name}>{options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={value === option.value} className={value === option.value ? "active" : ""} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>{active && <p className="admin-hint">{active.hint}</p>}</fieldset>;
}

export default function Admin() {
  const [settings, setSettings] = useState(null);
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    fetch("/api/admin/settings")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then(({ passwordRequired, ...rest }) => { setSettings(rest); setNeedsPassword(passwordRequired); })
      .catch((error) => setStatus(`Could not load settings (${error.message}). Is the API running?`));
  }, []);

  const update = (key, value) => { setSettings((current) => ({ ...current, [key]: value })); setStatus(""); };

  const save = async (event) => {
    event.preventDefault();
    setStatus("Saving…");
    const response = await fetch("/api/admin/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...(password ? { "X-Admin-Password": password } : {}) },
      body: JSON.stringify(settings),
    }).catch(() => null);
    if (response?.ok) setStatus("Saved. Applies to the next practice session.");
    else if (response?.status === 401) { setNeedsPassword(true); setStatus("Incorrect admin password."); }
    else setStatus("Could not save settings. Check that the API is running.");
  };

  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">P</span><span>Pitchroom</span><span className="brand-context">Admin</span></div><div className="topbar-actions"><a className="admin-link" href="/">Open practice room →</a></div></header>
    <main className="admin-page">
      <span className="eyebrow">Trainer settings</span>
      <h1>Client behaviour</h1>
      <p className="admin-lead">These settings shape how the client avatar behaves. They apply to every session started after you save.</p>
      {!settings ? <p className="admin-hint">{status || "Loading…"}</p> : <form className="admin-card" onSubmit={save}>
        <Segmented name="Difficulty" options={DIFFICULTIES} value={settings.difficulty} onChange={(value) => update("difficulty", value)} />
        <Segmented name="Interruptions while the analyst is speaking" options={INTERRUPTIONS} value={settings.interruptions} onChange={(value) => update("interruptions", value)} />
        <label className="admin-toggle"><input type="checkbox" checked={settings.speak_debrief} onChange={(event) => update("speak_debrief", event.target.checked)} /><span><b>Read the debrief aloud</b><small>When off, the score card appears straight away without the client speaking it.</small></span></label>
        <p className="admin-hint">Interruptions respond to the microphone only; typed messages are never cut off.</p>
        {needsPassword && <label className="admin-password"><span>Admin password</span><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" /></label>}
        <div className="admin-actions"><span className="admin-status" role="status">{status}</span><button className="button primary" type="submit">Save settings</button></div>
      </form>}
    </main>
  </div>;
}
