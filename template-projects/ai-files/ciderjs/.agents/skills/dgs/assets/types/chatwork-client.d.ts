declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Chatwork Client for Google Apps Script (`ChatWorkClient`)
     * @scriptId 1nf253qsOnZ-RcdcFu1Y2v4pGwTuuDxN5EbuvKEZprBWg764tjwA5fLav
     * @see https://github.com/chatwork/chatwork-client-gas
     */
    namespace ChatWorkClient {
      interface FactoryConfig {
        token: string;
      }

      interface SendMessageParams {
        room_id: string | number;
        body: string;
        self_unread?: 0 | 1;
      }

      interface SendTaskParams {
        room_id: string | number;
        body: string;
        to_id_list: (string | number)[];
        limit?: number;
        limit_type?: "none" | "date" | "time";
      }

      interface RoomTaskQueryParams {
        account_id?: string | number;
        assigned_by_account_id?: string | number;
        status?: "open" | "done";
      }

      interface MyTaskQueryParams {
        assigned_by_account_id?: string | number;
        status?: "open" | "done";
      }

      interface ChatWorkInstance {
        getRooms(): Record<string, unknown>[] | false;
        getRoomInfo(room_id: string | number): Record<string, unknown> | false;
        sendMessage(params: SendMessageParams): { message_id: string } | false;
        sendMessageToMyChat(message: string): { message_id: string } | false;
        getMessages(
          room_id: string | number,
          force?: 0 | 1,
        ): Record<string, unknown>[] | false;
        sendTask(params: SendTaskParams): { task_ids: number[] } | false;
        getRoomTasks(
          room_id: string | number,
          params?: RoomTaskQueryParams,
        ): Record<string, unknown>[] | false;
        getMyTasks(
          params?: MyTaskQueryParams,
        ): Record<string, unknown>[] | false;
        post(endpoint: string, post_data?: Record<string, unknown>): unknown;
        put(endpoint: string, put_data?: Record<string, unknown>): unknown;
        get(endpoint: string, get_data?: Record<string, unknown>): unknown;
      }

      function factory(config: FactoryConfig): ChatWorkInstance;
    }
  }
}
