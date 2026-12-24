import { useCallback, useEffect, useRef, useState } from "react";

import type { ChatMessage } from "@/lib/radio-chat";

type ChatState = {
  messages: ChatMessage[];
  pinnedId: string | null;
  unread: number;
  live: boolean;
  error: string | null;
  members: string[];
  aiMuted: boolean;
  aiThinking: boolean;
  aiRequestId: string | null;
};

const empty: ChatState = {
  messages: [],
  pinnedId: null,
  unread: 0,
  live: false,
  error: null,
  members: [],
  aiMuted: false,
  aiThinking: false,
  aiRequestId: null,
};

export function useRadioChat(input: {
  token: string;
  identity: string | null;
  watching: boolean;
}) {
  const [state, setState] = useState<ChatState>(empty);
  const seenAt = useRef(0);
  const watching = useRef(input.watching);
  watching.current = input.watching;
  const identity = input.identity;

  const applyHistory = useCallback(
    (messages: ChatMessage[], pinnedId: string | null, markRead: boolean) => {
      setState((current) => {
        const last = messages[messages.length - 1];
        const lastAt = last?.at ?? seenAt.current;
        let unread = current.unread;
        if (markRead || watching.current) {
          unread = 0;
          seenAt.current = Math.max(seenAt.current, lastAt);
        } else if (last && last.from !== identity && lastAt > seenAt.current) {
          unread = messages.filter((item) => item.at > seenAt.current && item.from !== identity).length;
        }
        return { ...current, messages, pinnedId, unread, live: current.live, error: null };
      });
    },
    [identity],
  );

  const refresh = useCallback(async () => {
    if (!input.token) return;
    try {
      const response = await fetch(`/api/radio-chat?token=${encodeURIComponent(input.token)}`, {
        headers: { accept: "application/json", authorization: `Bearer ${input.token}` },
      });
      const body = (await response.json()) as {
        ok?: boolean;
        messages?: ChatMessage[];
        pinnedId?: string | null;
        error?: string;
        members?: string[];
        aiMuted?: boolean;
        aiThinking?: boolean;
        aiRequestId?: string | null;
      };
      if (!response.ok || !body.ok || !Array.isArray(body.messages)) {
        setState((current) => ({ ...current, error: body.error ?? "unavailable" }));
        return;
      }
      applyHistory(body.messages, body.pinnedId ?? null, watching.current);
      setState((current) => ({
        ...current,
        members: Array.isArray(body.members) ? body.members : current.members,
        aiMuted: body.aiMuted === true,
        aiThinking: body.aiThinking === true,
        aiRequestId: body.aiRequestId ?? null,
      }));
    } catch {
      setState((current) => ({ ...current, error: "unavailable" }));
    }
  }, [applyHistory, input.token]);

  useEffect(() => {
    if (!input.token) {
      setState(empty);
      seenAt.current = 0;
      return;
    }
    void refresh();
    const poll = window.setInterval(() => void refresh(), 4_000);
    return () => window.clearInterval(poll);
  }, [input.token, refresh]);

  useEffect(() => {
    if (!input.token || typeof WebSocket === "undefined") return;
    let closed = false;
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    const connect = () => {
      if (closed) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(
        `${protocol}//${window.location.host}/api/radio-chat-ws?token=${encodeURIComponent(input.token)}`,
      );
      socket.onopen = () => setState((current) => ({ ...current, live: true }));
      socket.onmessage = () => {
        void refresh();
      };
      socket.onclose = () => {
        setState((current) => ({ ...current, live: false }));
        if (!closed) retry = window.setTimeout(connect, 3_000);
      };
      socket.onerror = () => {
        try {
          socket?.close();
        } catch {
          /* ignore */
        }
      };
    };
    connect();
    return () => {
      closed = true;
      if (retry) window.clearTimeout(retry);
      try {
        socket?.close();
      } catch {
        /* ignore */
      }
    };
  }, [input.token, refresh]);

  useEffect(() => {
    if (!input.watching) return;
    setState((current) => {
      const last = current.messages[current.messages.length - 1];
      if (last) seenAt.current = Math.max(seenAt.current, last.at);
      return { ...current, unread: 0 };
    });
  }, [input.watching, state.messages]);

  return { ...state, refresh };
}
