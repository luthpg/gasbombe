import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 入力途中のデータや一時失敗時のバッチ内容を localStorage へ自動保存・復元するフック。
 * - 初回マウント直後の未編集状態や clearDraft() 直後の初期値再保存を防止する。
 * - 復元時は任意のバリデータで壊れた JSON やスキーマ不一致を弾く。
 */
export function useDraftStorage<T>(
  key: string,
  initialValue: T,
  validate?: (raw: unknown) => raw is T,
) {
  const storageKey = `sheet_db_draft:${key}`;
  const isDirtyRef = useRef(false);

  const [value, setValueState] = useState<T>(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved != null) {
        const parsed: unknown = JSON.parse(saved);
        if (validate == null || validate(parsed)) {
          return parsed as T;
        }
      }
    } catch {
      // Ignore storage errors
    }
    return initialValue;
  });

  const [hasDraft, setHasDraft] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved == null) return false;
      if (validate == null) return true;
      return validate(JSON.parse(saved));
    } catch {
      return false;
    }
  });

  const setValue = useCallback((next: T | ((prev: T) => T)) => {
    isDirtyRef.current = true;
    setValueState(next);
  }, []);

  useEffect(() => {
    if (!isDirtyRef.current) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
      setHasDraft(true);
    } catch {
      // Ignore quota errors
    }
  }, [storageKey, value]);

  const clearDraft = useCallback(() => {
    isDirtyRef.current = false;
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
    setValueState(initialValue);
    setHasDraft(false);
  }, [initialValue, storageKey]);

  return { value, setValue, hasDraft, clearDraft };
}
