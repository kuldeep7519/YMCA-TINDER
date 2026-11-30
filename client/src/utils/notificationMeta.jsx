import React from "react";
import {
  Megaphone,
  Flame,
  AlertTriangle,
  Lightbulb,
  Heart,
  Zap,
  Sparkles,
  Bell,
} from "lucide-react";

const TYPE_META = {
  announcement: {
    label: "Announcement",
    badgeClass: "bg-purple-500/20 text-purple-300 border-purple-500/30",
    avatarClass: "from-indigo-600 via-purple-600 to-pink-600",
    borderClass: "border-purple-500/35 hover:border-purple-400/60",
    Icon: Megaphone,
  },
  campus: {
    label: "Campus Alert",
    badgeClass: "bg-pink-500/20 text-pink-300 border-pink-500/30",
    avatarClass: "from-pink-600 via-rose-600 to-amber-500",
    borderClass: "border-pink-500/35 hover:border-pink-400/60",
    Icon: Flame,
  },
  warning: {
    label: "Safety Notice",
    badgeClass: "bg-amber-500/20 text-amber-300 border-amber-500/30",
    avatarClass: "from-amber-500 via-orange-600 to-rose-600",
    borderClass: "border-amber-500/40 hover:border-amber-400/70",
    Icon: AlertTriangle,
  },
  tip: {
    label: "Campus Tip",
    badgeClass: "bg-sky-500/20 text-sky-300 border-sky-500/30",
    avatarClass: "from-cyan-500 via-sky-600 to-indigo-600",
    borderClass: "border-sky-500/35 hover:border-sky-400/60",
    Icon: Lightbulb,
  },
  match: {
    label: "New Match",
    badgeClass: "bg-rose-500/20 text-rose-300 border-rose-500/30",
    avatarClass: "from-rose-500 via-pink-600 to-purple-600",
    borderClass: "border-rose-500/40 hover:border-rose-400/70",
    Icon: Heart,
  },
  superlike: {
    label: "Super Like",
    badgeClass: "bg-amber-500/20 text-amber-300 border-amber-500/30",
    avatarClass: "from-amber-400 via-orange-500 to-pink-600",
    borderClass: "border-amber-500/40 hover:border-amber-400/70",
    Icon: Zap,
  },
  like: {
    label: "New Like",
    badgeClass: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/30",
    avatarClass: "from-fuchsia-500 via-purple-600 to-indigo-600",
    borderClass: "border-fuchsia-500/35 hover:border-fuchsia-400/60",
    Icon: Sparkles,
  },
  system: {
    label: "System",
    badgeClass: "bg-slate-500/20 text-slate-300 border-slate-500/30",
    avatarClass: "from-slate-600 via-indigo-600 to-purple-600",
    borderClass: "border-white/20 hover:border-purple-400/50",
    Icon: Bell,
  },
};

export const getNotificationMeta = (type) => TYPE_META[type] || TYPE_META.announcement;

export const isSafeInternalRoute = (link) =>
  typeof link === "string" && /^\/(?!\/)[a-zA-Z0-9_/?=&%-]*$/.test(link.trim());

export const formatRelativeTime = (dateValue) => {
  if (!dateValue) return "Just now";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(dateValue).getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(dateValue).toLocaleDateString([], { day: "numeric", month: "short" });
};
