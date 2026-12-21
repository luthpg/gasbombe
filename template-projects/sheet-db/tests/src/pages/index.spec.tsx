import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useDraftStorage } from "@/hooks/useDraftStorage";
import SingleAssetPage from "@/pages/index";

describe("SingleAssetPage & useDraftStorage", () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it("初期画面に新規登録フォーム・既存資産編集ボタン・Diff 確認ボタンが表示されること", async () => {
    render(<SingleAssetPage />);
    expect(await screen.findByText("資産の新規登録")).toBeInTheDocument();
    expect(screen.getByText("既存資産を編集")).toBeInTheDocument();
    expect(screen.getByText("書き込み前 Diff を確認する")).toBeInTheDocument();
    expect(screen.getByText("CSV出力")).toBeInTheDocument();
  });

  it("useDraftStorage が初回マウントや clearDraft() 後に初期値を再保存しないこと", () => {
    const { result } = renderHook(() =>
      useDraftStorage("test_key", [{ name: "" }]),
    );
    expect(result.current.hasDraft).toBe(false);
    expect(window.localStorage.getItem("sheet_db_draft:test_key")).toBeNull();

    act(() => {
      result.current.setValue([{ name: "MacBook" }]);
    });
    expect(result.current.hasDraft).toBe(true);
    expect(window.localStorage.getItem("sheet_db_draft:test_key")).toContain(
      "MacBook",
    );

    act(() => {
      result.current.clearDraft();
    });
    expect(result.current.hasDraft).toBe(false);
    expect(window.localStorage.getItem("sheet_db_draft:test_key")).toBeNull();
  });
});
