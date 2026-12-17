import { vi } from "vitest";

const DEFAULT_MESSAGE_DATE = "2026-01-01T00:00:00.000Z";

export interface FakeGmailMessageInput {
  readonly id: string;
  readonly subject: string;
  readonly body: string;
  readonly htmlBody?: string;
  readonly from?: string;
  readonly to?: string;
  readonly cc?: string;
  readonly date?: Date;
  readonly unread?: boolean;
  readonly attachments?: readonly GoogleAppsScript.Gmail.GmailAttachment[];
}

export interface FakeGmailMessageHandle {
  readonly message: GoogleAppsScript.Gmail.GmailMessage;
  readonly markRead: ReturnType<typeof vi.fn<() => void>>;
  readonly markUnread: ReturnType<typeof vi.fn<() => void>>;
  readonly isUnread: () => boolean;
}

export interface FakeGmailThreadOptions {
  readonly id?: string;
  readonly inInbox?: boolean;
}

export interface FakeGmailThreadHandle {
  readonly thread: GoogleAppsScript.Gmail.GmailThread;
  readonly messages: readonly FakeGmailMessageHandle[];
  readonly labels: Set<string>;
  readonly moveToArchive: ReturnType<typeof vi.fn<() => void>>;
  readonly moveToTrash: ReturnType<typeof vi.fn<() => void>>;
  readonly isInInbox: () => boolean;
}

/**
 * `GmailMessage` の主要メソッドと未読・既読状態を再現する軽量フェイク。
 */
export function createFakeGmailMessage(
  input: FakeGmailMessageInput,
): FakeGmailMessageHandle {
  let unread = input.unread ?? true;
  const markRead = vi.fn<() => void>(() => {
    unread = false;
  });
  const markUnread = vi.fn<() => void>(() => {
    unread = true;
  });
  const date = input.date ?? new Date(DEFAULT_MESSAGE_DATE);
  const attachments = input.attachments ? [...input.attachments] : [];

  const message = {
    getId: () => input.id,
    getSubject: () => input.subject,
    getPlainBody: () => input.body,
    getBody: () => input.htmlBody ?? input.body,
    getFrom: () => input.from ?? "sender@example.com",
    getTo: () => input.to ?? "recipient@example.com",
    getCc: () => input.cc ?? "",
    getDate: () => date,
    getAttachments: () => [...attachments],
    isUnread: () => unread,
    markRead: () => {
      markRead();
      return message;
    },
    markUnread: () => {
      markUnread();
      return message;
    },
  } as unknown as GoogleAppsScript.Gmail.GmailMessage;

  return {
    message,
    markRead,
    markUnread,
    isUnread: () => unread,
  };
}

/**
 * `GmailThread` のメッセージ配列・未読状態・ラベル・アーカイブ操作を再現する軽量フェイク。
 */
export function createFakeGmailThread(
  inputs: readonly (FakeGmailMessageInput | FakeGmailMessageHandle)[],
  options?: FakeGmailThreadOptions,
): FakeGmailThreadHandle {
  const handles: FakeGmailMessageHandle[] = inputs.map((item) =>
    "message" in item ? item : createFakeGmailMessage(item),
  );
  const threadId =
    options?.id ??
    (handles[0] != null ? `thread-${handles[0].message.getId()}` : "thread-1");
  const labels = new Set<string>();
  let inInbox = options?.inInbox ?? true;

  const moveToArchive = vi.fn<() => void>(() => {
    inInbox = false;
  });
  const moveToTrash = vi.fn<() => void>(() => {
    inInbox = false;
  });

  const thread = {
    getId: () => threadId,
    getMessages: () => handles.map((h) => h.message),
    getMessageCount: () => handles.length,
    getFirstMessageSubject: () => handles[0]?.message.getSubject() ?? "",
    isUnread: () => handles.some((h) => h.isUnread()),
    markRead: () => {
      for (const handle of handles) {
        handle.message.markRead();
      }
      return thread;
    },
    markUnread: () => {
      for (const handle of handles) {
        handle.message.markUnread();
      }
      return thread;
    },
    addLabel: (label: GoogleAppsScript.Gmail.GmailLabel) => {
      labels.add(label.getName());
      return thread;
    },
    removeLabel: (label: GoogleAppsScript.Gmail.GmailLabel) => {
      labels.delete(label.getName());
      return thread;
    },
    getLabels: () =>
      Array.from(labels, (name) => ({
        getName: () => name,
      })) as unknown as GoogleAppsScript.Gmail.GmailLabel[],
    moveToArchive: () => {
      moveToArchive();
      return thread;
    },
    moveToTrash: () => {
      moveToTrash();
      return thread;
    },
    isInInbox: () => inInbox,
  } as unknown as GoogleAppsScript.Gmail.GmailThread;

  return {
    thread,
    messages: handles,
    labels,
    moveToArchive,
    moveToTrash,
    isInInbox: () => inInbox,
  };
}
