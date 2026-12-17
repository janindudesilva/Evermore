import { useState } from "react";

export default function GarmentColoursField({ colours, onChange }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");

  function add() {
    const colour = draft.trim().replace(/\s+/g, " ");
    if (!/^\p{L}[\p{L}\p{M}\p{N} -]{0,47}$/u.test(colour)) return setError("Enter a colour name.");
    if (colours.some((name) => name.toLowerCase() === colour.toLowerCase())) return setError("That colour is already on this garment.");
    onChange([...colours, colour]);
    setDraft("");
    setError("");
  }

  return (
    <div className="space-y-2">
      <label htmlFor="garment-colour" className="block text-xs font-medium">Colours</label>
      <div className="flex gap-2">
        <input id="garment-colour" value={draft} maxLength={48} placeholder="e.g. Black"
          onChange={(event) => { setDraft(event.target.value); setError(""); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              add();
            }
          }}
          className="min-w-0 flex-1 rounded-xl border border-line bg-paper px-3 py-2 text-xs" />
        <button type="button" onClick={add} className="rounded-xl border border-line bg-paper px-3 py-2 text-xs hover:border-gold">Add</button>
      </div>
      {error && <p role="alert" className="text-xs text-wine">{error}</p>}
      <ul className="flex flex-wrap gap-2">
        {colours.map((colour) => (
          <li key={colour}>
            <button type="button" aria-label={`Remove ${colour}`} onClick={() => { onChange(colours.filter((name) => name !== colour)); setError(""); }}
              className="rounded-full border border-line bg-paper px-3 py-1.5 text-xs hover:border-wine">
              {colour} <span aria-hidden="true">×</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
