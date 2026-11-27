// The gear in the top bar: daemon settings (GET/PUT /api/v1/settings). A daemon without the route
// (older build) gets a plain sentence instead of the controls.
import { useEffect, useRef, useState } from "react";
import type { Settings as SettingsT } from "../../shared/api";
import { ApiError, api, Unauthorized } from "../client";

type Load = { status: "loading" } | { status: "missing" } | { status: "error"; message: string } | { status: "ok"; s: SettingsT };

export function SettingsButton({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" className={`btn btn-sm w-7 px-0 ${open ? "btn-on" : ""}`} aria-label="Settings" aria-expanded={open} title="Settings" onClick={() => setOpen(!open)}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4">
          <circle cx="8" cy="8" r="2.2" />
          <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" strokeLinecap="round" />
        </svg>
      </button>
      {open ? <Panel onUnauthorized={onUnauthorized} /> : null}
    </div>
  );
}

function Panel({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [saving, setSaving] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const fail = (e: unknown) => {
    if (e instanceof Unauthorized) return onUnauthorized();
    if (e instanceof ApiError && e.status === 404) return setLoad({ status: "missing" });
    setLoad({ status: "error", message: e instanceof Error ? e.message : String(e) });
  };
  useEffect(() => {
    api
      .settings()
      .then((s) => setLoad({ status: "ok", s }))
      .catch(fail);
    api.launchOptions().then((o) => setModels(o.models), () => {});
  }, []);

  const save = (next: SettingsT) => {
    setSaving(true);
    api
      .putSettings(next)
      .then((s) => setLoad({ status: "ok", s }))
      .catch(fail)
      .finally(() => setSaving(false));
  };

  return (
    <div className="surface enter absolute top-9 right-0 z-30 w-[21rem] px-4 py-3.5 text-[13px]" role="dialog" aria-label="Settings">
      <p className="text-[13.5px] font-semibold text-white">Settings</p>
      {load.status === "loading" ? <p className="mt-2 text-ink-3">Loading…</p> : null}
      {load.status === "missing" ? <p className="mt-2 text-ink-2">This daemon has no settings yet. Update Foreman and restart it to change digests here.</p> : null}
      {load.status === "error" ? <p className="mt-2 text-[#ffa3b1]">{`Couldn't load settings: ${load.message}`}</p> : null}
      {load.status === "ok" ? <Fields s={load.s} saving={saving} save={save} models={models} /> : null}
    </div>
  );
}

function Fields({ s, saving, save, models }: { s: SettingsT; saving: boolean; save: (s: SettingsT) => void; models: string[] }) {
  const modelList = [...new Set([s.briefing_model, ...models.filter((m) => !m.includes("["))])];
  return (
    <div className="mt-3 space-y-4">
      <label className="flex items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-ink">AI digests (uses Claude usage)</span>
          <span className="mt-0.5 block text-[12px] text-ink-3">Summarise each finished turn with a small model instead of rules.</span>
        </span>
        <input type="checkbox" role="switch" className="switch mt-0.5" checked={s.model_digests} disabled={saving} onChange={(e) => save({ ...s, model_digests: e.target.checked })} />
      </label>
      <div className="block">
        <span className="block text-ink">Idle after</span>
        <span className="mt-0.5 block text-[12px] text-ink-3">An unread finished turn older than this drops to Idle.</span>
        <NumberField value={s.stale_after_hours} unit="hours" max={720} disabled={saving} onSave={(n) => save({ ...s, stale_after_hours: n })} />
      </div>
      <div className="border-t border-line pt-3.5">
        <span className="block text-ink">Briefing</span>
        <span className="mt-0.5 block text-[12px] text-ink-3">
          {`A note above the board ranking what needs you, with a suggested answer for each. Every briefing and every question uses Claude usage on ${s.briefing_model}.`}
        </span>
        <div className="seg mt-2" role="group" aria-label="Briefing">
          {(["off", "manual", "auto"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={s.briefing === m} disabled={saving} onClick={() => save({ ...s, briefing: m })}>
              {m === "off" ? "Off" : m === "manual" ? "On request" : "Automatic"}
            </button>
          ))}
        </div>
        <span className="mt-1.5 block text-[12px] text-ink-3">
          {s.briefing === "auto"
            ? "Refreshes when what needs you changes, while Foreman is open in a browser."
            : s.briefing === "manual"
              ? "Only when you press Brief me."
              : "No briefings, no questions."}
        </span>
        {s.briefing !== "off" ? (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[12px] text-ink-2">Model</span>
              <select className="field mt-1 h-7 py-0 text-[12.5px]" value={s.briefing_model} disabled={saving} onChange={(e) => save({ ...s, briefing_model: e.target.value })}>
                {modelList.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            {s.briefing === "auto" ? (
              <div className="block">
                <span className="block text-[12px] text-ink-2">At most every</span>
                <NumberField value={s.briefing_min_minutes} unit="min" max={1440} disabled={saving} onSave={(n) => save({ ...s, briefing_min_minutes: n })} />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A number saved on blur or Enter; a bad entry snaps back to the saved value. */
function NumberField({ value, unit, max, disabled, onSave }: { value: number; unit: string; max: number; disabled: boolean; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <span className="mt-1 flex items-center gap-2">
      <input
        type="number"
        min={1}
        max={max}
        className="field h-7 w-20 py-0 tabular-nums"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const n = Number(text);
          if (Number.isFinite(n) && n > 0 && n <= max && n !== value) onSave(n);
          else setText(String(value));
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      <span className="text-ink-2">{unit}</span>
    </span>
  );
}
