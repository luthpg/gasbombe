declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Google Apps Script SlackApp Library (`SlackApp`)
     * @scriptId 1on93YOYfSmV92R5q59NpKmsyWIQD8qnoLYk-gkQBI92C58SPyA2x1-bq
     * @see https://github.com/soundTricker/SlackApp
     */
    namespace SlackApp {
      interface SlackResponse {
        ok: boolean;
        error?: string;
        [key: string]: unknown;
      }

      interface PostMessageOptions {
        username?: string;
        as_user?: boolean;
        parse?: "full" | "none";
        link_names?: number;
        attachments?: string;
        blocks?: string;
        unfurl_links?: boolean;
        unfurl_media?: boolean;
        icon_url?: string;
        icon_emoji?: string;
        thread_ts?: string;
        reply_broadcast?: boolean;
        [key: string]: unknown;
      }

      interface SlackClient {
        apiTest(params?: Record<string, unknown>): SlackResponse;
        authTest(): SlackResponse;
        channelsHistory(
          channelId: string,
          optParams?: Record<string, unknown>,
        ): SlackResponse;
        channelsInfo(channelId: string): SlackResponse;
        channelsInvite(channelId: string, userId: string): SlackResponse;
        channelsJoin(channelName: string): SlackResponse;
        channelsKick(channelId: string, userId: string): SlackResponse;
        channelsLeave(channelId: string): SlackResponse;
        channelsList(optIsExcludeArchived?: boolean): SlackResponse;
        channelsMark(channelId: string, timestamp: string): SlackResponse;
        channelsSetPurpose(channelId: string, purpose: string): SlackResponse;
        channelsSetTopic(channelId: string, topic: string): SlackResponse;
        chatDelete(channelId: string, timestamp: string): SlackResponse;
        chatPostMessage(
          channelId: string,
          text: string,
          option?: PostMessageOptions,
        ): SlackResponse;
        chatUpdate(
          channelId: string,
          timestamp: string,
          text: string,
        ): SlackResponse;
        emojiList(): SlackResponse;
        filesInfo(
          fileId: string,
          option?: Record<string, unknown>,
        ): SlackResponse;
        filesList(option?: Record<string, unknown>): SlackResponse;
        filesUpload(
          fileBlob: GoogleAppsScript.Base.Blob,
          option?: Record<string, unknown>,
        ): SlackResponse;
        groupsCreate(name: string): SlackResponse;
        groupsCreateChild(channelId: string): SlackResponse;
        groupsHistory(
          channelId: string,
          option?: Record<string, unknown>,
        ): SlackResponse;
        groupsInvite(channelId: string, userId: string): SlackResponse;
        groupsKick(channelId: string, userId: string): SlackResponse;
        groupsLeave(channelId: string): SlackResponse;
        groupsList(optIsExcludeArchived?: boolean): SlackResponse;
        groupsMark(channelId: string, timestamp: string): SlackResponse;
        groupsSetPurpose(channelId: string, purpose: string): SlackResponse;
        groupsSetTopic(channelId: string, topic: string): SlackResponse;
        imHistory(
          channelId: string,
          option?: Record<string, unknown>,
        ): SlackResponse;
        imList(): SlackResponse;
        imMark(channelId: string, timestamp: string): SlackResponse;
        presenceSetAway(): SlackResponse;
        presenceSetActive(): SlackResponse;
        searchAll(
          query: string,
          option?: Record<string, unknown>,
        ): SlackResponse;
        searchFiles(
          query: string,
          option?: Record<string, unknown>,
        ): SlackResponse;
        searchMessages(
          query: string,
          option?: Record<string, unknown>,
        ): SlackResponse;
        starsList(option?: Record<string, unknown>): SlackResponse;
        usersInfo(userId: string): SlackResponse;
        usersList(): SlackResponse;
        usersSetActive(): SlackResponse;
        saveAccessToken(code: string): string | undefined;
        getAuthorizeUrl(
          callback: string,
          optArg?: Record<string, unknown>,
        ): string;
        getCallbackURL(
          callback: string,
          optArg?: Record<string, unknown>,
        ): string;
      }

      function create(token: string): SlackClient;
      function createByClientId(
        team: string,
        clientId: string,
        clientSecret: string,
        scopes: string[],
        option?: Record<string, unknown>,
      ): SlackClient;
    }
  }
}
