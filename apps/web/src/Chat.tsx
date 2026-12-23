import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

type Exchange = { message: string; reply: string; tools: string[] };
import type { Order } from "@twiggy/shared";
import { Voice } from "./Voice.js";

export function Chat({ order }: { order?: Order }) {
  const cache = useQueryClient();
  const id = order?.orderId;
  const activeOrder =
    !!order && !["CANCELLED", "DELIVERED"].includes(order.status);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    setOffline(false);
    if (!id || !activeOrder) return;
    const feed = new EventSource("/api/orders/" + id + "/events");
    feed.onmessage = (event) => {
      const update: Order = JSON.parse(event.data);
      if (update.orderId !== id) return;
      setOffline(false);
      cache.setQueryData<Order[]>(["orders"], (rows) =>
        rows?.map((row) => (row.orderId === id ? update : row)),
      );
      if (
        !update.canCancel &&
        ["DELIVERED", "CANCELLED"].includes(update.status)
      )
        feed.close();
    };
    feed.onerror = () => setOffline(true);
    return () => feed.close();
  }, [cache, id, activeOrder]);
  const [messages, set] = useState<Exchange[]>([]);
  const [mode, label] = useState("");
  const [turn, next] = useState<string>();
  const [busy, wait] = useState(false);
  const [draft, type] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const saved = sessionStorage.getItem("genie-turn");
    if (saved) {
      wait(true);
      fetch("/api/chat/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turn: saved }),
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) {
            sessionStorage.removeItem("genie-turn");
            return;
          }
          const { history }: { history: string[] } = await r.json();
          next(saved);
          set(
            history.flatMap((message, i) =>
              i % 2 ? [] : [{ message, reply: history[i + 1], tools: [] }],
            ),
          );
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) wait(false);
        });
    }
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);
  async function send(message: string) {
    if (!message.trim() || busy) return;
    sessionStorage.removeItem("genie-turn");
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    type("");
    next(undefined);
    const current: Exchange = { message, reply: "", tools: [] };
    const paint = () =>
      set([...messages.slice(-19), { ...current, tools: [...current.tools] }]);
    paint();
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ message, turn }),
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
      });
      if (!r.ok || !r.body)
        throw Error(
          r.status === 409
            ? "Chat expired. Ask for a fresh preview."
            : r.status === 429
              ? "Please wait a minute and try again."
              : "Unable to reach Genie.",
        );
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "",
        finished = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === "mode") label(event.mode);
          if (event.type === "tool")
            current.tools.push(event.name.replaceAll("_", " "));
          if (event.type === "delta") current.reply += event.text;
          if (event.type === "done") {
            current.reply = event.text;
            next(event.turn);
            sessionStorage.setItem("genie-turn", event.turn);
            finished = true;
          }
          if (event.type === "error") {
            current.reply = event.text;
            finished = true;
          }
          paint();
        }
      }
      if (!finished)
        throw Error("Chat interrupted. Check your cart before trying again.");
    } catch (e) {
      if (!controller.signal.aborted) {
        current.reply = e instanceof Error ? e.message : "Chat failed.";
        paint();
      }
    } finally {
      if (!controller.signal.aborted) {
        await Promise.all(
          ["cart", "orders"].map((key) =>
            cache.invalidateQueries({ queryKey: [key] }),
          ),
        );
        wait(false);
      }
    }
  }
  return (
    <section className="genie" aria-label="Genie chat">
      <div className="chatTitle">
        <b>✦ Ask Genie</b>
        <small>{mode}</small>
        {messages.length > 0 && (
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              sessionStorage.removeItem("genie-turn");
              set([]);
              next(undefined);
              type("");
            }}
          >
            New chat
          </button>
        )}
      </div>
      {order && (
        <div role="status" className="orderPulse">
          #{order.orderId.slice(0, 8)} · ₹{order.total} ·{" "}
          {order.status.replaceAll("_", " ")}{" "}
          {offline && activeOrder && " · Reconnecting…"}
        </div>
      )}
      {!messages.length ? (
        <div className="prompts">
          {[
            "Find paneer",
            "Spicy under ₹300 in 30 minutes",
            "Show my cart",
            "My usual",
            "What should I eat now?",
            "₹300 se kam teekha paneer dikhao",
          ].map((q) => (
            <button key={q} onClick={() => send(q)}>
              {q}
            </button>
          ))}
        </div>
      ) : (
        <div className="log" role="log" ref={log}>
          {messages.map((m, i) => (
            <div key={i}>
              <div className="human">{m.message}</div>
              {!!m.tools.length && (
                <div className="trace">
                  {m.tools.map((t, j) => (
                    <span key={j}>{t}</span>
                  ))}
                </div>
              )}
              <div className="answer">{m.reply || "Working…"}</div>
            </div>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft.trim());
        }}
      >
        <input
          aria-label="Message Genie"
          placeholder="What are you craving?"
          maxLength={700}
          value={draft}
          onChange={(e) => type(e.target.value)}
        />
        <button disabled={busy || !draft.trim()}>Send</button>
      </form>
      <Voice draft={type} reply={messages.at(-1)?.reply ?? ""} busy={busy} />
    </section>
  );
}
