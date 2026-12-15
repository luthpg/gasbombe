import { runSafeJob } from "@/lib/batch";

export interface FormSubmitSummary {
  readonly fields: Readonly<Record<string, string>>;
  readonly fieldCount: number;
}

/**
 * スプレッドシート連携フォームの回答トリガー（SheetsOnFormSubmit）処理の雛形。
 */
export function executeFormSubmitJob(
  e: GoogleAppsScript.Events.SheetsOnFormSubmit,
): FormSubmitSummary {
  return runSafeJob("formSubmit", () => {
    const namedValues = e?.namedValues ?? {};
    const fields: Record<string, string> = {};

    for (const [key, values] of Object.entries(namedValues)) {
      fields[key] = Array.isArray(values) ? values.join(", ") : String(values);
    }

    const fieldCount = Object.keys(fields).length;
    console.log(
      `[automation] Form submission received (${fieldCount} fields).`,
    );

    return {
      fields,
      fieldCount,
    };
  });
}
