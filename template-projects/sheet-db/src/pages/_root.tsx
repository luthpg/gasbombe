import { useNavigate } from "@ciderjs/city-gas/react";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const navigate = useNavigate();

  return (
    <div className="app-shell">
      <header className="top-nav">
        <button type="button" onClick={() => navigate("/")}>
          登録・編集
        </button>
        <button type="button" onClick={() => navigate("/bulk")}>
          一括入力
        </button>
        <button type="button" onClick={() => navigate("/history")}>
          履歴・復元
        </button>
        <button type="button" onClick={() => navigate("/settings")}>
          設定・診断
        </button>
      </header>
      <main className="main-content">{children}</main>
    </div>
  );
}
