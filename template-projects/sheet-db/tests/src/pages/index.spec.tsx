import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import SingleAssetPage from "@/pages/index";

describe("SingleAssetPage", () => {
  afterEach(() => {
    cleanup();
  });

  it("初期画面に新規登録フォームと Diff 確認ボタンが表示されること", async () => {
    render(<SingleAssetPage />);
    expect(await screen.findByText("資産の新規登録")).toBeInTheDocument();
    expect(screen.getByText("書き込み前 Diff を確認する")).toBeInTheDocument();
    expect(screen.getByText("CSV出力")).toBeInTheDocument();
  });
});
