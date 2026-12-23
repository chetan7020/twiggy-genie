import { useEffect, useRef, useState } from "react";

type Recognition = {
  lang: string;
  start(): void;
  abort(): void;
  onresult: (event: {
    results: ArrayLike<ArrayLike<{ transcript: string }>>;
  }) => void;
  onerror: () => void;
  onend: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
const browser = window as SpeechWindow;
const Recognizer = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
export function Voice({
  draft,
  reply,
  busy,
}: {
  draft: (s: string) => void;
  reply: string;
  busy: boolean;
}) {
  const mic = useRef<Recognition | null>(null);
  const [listening, listen] = useState(false);
  const [notice, notify] = useState("");
  const supported = "speechSynthesis" in window;
  useEffect(
    () => () => {
      mic.current?.abort();
      if (supported) speechSynthesis.cancel();
    },
    [supported],
  );
  function record() {
    if (!Recognizer) return;
    if (mic.current) {
      mic.current.abort();
      return;
    }
    if (supported) speechSynthesis.cancel();
    const session = new Recognizer();
    session.lang = "en-IN";
    session.onresult = (e) => draft(e.results[0][0].transcript.slice(0, 700));
    session.onerror = () =>
      notify(
        "Voice input stopped. Check microphone access or type your request.",
      );
    session.onend = () => {
      mic.current = null;
      listen(false);
    };
    notify("");
    try {
      session.start();
      mic.current = session;
      listen(true);
    } catch {
      notify("Voice input is unavailable. Type your request.");
    }
  }
  return (
    <div className="voice">
      {Recognizer && (
        <button className="link" disabled={busy} onClick={record}>
          {listening ? "Stop mic" : "Use mic"}
        </button>
      )}
      {supported && reply && (
        <button
          className="link"
          disabled={busy || listening}
          onClick={() => {
            if (speechSynthesis.speaking) {
              speechSynthesis.cancel();
              return;
            }
            const utterance = new SpeechSynthesisUtterance(reply);
            utterance.lang = "en-IN";
            speechSynthesis.speak(utterance);
          }}
        >
          Read aloud / stop
        </button>
      )}
      <small role="status">
        {notice ||
          (listening ? "Listening… Review the text before sending." : "")}
      </small>
    </div>
  );
}
