import type { ValidationIssue } from "~/shared/types";

function withUniqueKeys(
  items: readonly ValidationIssue[],
): readonly { key: string; issue: ValidationIssue }[] {
  const seen = new Map<string, number>();
  return items.map((issue) => {
    const base = `${issue.severity}-${issue.clientRowIndex}-${issue.field}-${issue.code}-${issue.message}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, issue };
  });
}

export function ValidationBanner({
  issues,
}: {
  issues: readonly ValidationIssue[];
}) {
  if (issues.length === 0) return null;
  const errors = withUniqueKeys(issues.filter((i) => i.severity === "error"));
  const warnings = withUniqueKeys(
    issues.filter((i) => i.severity === "warning"),
  );

  return (
    <div className="validation-banner">
      {errors.length > 0 && (
        <div className="alert alert-error">
          <strong>入力エラー ({errors.length}件)</strong>
          <ul>
            {errors.map(({ key, issue: e }) => (
              <li key={key}>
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
            {warnings.map(({ key, issue: w }) => (
              <li key={key}>
                [行 #{w.clientRowIndex + 1} / {w.field}] {w.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
