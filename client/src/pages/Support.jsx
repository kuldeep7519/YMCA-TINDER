import React, { useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import axiosClient from "../utils/axiosClient";
import { createSocketConnection } from "../utils/socket";
import { formatRelativeTime } from "../utils/notificationMeta";
import {
  ArrowLeft,
  ShieldCheck,
  Send,
  CheckCircle2,
  Sparkles,
  MessageSquareHeart,
} from "lucide-react";

const QUICK_TOPICS = [
  "🐛 I found a bug in the app",
  "🛡️ Report a fake or suspicious account",
  "💡 I have a feature suggestion",
  "❓ Question about my profile or matches",
];

const Support = () => {
  const loggedInUser = useSelector((store) => store.user);
  const navigate = useNavigate();

  const [messages, setMessages] = useState([]);
  const [threadStatus, setThreadStatus] = useState("open");
  const [loading, setLoading] = useState(true);
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const endRef = useRef(null);

  const appendUniqueMessage = (incoming) => {
    if (!incoming) return;
    setMessages((prev) => {
      if (incoming._id && prev.some((m) => m._id === incoming._id)) {
        return prev;
      }
      return [...prev, incoming];
    });
  };

  useEffect(() => {
    if (!loggedInUser?._id) return;

    let active = true;
    const loadThread = async () => {
      try {
        setLoading(true);
        const res = await axiosClient.get("/support/thread");
        if (active && res.data?.success) {
          setMessages(res.data.messages || []);
          setThreadStatus(res.data.status || "open");
        }
      } catch {
        if (active) setErrorMsg("Unable to load support conversation right now.");
      } finally {
        if (active) setLoading(false);
      }
    };

    loadThread();

    const socket = createSocketConnection();
    const handleSupportMessage = (payload) => {
      if (!active || !payload?.message) return;
      if (payload.userId?.toString() === loggedInUser._id?.toString()) {
        appendUniqueMessage(payload.message);
        if (payload.status) setThreadStatus(payload.status);
      }
    };

    socket.on("supportMessage", handleSupportMessage);
    return () => {
      active = false;
      socket.off("supportMessage", handleSupportMessage);
    };
  }, [loggedInUser?._id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const handleSend = async (e, overrideText = null) => {
    if (e) e.preventDefault();
    const textToSend = (overrideText ?? inputText).trim();
    if (!textToSend || sending) return;

    try {
      setSending(true);
      setErrorMsg("");
      const res = await axiosClient.post("/support/message", { text: textToSend });
      if (res.data?.success && res.data.message) {
        appendUniqueMessage(res.data.message);
        setThreadStatus(res.data.status || "open");
        if (overrideText === null) setInputText("");
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || "Failed to send message. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-4 py-3 sm:py-6 flex flex-col min-h-[calc(100dvh-10rem)] sm:min-h-[calc(100vh-9rem)]">
      {/* Header Card */}
      <div className="bg-[#111422] border border-purple-500/30 rounded-t-3xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 shadow-lg">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors flex-shrink-0"
            title="Go Back"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#6366F1] via-[#A855F7] to-[#EC4899] flex items-center justify-center shadow-lg shadow-purple-500/25 flex-shrink-0">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-black text-white truncate">
                YMCA Match Support
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-purple-500/20 border border-purple-500/30 text-purple-300 text-[10px] font-bold uppercase tracking-wider">
                Official
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Direct 1-on-1 Campus Helpdesk & Feedback
            </p>
          </div>
        </div>

        <span
          className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border flex items-center gap-1 flex-shrink-0 ${
            threadStatus === "resolved"
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : "bg-sky-500/15 text-sky-300 border-sky-500/30"
          }`}
        >
          <CheckCircle2 className="w-3 h-3" />
          {threadStatus === "resolved" ? "Resolved" : "Active"}
        </span>
      </div>

      {/* Messages Body */}
      <div className="flex-1 bg-[#0C0F1C] border-x border-white/10 p-4 sm:p-5 overflow-y-auto max-h-[60vh] space-y-3">
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3">
            <span className="loading loading-spinner loading-md text-purple-500" />
            <p className="text-xs text-slate-400">Connecting to YMCA Support...</p>
          </div>
        ) : messages.length === 0 ? (
          <div className="py-8 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center mx-auto text-purple-300">
              <MessageSquareHeart className="w-7 h-7" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="text-base font-extrabold text-white">
                Hi {loggedInUser?.firstName || "there"}! How can we help?
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                This is the official support channel for JC Bose UST students. Report bugs, request help, or share feedback directly with the founder.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {QUICK_TOPICS.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => handleSend(null, topic)}
                  className="px-3.5 py-2 rounded-2xl bg-[#15192B] hover:bg-purple-500/20 border border-white/10 hover:border-purple-500/40 text-xs font-semibold text-slate-200 transition-all"
                >
                  {topic}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isStudent = msg.senderRole === "student";
            return (
              <div
                key={msg._id || idx}
                className={`flex flex-col ${isStudent ? "items-end" : "items-start"}`}
              >
                {!isStudent && (
                  <span className="text-[10px] font-bold text-purple-300 mb-1 flex items-center gap-1 px-1">
                    <ShieldCheck className="w-3 h-3 text-purple-400" />
                    YMCA Match Team
                  </span>
                )}
                <div
                  className={`max-w-[85%] sm:max-w-[75%] px-4 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed break-words shadow-md ${
                    isStudent
                      ? "bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white rounded-br-sm"
                      : "bg-[#171A2B] border border-purple-500/25 text-slate-100 rounded-bl-sm"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                </div>
                <span className="text-[10px] text-slate-500 mt-1 px-1">
                  {formatRelativeTime(msg.createdAt)}
                </span>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Input Footer */}
      <form
        onSubmit={(e) => handleSend(e)}
        className="bg-[#111422] border border-white/10 rounded-b-3xl p-3 sm:p-4 space-y-2 shadow-xl"
      >
        {errorMsg && (
          <p className="text-xs text-rose-400 px-1">{errorMsg}</p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            maxLength={2000}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Write a message to YMCA Match Support..."
            className="flex-1 bg-[#171A2B] border border-white/10 focus:border-purple-500 rounded-2xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none resize-none"
          />
          <button
            type="submit"
            disabled={sending || !inputText.trim()}
            className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white font-bold text-xs sm:text-sm shadow-lg shadow-purple-500/25 hover:opacity-95 disabled:opacity-50 flex items-center gap-1.5 transition-all flex-shrink-0"
          >
            {sending ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </>
            )}
          </button>
        </div>
        <div className="flex items-center justify-between text-[10px] text-slate-500 px-1">
          <span className="flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-purple-400" />
            Replies also notify your Bell inbox
          </span>
          <span>{inputText.length}/2000</span>
        </div>
      </form>
    </div>
  );
};

export default Support;
