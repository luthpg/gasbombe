import { useCallback, useEffect, useState } from "react";

/**
 * 入力途中のデータや一時失敗時のバッチ内容を localStorage へ自動保存・復元するフック。
 */
export function useDraftStorage<T>(key: string, initialValue: T) {
  const storageKey = `sheet_db_draft:${key}`;

  const [value, setValue] = useState<T>(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved != null) {
        return JSON.parse(saved) as T;
      }
    } catch {
      // Ignore storage errors
    }
    return initialValue;
  });

  const [hasDraft, setHasDraft] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(storageKey) != null;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
      setHasDraft(true);
    } catch {
      // Ignore quota errors
    }
  }, [storageKey, value]);

  const clearDraft = useCallback(() => {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
    setValue(initialValue);
    setHasDraft(false);
  }, [initialValue, storageKey]);

  return { value, setValue, hasDraft, clearDraft };
}
