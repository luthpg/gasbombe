import type { ValidationIssue } from "~/shared/types";

export function ValidationBanner({
  issues,
}: {
  issues: readonly ValidationIssue[];
}) {
  if (issues.length === 0) return null;
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");

  return (
    <div className="validation-banner">
      {errors.length > 0 && (
        <div className="alert alert-error">
          <strong>入力エラー ({errors.length}件)</strong>
          <ul>
            {errors.map((e, idx) => (
              <li key={`${e.clientRowIndex}-${e.field}-${idx}`}>
                [行 #{e.clientRowIndex + 1} / {e.field}] {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="alert alert-warn">
          <strong>警告 ({warnings.length}件)</strong>
          <ul>
            {warnings.map((w, idx) => (
              <li key={`${w.clientRowIndex}-${w.field}-${idx}`}>
                [行 #{w.clientRowIndex + 1} / {w.field}] {w.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
