import { describe, expect, it } from "vitest";
import {
  type AssetRecord,
  assetInputSchema,
  cloneAssetRecord,
} from "~/shared/schema";

describe("shared/schema", () => {
  it("有効な備品入力をパスすること", () => {
    const res = assetInputSchema.safeParse({
      assetName: "MacBook Pro 14",
      category: "PC",
      subCategory: "LAPTOP_MAC",
      serialNumber: "SN-001",
      status: "IN_USE",
      assignee: "user@example.com",
      location: "REMOTE",
      purchasedAt: "2026-04-01",
      purchasePrice: 280000,
      disposedAt: "",
      note: "開発用",
    });
    expect(res.success).toBe(true);
  });

  it("貸出中 (IN_USE) で利用者が空の場合はエラーになること", () => {
    const res = assetInputSchema.safeParse({
      assetName: "MacBook Pro 14",
      category: "PC",
      status: "IN_USE",
      assignee: "",
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0]?.path).toEqual(["assignee"]);
    }
  });

  it("廃棄済 (DISPOSED) で廃棄日が空または購入日より前の場合はエラーになること", () => {
    const missingDate = assetInputSchema.safeParse({
      assetName: "Old Monitor",
      category: "DISPLAY",
      status: "DISPOSED",
      disposedAt: "",
    });
    expect(missingDate.success).toBe(false);

    const invalidRange = assetInputSchema.safeParse({
      assetName: "Old Monitor",
      category: "DISPLAY",
      status: "DISPOSED",
      purchasedAt: "2026-05-01",
      disposedAt: "2026-04-01",
    });
    expect(invalidRange.success).toBe(false);
  });

  it("cloneAssetRecord は cloneable 項目のみ引き継ぎ固有項目をリセットすること", () => {
    const source: AssetRecord = {
      id: "AST-2026-0001",
      version: 3,
      assetName: "MacBook Pro 14",
      category: "PC",
      subCategory: "LAPTOP_MAC",
      serialNumber: "SN-UNIQUE-1",
      status: "IN_USE",
      assignee: "tanaka@example.com",
      location: "HQ_3F",
      purchasedAt: "2026-04-01",
      purchasePrice: 300000,
      disposedAt: "",
      note: "標準構成",
      isDeleted: false,
      createdAt: "2026-04-01T00:00:00Z",
      createdBy: "admin@example.com",
      updatedAt: "2026-04-02T00:00:00Z",
      updatedBy: "admin@example.com",
    };

    const cloned = cloneAssetRecord(source);
    expect(cloned.assetName).toBe("MacBook Pro 14");
    expect(cloned.category).toBe("PC");
    expect(cloned.purchasePrice).toBe(300000);
    expect(cloned.serialNumber).toBe("");
    expect(cloned.assignee).toBe("");
    expect(cloned.status).toBe("IN_STOCK");
    expect(cloned.disposedAt).toBe("");
  });
});
