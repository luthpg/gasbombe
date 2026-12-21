import { describe, expect, it } from "vitest";
import { computeRecordDiff } from "~/shared/diff";

describe("shared/diff", () => {
  it("変更されたフィールドのみを正確に抽出すること", () => {
    const res = computeRecordDiff(
      {
        assetName: "MacBook Pro",
        status: "IN_STOCK",
        assignee: "",
        purchasePrice: 250000,
      },
      {
        assetName: "MacBook Pro",
        status: "IN_USE",
        assignee: "sato@example.com",
        purchasePrice: 250000,
      },
    );

    expect(res.changedFields).toEqual(["status", "assignee"]);
    expect(res.diffs.status).toEqual({ before: "IN_STOCK", after: "IN_USE" });
    expect(res.diffs.assignee).toEqual({
      before: "",
      after: "sato@example.com",
    });
  });
});
