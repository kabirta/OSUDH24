import { useState } from "react";
import type { DeliveryArea } from "../lib/types";

interface Props {
  areas: DeliveryArea[];
  busy: boolean;
  onSave: (areas: DeliveryArea[]) => Promise<boolean>;
}

export function DeliveryAreas({ areas, busy, onSave }: Props) {
  const [draft, setDraft] = useState(
    areas.map((area) => `${area.id}, ${area.name}`).join("\n"),
  );
  const [error, setError] = useState("");
  return (
    <div className="delivery-areas-editor">
      <h2>Allowed delivery areas</h2>
      <p>
        Customers can order only when their delivery-address PIN code appears
        here. Changes apply to new orders immediately after saving.
      </p>
      {!areas.length && (
        <p role="status" className="admin-alert">
          No delivery areas are allowed yet. New orders are blocked until you
          add an area.
        </p>
      )}
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setError("");
          const lines = draft
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          if (lines.length > 100) {
            setError("Add up to 100 delivery areas.");
            return;
          }
          const parsed: DeliveryArea[] = [];
          for (const line of lines) {
            const match = /^([1-9][0-9]{5})\s*,\s*(.+)$/.exec(line);
            if (!match || match[2].length > 100) {
              setError(
                "Use one six-digit PIN and area name per line, separated by a comma. Area names can contain up to 100 characters.",
              );
              return;
            }
            parsed.push({ id: match[1], name: match[2].trim() });
          }
          if (new Set(parsed.map((area) => area.id)).size !== parsed.length) {
            setError("Remove duplicate PIN codes before saving.");
            return;
          }
          if (
            !parsed.length &&
            !window.confirm(
              "Remove all delivery areas? This will block all new orders until an area is added.",
            )
          )
            return;
          if (await onSave(parsed))
            setDraft(
              parsed.map((area) => `${area.id}, ${area.name}`).join("\n"),
            );
        }}
      >
        <label htmlFor="delivery-area-list">
          PIN code, area name — one per line
        </label>
        <textarea
          id="delivery-area-list"
          rows={9}
          value={draft}
          disabled={busy}
          maxLength={12000}
          placeholder="Enter your allowed PIN codes and area names"
          onChange={(event) => setDraft(event.target.value)}
          aria-describedby="delivery-area-help"
        />
        <small id="delivery-area-help">
          Up to 100 areas. For example: 700001, Central Kolkata. Only add areas
          you serve.
        </small>
        {error && (
          <p role="alert" className="admin-alert">
            {error}
          </p>
        )}
        <button className="admin-primary" disabled={busy}>
          {busy ? "Saving…" : "Save delivery areas"}
        </button>
      </form>
      <h3>
        {areas.length} allowed {areas.length === 1 ? "area" : "areas"}
      </h3>
      <ul>
        {areas.map((area) => (
          <li key={area.id}>
            <strong>{area.id}</strong> — {area.name}
          </li>
        ))}
      </ul>
    </div>
  );
}
