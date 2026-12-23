import { useMemo, useState } from "react";
import type { AssetViewRecord } from "~/shared/schema";

export function RecordPicker({
  assets,
  onSelect,
  buttonLabel = "引用",
}: {
  assets: readonly AssetViewRecord[];
  onSelect: (record: AssetViewRecord) => void;
  buttonLabel?: string;
}) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === "") return assets.slice(0, 8);
    return assets
      .filter(
        (a) =>
          a.id.toLowerCase().includes(q) ||
          a.assetName.toLowerCase().includes(q) ||
          a.serialNumber.toLowerCase().includes(q) ||
          a.assignee.toLowerCase().includes(q),
      )
      .slice(0, 10);
  }, [assets, query]);

  return (
    <div className="picker-box">
      <input
        type="search"
        placeholder="既存資産を検索 (ID / 資産名 / シリアル / 利用者)..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="picker-list">
        {filtered.length === 0 ? (
          <p className="muted">該当する資産がありません</p>
        ) : (
          filtered.map((a) => (
            <div key={a.id} className="picker-item">
              <div>
                <strong>{a.id}</strong> {a.assetName}
                <div className="muted">
                  {a.categoryLabel} / {a.statusLabel}
                  {a.serialNumber ? ` / S/N: ${a.serialNumber}` : ""}
                </div>
              </div>
              <button
                type="button"
                className="btn-xs"
                onClick={() => onSelect(a)}
              >
                {buttonLabel}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
