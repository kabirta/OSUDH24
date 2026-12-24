import { useState } from "react";
import type { DeliveryArea } from "../lib/types";
import { isWestBengalPin, WEST_BENGAL_ONLY_MESSAGE } from "../../shared/delivery-region.mjs";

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
      <h2>West Bengal area labels (optional)</h2>
      <p>
        Every valid West Bengal delivery PIN is accepted. Save optional area
        names here for reference; these labels do not limit delivery coverage.
      </p>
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
            if (!isWestBengalPin(match[1])) {
              setError(`PIN ${match[1]} is not a supported West Bengal PIN. ${WEST_BENGAL_ONLY_MESSAGE}`);
              return;
            }
            parsed.push({ id: match[1], name: match[2].trim() });
          }
          if (new Set(parsed.map((area) => area.id)).size !== parsed.length) {
            setError("Remove duplicate PIN codes before saving.");
            return;
          }
          if (await onSave(parsed))
            setDraft(
              parsed.map((area) => `${area.id}, ${area.name}`).join("\n"),
            );
        }}
      >
        <label htmlFor="delivery-area-list">
          West Bengal PIN code, area name — one per line
        </label>
        <textarea
          id="delivery-area-list"
          rows={9}
          value={draft}
          disabled={busy}
          maxLength={12000}
          placeholder="Enter West Bengal PIN codes and optional area names"
          onChange={(event) => setDraft(event.target.value)}
          aria-describedby="delivery-area-help"
        />
        <small id="delivery-area-help">
          Up to 100 West Bengal labels. For example: 700001, Central Kolkata.
          Clearing labels does not change delivery coverage.
        </small>
        {error && (
          <p role="alert" className="admin-alert">
            {error}
          </p>
        )}
        <button className="admin-primary" disabled={busy}>
          {busy ? "Saving…" : "Save area labels"}
        </button>
      </form>
      <h3>
        {areas.length} saved area {areas.length === 1 ? "label" : "labels"}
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
