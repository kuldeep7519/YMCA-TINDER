import React, { useEffect, useState, useRef } from "react";
import { Link } from "react-router-dom";
import { useSelector, useDispatch } from "react-redux";
import axiosClient from "../utils/axiosClient";
import { addUser } from "../utils/userSlice";
import { createSocketConnection } from "../utils/socket";
import { YMCA_BRANCHES, YEARS } from "../utils/constants";
import { getNotificationMeta, formatRelativeTime } from "../utils/notificationMeta";
import {
  ShieldAlert,
  ShieldCheck,
  Ban,
  Trash2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Users,
  Clock,
  Sparkles,
  ArrowLeft,
  KeyRound,
  RefreshCw,
  Search,
  Bell,
  Megaphone,
  Send,
  RotateCcw,
  X,
  MessageSquare,
} from "lucide-react";

const AdminDashboard = () => {
  const dispatch = useDispatch();
  const loggedInUser = useSelector((store) => store.user);

  // Auth gate state (uses verified HttpOnly session cookie — no sessionStorage secrets)
  const [checkingSession, setCheckingSession] = useState(!loggedInUser);
  const [manuallyLocked, setManuallyLocked] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");
  const [passcodeError, setPasscodeError] = useState("");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [verifyingKey, setVerifyingKey] = useState(false);

  // Dashboard data state
  const [activeTab, setActiveTab] = useState("pending"); // "pending" | "all_reports" | "banned" | "all_users"
  const [stats, setStats] = useState({
    totalReports: 0,
    pendingReports: 0,
    reviewedReports: 0,
    dismissedReports: 0,
    totalUsers: 0,
    bannedUsers: 0,
    unreadSupportThreads: 0,
    onlineUsersCount: 0,
  });
  const [reports, setReports] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [showOnlineOnly, setShowOnlineOnly] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [loadingData, setLoadingData] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  // Modals state
  const [confirmBanModal, setConfirmBanModal] = useState(null); // { user, isBanning: boolean }
  const [banReasonInput, setBanReasonInput] = useState("");
  const [confirmDeleteModal, setConfirmDeleteModal] = useState(null); // user object
  const [actionLoading, setActionLoading] = useState(false);

  // Admin Notification Composer & History state
  const [notifTargetType, setNotifTargetType] = useState("all"); // "all" | "branch" | "year" | "single"
  const [notifTargetBranch, setNotifTargetBranch] = useState(YMCA_BRANCHES[0]);
  const [notifTargetYear, setNotifTargetYear] = useState(YEARS[0]);
  const [notifSelectedUser, setNotifSelectedUser] = useState(null);
  const [notifUserSearch, setNotifUserSearch] = useState("");
  const [notifSearchResults, setNotifSearchResults] = useState([]);
  const [searchingNotifUsers, setSearchingNotifUsers] = useState(false);
  const [notifType, setNotifType] = useState("announcement");
  const [notifSenderLabel, setNotifSenderLabel] = useState("YMCA Match HQ");
  const [notifTitle, setNotifTitle] = useState("");
  const [notifMessage, setNotifMessage] = useState("");
  const [notifLink, setNotifLink] = useState("");
  const [sendingNotif, setSendingNotif] = useState(false);
  const [notifHistory, setNotifHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Admin 2-Way Support Inbox state
  const [supportThreads, setSupportThreads] = useState([]);
  const [loadingSupportThreads, setLoadingSupportThreads] = useState(false);
  const [activeSupportUserId, setActiveSupportUserId] = useState(null);
  const [activeSupportStudent, setActiveSupportStudent] = useState(null);
  const [supportMessages, setSupportMessages] = useState([]);
  const [activeSupportStatus, setActiveSupportStatus] = useState("open");
  const [loadingSupportChat, setLoadingSupportChat] = useState(false);
  const [supportReplyText, setSupportReplyText] = useState("");
  const [sendingSupportReply, setSendingSupportReply] = useState(false);
  const activeSupportUserIdRef = useRef(null);
  const supportEndRef = useRef(null);

  useEffect(() => {
    activeSupportUserIdRef.current = activeSupportUserId;
  }, [activeSupportUserId]);

  useEffect(() => {
    if (activeTab === "support") {
      supportEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [supportMessages.length, activeTab]);

  // Helper
  const toastTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = (msg) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3500);
  };

  // Hydrate Redux user on direct /admin visits so authorized admins aren't treated as logged out
  useEffect(() => {
    if (loggedInUser) {
      setCheckingSession(false);
      return;
    }
    let mounted = true;
    axiosClient
      .get("/profile/view")
      .then((res) => {
        if (mounted) dispatch(addUser(res.data.user || res.data));
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setCheckingSession(false);
      });
    return () => {
      mounted = false;
    };
  }, [loggedInUser, dispatch]);

  // 1. Check if user is pre-authorized by verified cookie session role
  useEffect(() => {
    if (!manuallyLocked && loggedInUser?.role === "admin") {
      setIsAuthenticated(true);
    }
  }, [loggedInUser, manuallyLocked]);

  // 2. Fetch Dashboard Data
  const fetchDashboardData = async () => {
    try {
      setLoadingData(true);

      const [statsRes, reportsRes] = await Promise.all([
        axiosClient.get("/admin/stats"),
        axiosClient.get(`/admin/reports?status=${activeTab === "pending" ? "pending" : "all"}`),
      ]);

      if (statsRes.data.stats) setStats(statsRes.data.stats);
      if (reportsRes.data.data) setReports(reportsRes.data.data);
    } catch (err) {
      console.error("Failed to load admin data:", err);
      if (err.response?.status === 401 || err.response?.status === 403) {
        setIsAuthenticated(false);
      }
    } finally {
      setLoadingData(false);
    }
  };

  // 3. Fetch Users List for user management tabs
  const fetchUsers = async (onlineOnlyOverride = showOnlineOnly) => {
    try {
      setLoadingData(true);
      const bannedOnly = activeTab === "banned" ? "true" : "false";
      const onlineOnly = activeTab === "all_users" && onlineOnlyOverride ? "true" : "false";
      const res = await axiosClient.get(
        `/admin/users?bannedOnly=${bannedOnly}&onlineOnly=${onlineOnly}&search=${encodeURIComponent(
          userSearchQuery
        )}`
      );
      if (res.data.data) setUsersList(res.data.data);
      if (Array.isArray(res.data.onlineUserIds)) {
        setOnlineUserIds(res.data.onlineUserIds);
      }
    } catch (err) {
      console.error("Failed to load users:", err);
    } finally {
      setLoadingData(false);
    }
  };

  // 4. Fetch Sent Notification Broadcast History
  const fetchNotificationHistory = async () => {
    try {
      setLoadingHistory(true);
      const res = await axiosClient.get("/admin/notifications/history");
      if (res.data?.data) setNotifHistory(res.data.data);
    } catch (err) {
      console.error("Failed to load notification history:", err);
    } finally {
      setLoadingHistory(false);
    }
  };

  // 5. Fetch Support Inbox threads & handlers
  const fetchSupportThreads = async () => {
    try {
      setLoadingSupportThreads(true);
      const res = await axiosClient.get("/admin/support/threads");
      if (res.data?.success) {
        setSupportThreads(res.data.data || []);
        setStats((prev) => ({
          ...prev,
          unreadSupportThreads: (res.data.data || []).filter((t) => t.unreadForAdmin > 0).length,
        }));
      }
    } catch (err) {
      console.error("Failed to load support threads:", err);
    } finally {
      setLoadingSupportThreads(false);
    }
  };

  const openSupportThread = async (userOrId) => {
    const uid = typeof userOrId === "string" ? userOrId : userOrId?._id;
    if (!uid) return;
    setActiveTab("support");
    setActiveSupportUserId(uid);
    activeSupportUserIdRef.current = uid;
    if (typeof userOrId === "object" && userOrId !== null) {
      setActiveSupportStudent(userOrId);
    }

    try {
      setLoadingSupportChat(true);
      const res = await axiosClient.get(`/admin/support/thread/${uid}`);
      if (res.data?.success) {
        setActiveSupportStudent(res.data.student);
        setSupportMessages(res.data.messages || []);
        setActiveSupportStatus(res.data.status || "open");
        setSupportThreads((prev) =>
          prev.map((t) =>
            (t.userId?._id || t.userId)?.toString() === uid.toString()
              ? { ...t, unreadForAdmin: 0 }
              : t
          )
        );
        setStats((prev) => ({
          ...prev,
          unreadSupportThreads: Math.max(
            0,
            supportThreads.filter(
              (t) =>
                t.unreadForAdmin > 0 &&
                (t.userId?._id || t.userId)?.toString() !== uid.toString()
            ).length
          ),
        }));
      }
    } catch (err) {
      showToast(err.response?.data?.message || "Failed to load support chat.");
    } finally {
      setLoadingSupportChat(false);
    }
  };

  const handleSendSupportReply = async (e) => {
    e?.preventDefault();
    if (!activeSupportUserId || !supportReplyText.trim() || sendingSupportReply) return;

    try {
      setSendingSupportReply(true);
      const res = await axiosClient.post(`/admin/support/thread/${activeSupportUserId}/reply`, {
        text: supportReplyText.trim(),
      });
      if (res.data?.success && res.data.message) {
        setSupportMessages((prev) => {
          if (prev.some((m) => m._id === res.data.message._id)) return prev;
          return [...prev, res.data.message];
        });
        setActiveSupportStatus(res.data.status || "open");
        setSupportReplyText("");
        fetchSupportThreads();
      }
    } catch (err) {
      showToast(err.response?.data?.message || "Failed to send support reply.");
    } finally {
      setSendingSupportReply(false);
    }
  };

  const handleToggleSupportStatus = async () => {
    if (!activeSupportUserId) return;
    const nextStatus = activeSupportStatus === "open" ? "resolved" : "open";
    try {
      const res = await axiosClient.patch(`/admin/support/thread/${activeSupportUserId}/status`, {
        status: nextStatus,
      });
      if (res.data?.success) {
        setActiveSupportStatus(res.data.status);
        fetchSupportThreads();
        showToast(`Support ticket marked as ${nextStatus}.`);
      }
    } catch (err) {
      showToast(err.response?.data?.message || "Failed to update support status.");
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    if (activeTab === "banned" || activeTab === "all_users") {
      fetchUsers();
    } else if (activeTab === "notifications") {
      fetchNotificationHistory();
      fetchDashboardData();
    } else if (activeTab === "support") {
      fetchSupportThreads();
      fetchDashboardData();
    } else {
      fetchDashboardData();
    }
  }, [isAuthenticated, activeTab]);

  // Real-time Socket listener for incoming student support messages & live active presence
  useEffect(() => {
    if (!isAuthenticated) return;
    const socket = createSocketConnection();

    const requestOnlineSync = () => {
      socket.emit("getAdminOnlineUsers");
    };

    const handleAdminOnlineList = (ids) => {
      const list = Array.isArray(ids) ? ids : [];
      setOnlineUserIds(list);
      setStats((prev) => ({ ...prev, onlineUsersCount: list.length }));
    };

    const handleIncomingSupport = (payload) => {
      if (!payload?.message || !payload.userId) return;
      const incomingUid = payload.userId.toString();

      if (activeSupportUserIdRef.current?.toString() === incomingUid) {
        setSupportMessages((prev) => {
          if (prev.some((m) => m._id === payload.message._id)) return prev;
          return [...prev, payload.message];
        });
        if (payload.status) setActiveSupportStatus(payload.status);
        if (payload.message.senderRole === "student") {
          // Clear unread counter on server since admin is actively viewing this chat
          axiosClient.get(`/admin/support/thread/${incomingUid}`).catch(() => {});
        }
      } else if (payload.message.senderRole === "student") {
        showToast(`New support message from ${payload.studentName || "a student"}`);
      }

      fetchSupportThreads();
    };

    socket.on("supportMessage", handleIncomingSupport);
    socket.on("adminOnlineUsersList", handleAdminOnlineList);
    socket.on("connect", requestOnlineSync);
    if (socket.connected) {
      requestOnlineSync();
    }

    return () => {
      socket.off("supportMessage", handleIncomingSupport);
      socket.off("adminOnlineUsersList", handleAdminOnlineList);
      socket.off("connect", requestOnlineSync);
    };
  }, [isAuthenticated]);

  // Debounced search for targeting a specific student in Notifications tab
  useEffect(() => {
    if (!isAuthenticated || activeTab !== "notifications" || notifTargetType !== "single") {
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setSearchingNotifUsers(true);
        const res = await axiosClient.get(
          `/admin/users?bannedOnly=false&search=${encodeURIComponent(notifUserSearch)}`
        );
        setNotifSearchResults(res.data?.data || []);
      } catch (err) {
        console.error("Failed to search users for notification:", err);
      } finally {
        setSearchingNotifUsers(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [isAuthenticated, activeTab, notifTargetType, notifUserSearch]);

  const openQuickNotifyForUser = (targetUser) => {
    setNotifTargetType("single");
    setNotifSelectedUser(targetUser);
    setNotifType(targetUser?.isBanned ? "warning" : "announcement");
    setActiveTab("notifications");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const applyNotifTemplate = (preset) => {
    setNotifTitle(preset.title);
    setNotifMessage(preset.message);
    setNotifType(preset.type);
    setNotifLink(preset.link);
  };

  const handleSendNotification = async (e) => {
    e.preventDefault();
    if (!notifTitle.trim() || !notifMessage.trim()) {
      showToast("Please enter both title and message.");
      return;
    }
    if (notifTargetType === "single" && !notifSelectedUser?._id) {
      showToast("Please select a target student first.");
      return;
    }

    try {
      setSendingNotif(true);
      const res = await axiosClient.post("/admin/notifications/send", {
        targetType: notifTargetType,
        targetUserId: notifTargetType === "single" ? notifSelectedUser._id : undefined,
        targetBranch: notifTargetType === "branch" ? notifTargetBranch : undefined,
        targetYear: notifTargetType === "year" ? notifTargetYear : undefined,
        title: notifTitle.trim(),
        message: notifMessage.trim(),
        type: notifType,
        link: notifLink,
        senderLabel: notifSenderLabel.trim() || "YMCA Match HQ",
      });

      if (res.data?.success) {
        showToast(res.data.message);
        setNotifTitle("");
        setNotifMessage("");
        setNotifLink("");
        fetchNotificationHistory();
      }
    } catch (err) {
      showToast(err.response?.data?.message || "Failed to send notification.");
    } finally {
      setSendingNotif(false);
    }
  };

  const handleRecallBroadcast = async (broadcastId) => {
    try {
      const res = await axiosClient.delete(`/admin/notifications/broadcast/${broadcastId}`);
      if (res.data?.success) {
        showToast(res.data.message);
        setNotifHistory((prev) => prev.filter((item) => item.broadcastId !== broadcastId));
      }
    } catch (err) {
      showToast(err.response?.data?.message || "Failed to recall notification.");
    }
  };

  // Handle Passcode Unlock
  const handlePasscodeSubmit = async (e) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;

    try {
      setVerifyingKey(true);
      setPasscodeError("");

      const res = await axiosClient.post("/admin/verify-passcode", {
        passcode: passcodeInput.trim(),
      });

      if (res.data.success) {
        setManuallyLocked(false);
        setIsAuthenticated(true);
        setPasscodeInput("");
      }
    } catch (err) {
      setPasscodeError(err.response?.data?.message || "Invalid admin passcode");
    } finally {
      setVerifyingKey(false);
    }
  };

  // Handle Update Report Status
  const handleUpdateReportStatus = async (reportId, newStatus) => {
    try {
      const headers = getAdminHeaders();
      const res = await axiosClient.patch(
        `/admin/report/${reportId}/status`,
        { status: newStatus },
        { headers }
      );

      if (res.data.success) {
        setReports((prev) =>
          prev.map((r) => (r._id === reportId ? { ...r, status: newStatus } : r))
        );
        showToast(`Report marked as ${newStatus} ✅`);
        // Refresh counts in background
        axiosClient.get("/admin/stats", { headers }).then((r) => {
          if (r.data.stats) setStats(r.data.stats);
        });
      }
    } catch (err) {
      console.error("Failed to update status:", err);
      showToast("Error updating report status");
    }
  };

  // Handle Ban / Unban User
  const handleBanToggle = async () => {
    if (!confirmBanModal) return;
    const { user, isBanning } = confirmBanModal;

    try {
      setActionLoading(true);
      const headers = getAdminHeaders();
      const res = await axiosClient.post(
        `/admin/user/${user._id}/ban`,
        {
          isBanned: isBanning,
          banReason: isBanning ? (banReasonInput.trim() || "Violation of campus guidelines") : "",
        },
        { headers }
      );

      if (res.data.success) {
        showToast(res.data.message);
        setConfirmBanModal(null);
        setBanReasonInput("");

        // Update local reports and user lists
        setReports((prev) =>
          prev.map((r) =>
            r.reportedUserId?._id === user._id
              ? {
                  ...r,
                  reportedUserId: { ...r.reportedUserId, isBanned: isBanning },
                  status: isBanning ? "reviewed" : r.status,
                }
              : r
          )
        );

        setUsersList((prev) =>
          prev.map((u) => (u._id === user._id ? { ...u, isBanned: isBanning } : u))
        );

        fetchDashboardData();
      }
    } catch (err) {
      console.error("Failed to ban user:", err);
      showToast("Failed to update user ban status");
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Delete Account
  const handleDeleteAccount = async () => {
    if (!confirmDeleteModal) return;
    const user = confirmDeleteModal;

    try {
      setActionLoading(true);
      const headers = getAdminHeaders();
      const res = await axiosClient.delete(`/admin/user/${user._id}`, { headers });

      if (res.data.success) {
        showToast(res.data.message);
        setConfirmDeleteModal(null);
        setReports((prev) => prev.filter((r) => r.reportedUserId?._id !== user._id));
        setUsersList((prev) => prev.filter((u) => u._id !== user._id));
        fetchDashboardData();
      }
    } catch (err) {
      console.error("Failed to delete user:", err);
      showToast("Failed to delete account");
    } finally {
      setActionLoading(false);
    }
  };

  // ==========================================================
  // VIEW: 404 FOR UNAUTHORIZED VISITORS (Stealth Mode)
  // If user is not logged in with admin role, hide admin portal completely
  // ==========================================================
  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#07080E] flex items-center justify-center text-white">
        <span className="loading loading-spinner loading-lg text-purple-500"></span>
      </div>
    );
  }

  const isFounderOrAdmin = loggedInUser?.role === "admin";

  if (!loggedInUser || !isFounderOrAdmin) {
    return (
      <div className="min-h-screen bg-[#07080E] flex flex-col items-center justify-center p-4 text-white text-center">
        <div className="w-16 h-16 rounded-3xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-8 h-8 text-rose-500" />
        </div>
        <h1 className="text-2xl font-black mb-2">404 - Page Not Found</h1>
        <p className="text-slate-400 text-sm max-w-sm mb-6">
          The requested route was not found or you do not have permission to view this page.
        </p>
        <Link
          to="/"
          className="px-6 py-2.5 rounded-2xl bg-gradient-to-r from-purple-600 to-pink-600 text-white font-bold text-sm shadow-lg shadow-purple-500/20 hover:opacity-90 transition-all inline-flex items-center gap-2"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Return to Feed</span>
        </Link>
      </div>
    );
  }

  // ==========================================================
  // VIEW: AUTHENTICATION LOCK SCREEN (Only for Founder/Admin)
  // ==========================================================
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#07080E] flex flex-col items-center justify-center p-4 text-white relative">
        <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top,rgba(168,85,247,0.15),transparent_60%)]" />

        <div className="w-full max-w-md bg-[#111422] border border-white/10 rounded-3xl p-8 shadow-2xl space-y-6 relative z-10 animate-fade-in text-center">
          <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-purple-600 via-pink-600 to-rose-600 flex items-center justify-center mx-auto shadow-xl shadow-purple-500/30">
            <ShieldAlert className="w-8 h-8 text-white" />
          </div>

          <div className="space-y-1">
            <h2 className="text-2xl font-black text-white">YMCA Moderation Portal</h2>
            <p className="text-xs text-slate-400">
              Restricted area for JC Bose UST student safety & compliance review.
            </p>
          </div>

          {passcodeError && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs rounded-xl">
              {passcodeError}
            </div>
          )}

          <form onSubmit={handlePasscodeSubmit} className="space-y-4">
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-500 absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                placeholder="Enter master admin passcode"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                className="w-full pl-11 pr-4 py-3 bg-[#171A2B] border border-white/10 rounded-2xl text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-purple-500 transition-colors"
                autoFocus
              />
            </div>

            <button
              type="submit"
              disabled={verifyingKey}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white font-bold text-sm shadow-lg shadow-purple-500/25 hover:opacity-95 active:scale-95 transition-all flex items-center justify-center gap-2"
            >
              {verifyingKey ? (
                <span className="loading loading-spinner loading-sm"></span>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Unlock Moderation HQ</span>
                </>
              )}
            </button>
          </form>

          <div className="pt-2 border-t border-white/5">
            <Link
              to="/matches"
              className="text-xs text-slate-400 hover:text-white transition-colors inline-flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to YMCA Match
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================================
  // VIEW: MAIN MODERATION DASHBOARD
  // ==========================================================
  return (
    <div className="min-h-screen bg-[#0A0C16] text-white flex flex-col relative overflow-x-hidden selection:bg-purple-500 selection:text-white">
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#171A2B]/95 backdrop-blur-xl border border-purple-500/30 text-white text-xs font-semibold px-4 py-2.5 rounded-2xl shadow-2xl animate-fade-in flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#A855F7]" />
          {toastMessage}
        </div>
      )}

      {/* Top Admin Header */}
      <header className="h-16 px-4 sm:px-8 bg-[#111422] border-b border-white/10 flex items-center justify-between sticky top-0 z-30 flex-shrink-0">
        <div className="flex items-center gap-3">
          <Link
            to="/matches"
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors"
            title="Return to Matches"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>

          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-500 to-pink-500 flex items-center justify-center shadow-md">
              <ShieldAlert className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="font-extrabold text-sm sm:text-base text-white flex items-center gap-2">
                <span>YMCA Moderation HQ</span>
                <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-bold">
                  Admin
                </span>
              </h1>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                JC Bose UST Campus Safety & User Reports
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              if (activeTab === "banned" || activeTab === "all_users") {
                fetchUsers();
              } else if (activeTab === "notifications") {
                fetchNotificationHistory();
                fetchDashboardData();
              } else if (activeTab === "support") {
                fetchSupportThreads();
                fetchDashboardData();
              } else {
                fetchDashboardData();
              }
              showToast("Dashboard refreshed! 🔄");
            }}
            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            onClick={() => {
              setManuallyLocked(true);
              setIsAuthenticated(false);
            }}
            className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors"
          >
            Lock
          </button>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-6">
        {/* Metric Cards Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className="p-4 rounded-3xl bg-[#111422] border border-rose-500/30 shadow-lg relative overflow-hidden group">
            <div className="absolute top-0 right-0 w-24 h-24 bg-rose-500/10 rounded-full blur-xl group-hover:bg-rose-500/20 transition-all pointer-events-none" />
            <p className="text-xs font-semibold text-rose-400 uppercase tracking-wider flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              Pending Review
            </p>
            <p className="text-3xl font-black text-white mt-2">{stats.pendingReports}</p>
            <p className="text-[11px] text-slate-400 mt-1">Requires admin action</p>
          </div>

          <div className="p-4 rounded-3xl bg-[#111422] border border-white/10 shadow-lg">
            <p className="text-xs font-semibold text-purple-400 uppercase tracking-wider flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              Total Reports
            </p>
            <p className="text-3xl font-black text-white mt-2">{stats.totalReports}</p>
            <p className="text-[11px] text-slate-400 mt-1">{stats.reviewedReports} reviewed</p>
          </div>

          <div className="p-4 rounded-3xl bg-[#111422] border border-white/10 shadow-lg">
            <p className="text-xs font-semibold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
              <Ban className="w-3.5 h-3.5" />
              Banned Users
            </p>
            <p className="text-3xl font-black text-white mt-2">{stats.bannedUsers}</p>
            <p className="text-[11px] text-slate-400 mt-1">Suspended accounts</p>
          </div>

          <div className="p-4 rounded-3xl bg-[#111422] border border-white/10 shadow-lg">
            <p className="text-xs font-semibold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              Total Students
            </p>
            <p className="text-3xl font-black text-white mt-2">{stats.totalUsers}</p>
            <p className="text-[11px] text-emerald-400 mt-1 flex items-center gap-1.5 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse inline-block" />
              <span>{onlineUserIds.length || stats.onlineUsersCount || 0} active online now</span>
            </p>
          </div>
        </div>

        {/* Tab Controls */}
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
          <button
            onClick={() => setActiveTab("pending")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === "pending"
                ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Pending Review</span>
            {stats.pendingReports > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                {stats.pendingReports}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("all_reports")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === "all_reports"
                ? "bg-purple-500/20 text-purple-300 border border-purple-500/40 shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>All Reports</span>
          </button>

          <button
            onClick={() => setActiveTab("banned")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === "banned"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Ban className="w-3.5 h-3.5" />
            <span>Banned Students</span>
            {stats.bannedUsers > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-black text-[10px] font-black">
                {stats.bannedUsers}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("all_users")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === "all_users"
                ? "bg-sky-500/20 text-sky-300 border border-sky-500/40 shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Manage Students</span>
          </button>

          <button
            onClick={() => setActiveTab("notifications")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === "notifications"
                ? "bg-gradient-to-r from-purple-500/25 to-pink-500/25 text-purple-200 border border-purple-500/50 shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Bell className="w-3.5 h-3.5 text-pink-400" />
            <span>Send Notifications</span>
          </button>

          <button
            onClick={() => setActiveTab("support")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === "support"
                ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/50 shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
            <span>Support Inbox</span>
            {stats.unreadSupportThreads > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-black text-[10px] font-black">
                {stats.unreadSupportThreads}
              </span>
            )}
          </button>
        </div>

        {/* Tab 1 & 2: Reports Stream */}
        {(activeTab === "pending" || activeTab === "all_reports") && (
          <div className="space-y-4">
            {loadingData && (
              <div className="flex items-center justify-center py-16">
                <span className="loading loading-spinner loading-md text-[#A855F7]"></span>
              </div>
            )}

            {!loadingData && reports.length === 0 && (
              <div className="py-16 text-center space-y-3 bg-[#111422] border border-white/5 rounded-3xl p-8">
                <div className="w-14 h-14 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mx-auto">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <h3 className="font-extrabold text-base text-white">All Clear! No Reports Found</h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  {activeTab === "pending"
                    ? "Great news! There are zero pending reports awaiting review. The campus community is safe."
                    : "No reports have been submitted yet."}
                </p>
              </div>
            )}

            {!loadingData &&
              reports.map((rep) => {
                const reported = rep.reportedUserId;
                const reporter = rep.reporterId;

                return (
                  <div
                    key={rep._id}
                    className="bg-[#111422] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-xl space-y-4 hover:border-purple-500/30 transition-all"
                  >
                    {/* Top Row: Reason, Status & Timestamp */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {rep.reason}
                        </span>

                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                            rep.status === "pending"
                              ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                              : rep.status === "reviewed"
                              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                              : "bg-slate-500/15 text-slate-400 border-slate-500/30"
                          }`}
                        >
                          {rep.status}
                        </span>
                      </div>

                      <span className="text-[11px] text-slate-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(rep.createdAt).toLocaleString([], {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    {/* Middle Row: Reported Student VS Reporter */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Reported Student Card */}
                      <div className="p-3.5 rounded-2xl bg-[#171A2B] border border-white/5 space-y-2">
                        <p className="text-[10px] font-bold text-rose-400 uppercase tracking-wider">
                          Reported Student (Accused)
                        </p>
                        {reported ? (
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-full overflow-hidden ring-2 ring-rose-500/40 flex-shrink-0">
                              <img
                                src={reported.photoUrl}
                                alt={reported.firstName}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-bold text-sm text-white truncate flex items-center gap-2">
                                <span>
                                  {reported.firstName} {reported.lastName}
                                </span>
                                {reported.isBanned && (
                                  <span className="px-1.5 py-0.2 rounded bg-rose-500 text-white text-[9px] font-black">
                                    BANNED
                                  </span>
                                )}
                              </h4>
                              <p className="text-xs text-purple-300 truncate">
                                {reported.branch} {reported.year ? `• ${reported.year}` : ""}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">{reported.email}</p>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500 italic">User account deleted</p>
                        )}
                      </div>

                      {/* Reporter Student Card */}
                      <div className="p-3.5 rounded-2xl bg-[#171A2B] border border-white/5 space-y-2">
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          Reported By
                        </p>
                        {reporter ? (
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-full overflow-hidden ring-2 ring-purple-500/30 flex-shrink-0">
                              <img
                                src={reporter.photoUrl}
                                alt={reporter.firstName}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-bold text-sm text-white truncate">
                                {reporter.firstName} {reporter.lastName}
                              </h4>
                              <p className="text-xs text-purple-300 truncate">
                                {reporter.branch} {reporter.year ? `• ${reporter.year}` : ""}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">{reporter.email}</p>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500 italic">Anonymous or deleted account</p>
                        )}
                      </div>
                    </div>

                    {/* Complaint Details / Explanation */}
                    {rep.details ? (
                      <div className="p-3.5 rounded-2xl bg-black/25 border border-white/5 text-xs text-slate-200">
                        <span className="font-bold text-slate-400 block text-[10px] uppercase mb-1">
                          Explanation provided:
                        </span>
                        <p className="italic">"{rep.details}"</p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 italic">No extra notes provided.</p>
                    )}

                    {/* Bottom Row: Moderation Action Buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5">
                      <div className="flex items-center gap-2">
                        {rep.status !== "reviewed" && (
                          <button
                            onClick={() => handleUpdateReportStatus(rep._id, "reviewed")}
                            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Mark Reviewed
                          </button>
                        )}

                        {rep.status !== "dismissed" && (
                          <button
                            onClick={() => handleUpdateReportStatus(rep._id, "dismissed")}
                            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white text-xs font-semibold flex items-center gap-1.5 transition-all"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Dismiss
                          </button>
                        )}
                      </div>

                      {reported && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => openSupportThread(reported)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all"
                            title="Open 1-on-1 Support Chat"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Chat</span>
                          </button>

                          <button
                            onClick={() => openQuickNotifyForUser(reported)}
                            className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all"
                            title="Send Direct Notification"
                          >
                            <Bell className="w-3.5 h-3.5" />
                            <span>Notify</span>
                          </button>

                          <button
                            onClick={() =>
                              setConfirmBanModal({
                                user: reported,
                                isBanning: !reported.isBanned,
                              })
                            }
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
                              reported.isBanned
                                ? "bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40"
                                : "bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40"
                            }`}
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>{reported.isBanned ? "Unban Student" : "Ban Student"}</span>
                          </button>

                          <button
                            onClick={() => setConfirmDeleteModal(reported)}
                            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 text-xs font-semibold flex items-center gap-1.5 transition-all"
                            title="Delete Account Permanently"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Delete Account</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {/* Tab 3 & 4: Students Management View */}
        {(activeTab === "banned" || activeTab === "all_users") && (
          <div className="space-y-4">
            {/* Search & Live Active Filter */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex-1 flex items-center gap-2 bg-[#111422] p-2 rounded-2xl border border-white/10">
                <Search className="w-4 h-4 text-slate-400 ml-2" />
                <input
                  type="text"
                  placeholder="Search students by name, branch, or email..."
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && fetchUsers()}
                  className="bg-transparent flex-1 px-2 py-1 text-xs sm:text-sm text-white focus:outline-none placeholder:text-slate-500"
                />
                <button
                  onClick={() => fetchUsers()}
                  className="px-4 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs"
                >
                  Search
                </button>
              </div>

              {activeTab === "all_users" && (
                <button
                  type="button"
                  onClick={() => {
                    const nextVal = !showOnlineOnly;
                    setShowOnlineOnly(nextVal);
                    fetchUsers(nextVal);
                  }}
                  className={`px-4 py-2.5 rounded-2xl border text-xs font-bold flex items-center justify-center gap-2 transition-all flex-shrink-0 ${
                    showOnlineOnly
                      ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300 shadow-sm"
                      : "bg-[#111422] border-white/10 text-slate-300 hover:border-emerald-500/30"
                  }`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      onlineUserIds.length > 0 ? "bg-emerald-400 animate-pulse" : "bg-slate-600"
                    }`}
                  />
                  <span>Active Only ({onlineUserIds.length})</span>
                </button>
              )}
            </div>

            {loadingData && (
              <div className="flex items-center justify-center py-16">
                <span className="loading loading-spinner loading-md text-[#A855F7]"></span>
              </div>
            )}

            {!loadingData && usersList.length === 0 && (
              <div className="py-16 text-center text-slate-400 bg-[#111422] rounded-3xl border border-white/5">
                <p className="text-sm font-semibold">No students found.</p>
              </div>
            )}

            {!loadingData && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[...usersList]
                  .sort((a, b) => {
                    const aOn = onlineUserIds.includes(a._id?.toString()) || Boolean(a.isOnline);
                    const bOn = onlineUserIds.includes(b._id?.toString()) || Boolean(b.isOnline);
                    return Number(bOn) - Number(aOn);
                  })
                  .filter((u) => {
                    if (activeTab !== "all_users" || !showOnlineOnly) return true;
                    return onlineUserIds.includes(u._id?.toString()) || Boolean(u.isOnline);
                  })
                  .map((u) => {
                    const isOnline =
                      onlineUserIds.includes(u._id?.toString()) || Boolean(u.isOnline);
                    return (
                  <div
                    key={u._id}
                    className={`p-4 bg-[#111422] border rounded-2xl flex items-center justify-between gap-3 transition-all ${
                      isOnline ? "border-emerald-500/35" : "border-white/10"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative flex-shrink-0">
                        <div
                          className={`w-12 h-12 rounded-full overflow-hidden ring-2 ${
                            isOnline ? "ring-emerald-400/70" : "ring-purple-500/30"
                          }`}
                        >
                          <img src={u.photoUrl} alt={u.firstName} className="w-full h-full object-cover" />
                        </div>
                        {isOnline && (
                          <span
                            className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-[#111422] ring-2 ring-emerald-500/40 animate-pulse"
                            title="Active online now"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-bold text-sm text-white truncate flex items-center gap-1.5">
                          <span>
                            {u.firstName} {u.lastName}
                          </span>
                          {isOnline && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[9px] font-black uppercase">
                              Active
                            </span>
                          )}
                          {u.isBanned && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[9px] font-black">
                              BANNED
                            </span>
                          )}
                        </h4>
                        <p className="text-xs text-purple-300 truncate">
                          {u.branch} {u.year ? `• ${u.year}` : ""}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">{u.email}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        onClick={() => openSupportThread(u)}
                        className="p-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 transition-all"
                        title="Open 1-on-1 Support Chat"
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => openQuickNotifyForUser(u)}
                        className="p-2 rounded-xl bg-purple-500/15 hover:bg-purple-500/30 text-purple-300 transition-all"
                        title="Send Notification to Student"
                      >
                        <Bell className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() =>
                          setConfirmBanModal({
                            user: u,
                            isBanning: !u.isBanned,
                          })
                        }
                        className={`p-2 rounded-xl text-xs font-bold transition-all ${
                          u.isBanned
                            ? "bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300"
                            : "bg-rose-500/20 hover:bg-rose-500/30 text-rose-300"
                        }`}
                        title={u.isBanned ? "Unban Student" : "Ban Student"}
                      >
                        <Ban className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => setConfirmDeleteModal(u)}
                        className="p-2 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-all"
                        title="Delete Account"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        {/* Tab 5: Send Notification Composer + Broadcast History */}
        {activeTab === "notifications" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Composer Form */}
              <form
                onSubmit={handleSendNotification}
                className="lg:col-span-2 bg-[#111422] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-xl space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-indigo-600 via-purple-600 to-pink-600 flex items-center justify-center shadow-lg">
                      <Megaphone className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <h2 className="font-extrabold text-base text-white">Send Notification</h2>
                      <p className="text-xs text-slate-400">
                        Delivers instantly via live popup + saves to student Bell inbox
                      </p>
                    </div>
                  </div>
                </div>

                {/* Quick Presets */}
                <div className="space-y-2">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Quick Templates
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      {
                        label: "🔥 Campus Event",
                        title: "Campus Match Night Live!",
                        message:
                          "Students across JC Bose UST are online right now — swipe and match before midnight!",
                        type: "campus",
                        link: "/",
                      },
                      {
                        label: "📸 Photo Boost Tip",
                        title: "Get 3x More Campus Matches",
                        message:
                          "Add a clear profile photo and 3+ interests so batchmates can discover your vibe.",
                        type: "tip",
                        link: "/profile",
                      },
                      {
                        label: "⚠️ Safety Warning",
                        title: "Official Campus Safety Warning",
                        message:
                          "Please update your profile/behavior to comply with YMCA Match guidelines to avoid account suspension.",
                        type: "warning",
                        link: "/profile",
                      },
                      {
                        label: "📢 App Update",
                        title: "New Feature on YMCA Match",
                        message:
                          "Notification Bell is now live! Tap here to see incoming likes, matches & campus updates.",
                        type: "announcement",
                        link: "/",
                      },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => applyNotifTemplate(preset)}
                        className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-purple-500/20 border border-white/10 hover:border-purple-500/40 text-xs font-semibold text-slate-200 transition-all"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Target Audience */}
                <div className="space-y-2">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Target Audience
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { id: "all", label: "All Students" },
                      { id: "single", label: "Specific Student" },
                      { id: "branch", label: "By Branch" },
                      { id: "year", label: "By Year" },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNotifTargetType(opt.id)}
                        className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all ${
                          notifTargetType === opt.id
                            ? "bg-purple-500/20 border-purple-500/50 text-white shadow-sm"
                            : "bg-[#171A2B] border-white/5 text-slate-400 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {notifTargetType === "branch" && (
                    <select
                      value={notifTargetBranch}
                      onChange={(e) => setNotifTargetBranch(e.target.value)}
                      className="w-full mt-2 px-3.5 py-2.5 bg-[#171A2B] border border-white/10 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-purple-500"
                    >
                      {YMCA_BRANCHES.map((b) => (
                        <option key={b} value={b} className="bg-[#111422]">
                          {b}
                        </option>
                      ))}
                    </select>
                  )}

                  {notifTargetType === "year" && (
                    <select
                      value={notifTargetYear}
                      onChange={(e) => setNotifTargetYear(e.target.value)}
                      className="w-full mt-2 px-3.5 py-2.5 bg-[#171A2B] border border-white/10 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-purple-500"
                    >
                      {YEARS.map((y) => (
                        <option key={y} value={y} className="bg-[#111422]">
                          {y}
                        </option>
                      ))}
                    </select>
                  )}

                  {notifTargetType === "single" && (
                    <div className="mt-2 space-y-2">
                      {notifSelectedUser ? (
                        <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-purple-500/15 border border-purple-500/40">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <img
                              src={notifSelectedUser.photoUrl}
                              alt={notifSelectedUser.firstName}
                              className="w-9 h-9 rounded-full object-cover ring-2 ring-purple-400/50"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">
                                {notifSelectedUser.firstName} {notifSelectedUser.lastName}
                              </p>
                              <p className="text-[11px] text-purple-200 truncate">
                                {notifSelectedUser.email}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setNotifSelectedUser(null)}
                            className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500/30 text-slate-300 hover:text-white"
                            title="Change student"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 bg-[#171A2B] border border-white/10 rounded-xl px-3 py-2">
                            <Search className="w-4 h-4 text-slate-400" />
                            <input
                              type="text"
                              placeholder="Search student by name, email, or branch..."
                              value={notifUserSearch}
                              onChange={(e) => setNotifUserSearch(e.target.value)}
                              className="bg-transparent flex-1 text-xs text-white focus:outline-none placeholder:text-slate-500"
                            />
                          </div>
                          <div className="max-h-44 overflow-y-auto rounded-xl bg-[#0D101B] border border-white/10 divide-y divide-white/5">
                            {searchingNotifUsers ? (
                              <p className="p-3 text-xs text-slate-400 text-center">Searching students...</p>
                            ) : notifSearchResults.length === 0 ? (
                              <p className="p-3 text-xs text-slate-500 text-center">No matching students found.</p>
                            ) : (
                              notifSearchResults.map((stu) => (
                                <button
                                  key={stu._id}
                                  type="button"
                                  onClick={() => setNotifSelectedUser(stu)}
                                  className="w-full p-2.5 flex items-center gap-2.5 text-left hover:bg-white/5 transition-colors"
                                >
                                  <img
                                    src={stu.photoUrl}
                                    alt={stu.firstName}
                                    className="w-8 h-8 rounded-full object-cover flex-shrink-0"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <p className="text-xs font-bold text-white truncate">
                                      {stu.firstName} {stu.lastName}
                                    </p>
                                    <p className="text-[10px] text-slate-400 truncate">
                                      {stu.branch} • {stu.email}
                                    </p>
                                  </div>
                                  <span className="text-[10px] font-bold text-purple-400">Select</span>
                                </button>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Category & Sender Badge */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Category Style
                    </label>
                    <select
                      value={notifType}
                      onChange={(e) => setNotifType(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#171A2B] border border-white/10 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-purple-500"
                    >
                      <option value="announcement" className="bg-[#111422]">📢 Announcement</option>
                      <option value="campus" className="bg-[#111422]">🔥 Campus Event</option>
                      <option value="warning" className="bg-[#111422]">⚠️ Safety Warning</option>
                      <option value="tip" className="bg-[#111422]">💡 Profile / App Tip</option>
                      <option value="system" className="bg-[#111422]">🔔 System Update</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Sender Badge Label
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={notifSenderLabel}
                      onChange={(e) => setNotifSenderLabel(e.target.value)}
                      placeholder="e.g. YMCA Match HQ"
                      className="w-full px-3.5 py-2.5 bg-[#171A2B] border border-white/10 rounded-xl text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-purple-500"
                    />
                  </div>
                </div>

                {/* Title */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Title *
                    </label>
                    <span className="text-[10px] text-slate-500">{notifTitle.length}/100</span>
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={notifTitle}
                    onChange={(e) => setNotifTitle(e.target.value)}
                    placeholder="e.g. Culmyca Special Tonight at 8 PM!"
                    className="w-full px-3.5 py-2.5 bg-[#171A2B] border border-white/10 rounded-xl text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-purple-500"
                  />
                </div>

                {/* Message */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Message *
                    </label>
                    <span className="text-[10px] text-slate-500">{notifMessage.length}/500</span>
                  </div>
                  <textarea
                    required
                    rows={3}
                    maxLength={500}
                    value={notifMessage}
                    onChange={(e) => setNotifMessage(e.target.value)}
                    placeholder="Write anything you want to inform the student(s) about..."
                    className="w-full px-3.5 py-2.5 bg-[#171A2B] border border-white/10 rounded-xl text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-purple-500 resize-none"
                  />
                </div>

                {/* Optional Destination Link */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Tap Action (Where user goes on click)
                  </label>
                  <select
                    value={notifLink}
                    onChange={(e) => setNotifLink(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-[#171A2B] border border-white/10 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-purple-500"
                  >
                    <option value="" className="bg-[#111422]">Info Only (No Redirect)</option>
                    <option value="/" className="bg-[#111422]">Open Discover Feed (/)</option>
                    <option value="/matches" className="bg-[#111422]">Open Campus Matches (/matches)</option>
                    <option value="/requests" className="bg-[#111422]">Open Incoming Requests (/requests)</option>
                    <option value="/profile" className="bg-[#111422]">Open Edit Profile (/profile)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={sendingNotif}
                  className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] hover:opacity-95 text-white font-extrabold text-sm shadow-xl shadow-purple-500/25 transition-all flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {sendingNotif ? (
                    <span className="loading loading-spinner loading-sm" />
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Send Notification Now</span>
                    </>
                  )}
                </button>
              </form>

              {/* Live Student Preview Card */}
              <div className="bg-[#111422] border border-white/10 rounded-3xl p-5 shadow-xl space-y-4 h-fit">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                  Live Student Preview
                </p>

                {(() => {
                  const previewMeta = getNotificationMeta(notifType);
                  const PreviewIcon = previewMeta.Icon;
                  return (
                    <div
                      className={`rounded-2xl bg-[#15192B] border ${previewMeta.borderClass} p-3.5 shadow-lg flex items-start gap-3`}
                    >
                      <div
                        className={`w-10 h-10 rounded-full bg-gradient-to-tr ${previewMeta.avatarClass} flex items-center justify-center flex-shrink-0 shadow-md`}
                      >
                        <PreviewIcon className="w-5 h-5 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-black text-white truncate">
                            {notifTitle.trim() || "Notification Title Preview"}
                          </h4>
                          <span className="text-[10px] text-purple-300/80 flex-shrink-0">• Just now</span>
                        </div>
                        <p className="text-xs text-slate-300 mt-1 break-words leading-snug">
                          {notifMessage.trim() || "Your message will appear cleanly right here on student devices."}
                        </p>
                        <div className="mt-2 flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[9px] font-bold uppercase ${previewMeta.badgeClass}`}
                          >
                            {notifSenderLabel.trim() || previewMeta.label}
                          </span>
                          {notifLink && (
                            <span className="text-[10px] text-purple-400 font-semibold">
                              Opens {notifLink}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/5 text-[11px] text-slate-400 space-y-1.5">
                  <p className="font-bold text-slate-300">How Delivery Works:</p>
                  <p>• <strong className="text-white">Online students:</strong> Get an instant floating popup + sound chime.</p>
                  <p>• <strong className="text-white">Offline students:</strong> See a red unread badge on their 🔔 Bell icon on next login.</p>
                  <p>• <strong className="text-white">Mistake safeguard:</strong> Use Recall below anytime to remove a broadcast from all inboxes.</p>
                </div>
              </div>
            </div>

            {/* Sent Notification Broadcasts History */}
            <div className="bg-[#111422] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-sm sm:text-base text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-purple-400" />
                  <span>Recent Sent Notifications</span>
                </h3>
                <button
                  type="button"
                  onClick={fetchNotificationHistory}
                  className="text-xs text-slate-400 hover:text-white flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {loadingHistory ? (
                <div className="py-10 flex justify-center">
                  <span className="loading loading-spinner loading-md text-purple-500" />
                </div>
              ) : notifHistory.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  No admin notifications sent yet. Send your first announcement above!
                </p>
              ) : (
                <div className="space-y-2.5">
                  {notifHistory.map((item) => {
                    const meta = getNotificationMeta(item.type);
                    const ItemIcon = meta.Icon;
                    return (
                      <div
                        key={item.broadcastId}
                        className="p-3.5 rounded-2xl bg-[#171A2B]/80 border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-xl bg-gradient-to-tr ${meta.avatarClass} flex items-center justify-center flex-shrink-0`}
                          >
                            <ItemIcon className="w-4 h-4 text-white" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-xs sm:text-sm font-bold text-white">{item.title}</h4>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[9px] font-bold uppercase ${meta.badgeClass}`}
                              >
                                {item.senderLabel || meta.label}
                              </span>
                            </div>
                            <p className="text-xs text-slate-300 mt-0.5 break-words">{item.message}</p>
                            <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[10px] text-slate-400">
                              <span>
                                Sent to{" "}
                                <strong className="text-white">
                                  {item.recipientName
                                    ? item.recipientName
                                    : `${item.recipientCount} student${item.recipientCount === 1 ? "" : "s"}`}
                                </strong>
                              </span>
                              <span>•</span>
                              <span className="text-emerald-400 font-semibold">
                                {item.readCount}/{item.recipientCount} read
                              </span>
                              <span>•</span>
                              <span>{formatRelativeTime(item.createdAt)}</span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRecallBroadcast(item.broadcastId)}
                          className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 text-xs font-semibold flex items-center gap-1.5 self-end sm:self-center flex-shrink-0 transition-colors"
                          title="Delete this notification from all students' inboxes"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Recall</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 6: 2-Way Support Inbox */}
        {activeTab === "support" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Left Column: Active Student Support Threads */}
            <div className="bg-[#111422] border border-white/10 rounded-3xl p-4 shadow-xl flex flex-col space-y-3 max-h-[75vh]">
              <div className="flex items-center justify-between pb-2 border-b border-white/5">
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Support Conversations</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab("all_users")}
                  className="text-[11px] font-semibold text-purple-400 hover:text-purple-300"
                >
                  + Start New
                </button>
              </div>

              {loadingSupportThreads ? (
                <div className="py-12 flex justify-center">
                  <span className="loading loading-spinner loading-md text-emerald-400" />
                </div>
              ) : supportThreads.length === 0 ? (
                <div className="py-12 px-3 text-center space-y-2">
                  <MessageSquare className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-xs font-bold text-slate-300">No support chats yet</p>
                  <p className="text-[11px] text-slate-500">
                    When a student messages YMCA Support — or you click the Chat button on any student in Manage Students — it appears here.
                  </p>
                </div>
              ) : (
                <div className="overflow-y-auto space-y-1.5 pr-1">
                  {supportThreads.map((t) => {
                    const stu = t.userId;
                    const stuId = stu?._id?.toString();
                    const isSelected = activeSupportUserId?.toString() === stuId;
                    return (
                      <button
                        key={t._id}
                        type="button"
                        onClick={() => openSupportThread(stu)}
                        className={`w-full p-3 rounded-2xl text-left flex items-start gap-2.5 border transition-all ${
                          isSelected
                            ? "bg-emerald-500/15 border-emerald-500/40"
                            : t.unreadForAdmin > 0
                            ? "bg-[#191834] border-purple-500/30 hover:bg-[#221F44]"
                            : "bg-[#16192B] border-white/5 hover:bg-white/5"
                        }`}
                      >
                        <div className="relative flex-shrink-0">
                          <img
                            src={stu?.photoUrl}
                            alt={stu?.firstName}
                            className="w-10 h-10 rounded-full object-cover ring-1 ring-white/10"
                          />
                          {onlineUserIds.includes(stuId) && (
                            <span
                              className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#111422]"
                              title="Active now"
                            />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-white truncate">
                              {stu?.firstName} {stu?.lastName}
                            </p>
                            <span className="text-[10px] text-slate-400 flex-shrink-0">
                              {formatRelativeTime(t.lastMessageAt)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 truncate mt-0.5">
                            {t.lastMessagePreview || "No messages"}
                          </p>
                          <div className="flex items-center justify-between mt-1.5">
                            <span
                              className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${
                                t.status === "resolved"
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-sky-500/15 text-sky-300"
                              }`}
                            >
                              {t.status}
                            </span>
                            {t.unreadForAdmin > 0 && (
                              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-black text-[10px] font-black">
                                {t.unreadForAdmin} new
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Column: Active 1-on-1 Support Chat */}
            <div className="lg:col-span-2 bg-[#111422] border border-white/10 rounded-3xl shadow-xl flex flex-col min-h-[500px] max-h-[75vh] overflow-hidden">
              {!activeSupportUserId ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                    <ShieldCheck className="w-7 h-7" />
                  </div>
                  <h3 className="text-base font-extrabold text-white">
                    Official YMCA Match Support Desk
                  </h3>
                  <p className="text-xs text-slate-400 max-w-md">
                    Select any conversation on the left — or go to <strong className="text-white">Manage Students</strong> and click the green Chat icon on any student to message them directly as YMCA Support.
                  </p>
                </div>
              ) : (
                <>
                  {/* Thread Header */}
                  <div className="px-4 sm:px-5 py-3.5 bg-[#16192B] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {activeSupportStudent?.photoUrl && (
                        <img
                          src={activeSupportStudent.photoUrl}
                          alt={activeSupportStudent.firstName}
                          className="w-10 h-10 rounded-full object-cover ring-2 ring-emerald-500/40"
                        />
                      )}
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-white truncate flex items-center gap-2">
                          <span>
                            {activeSupportStudent?.firstName} {activeSupportStudent?.lastName}
                          </span>
                          {activeSupportStudent?.isBanned && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[9px] font-black">
                              BANNED
                            </span>
                          )}
                        </h3>
                        <p className="text-[11px] text-slate-400 truncate">
                          {activeSupportStudent?.branch} • {activeSupportStudent?.email}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleSupportStatus}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                          activeSupportStatus === "resolved"
                            ? "bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border-sky-500/30"
                            : "bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30"
                        }`}
                      >
                        {activeSupportStatus === "resolved" ? "Reopen Ticket" : "Mark Resolved"}
                      </button>

                      {activeSupportStudent && (
                        <button
                          type="button"
                          onClick={() => openQuickNotifyForUser(activeSupportStudent)}
                          className="p-2 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30"
                          title="Send Bell Notification"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Messages Feed */}
                  <div className="flex-1 p-4 sm:p-5 overflow-y-auto space-y-3 bg-[#0C0F1C]">
                    {loadingSupportChat ? (
                      <div className="py-16 flex justify-center">
                        <span className="loading loading-spinner loading-md text-emerald-400" />
                      </div>
                    ) : supportMessages.length === 0 ? (
                      <div className="py-14 text-center space-y-2">
                        <p className="text-xs font-bold text-slate-300">
                          Start an official support conversation with {activeSupportStudent?.firstName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Messages sent here appear as &ldquo;YMCA Match Team&rdquo; in their Help &amp; Support inbox (and ring their Bell icon).
                        </p>
                      </div>
                    ) : (
                      supportMessages.map((msg, idx) => {
                        const isAdminMsg = msg.senderRole === "admin";
                        return (
                          <div
                            key={msg._id || idx}
                            className={`flex flex-col ${isAdminMsg ? "items-end" : "items-start"}`}
                          >
                            <div
                              className={`max-w-[80%] px-4 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed break-words ${
                                isAdminMsg
                                  ? "bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-br-sm"
                                  : "bg-[#171A2B] border border-white/10 text-slate-100 rounded-bl-sm"
                              }`}
                            >
                              <p className="whitespace-pre-wrap">{msg.text}</p>
                            </div>
                            <span className="text-[10px] text-slate-500 mt-1 px-1">
                              {isAdminMsg ? "You (YMCA Support)" : activeSupportStudent?.firstName} •{" "}
                              {formatRelativeTime(msg.createdAt)}
                            </span>
                          </div>
                        );
                      })
                    )}
                    <div ref={supportEndRef} />
                  </div>

                  {/* Reply Input */}
                  <form
                    onSubmit={handleSendSupportReply}
                    className="p-3 sm:p-4 bg-[#111422] border-t border-white/10 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      maxLength={2000}
                      value={supportReplyText}
                      onChange={(e) => setSupportReplyText(e.target.value)}
                      placeholder={`Reply to ${activeSupportStudent?.firstName || "student"} as YMCA Support...`}
                      className="flex-1 bg-[#171A2B] border border-white/10 focus:border-emerald-500 rounded-xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={sendingSupportReply || !supportReplyText.trim()}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50 transition-all"
                    >
                      {sendingSupportReply ? (
                        <span className="loading loading-spinner loading-xs" />
                      ) : (
                        <>
                          <Send className="w-3.5 h-3.5" />
                          <span>Send</span>
                        </>
                      )}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Confirmation Modal: Ban / Unban */}
      {confirmBanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-sm bg-[#111422] border border-white/10 rounded-3xl p-6 shadow-2xl space-y-4 text-white animate-slide-up">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-500 mx-auto">
              <Ban className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="font-extrabold text-base text-white">
                {confirmBanModal.isBanning ? "Ban" : "Unban"} {confirmBanModal.user.firstName}?
              </h3>
              <p className="text-xs text-slate-400">
                {confirmBanModal.isBanning
                  ? "This student will be locked out from logging in and accessing YMCA Match."
                  : "This student will regain normal access to YMCA Match."}
              </p>
            </div>

            {confirmBanModal.isBanning && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-300">
                  Suspension Reason (displayed to user):
                </label>
                <input
                  type="text"
                  placeholder="e.g. Inappropriate profile photos / Harassment"
                  value={banReasonInput}
                  onChange={(e) => setBanReasonInput(e.target.value)}
                  className="w-full px-3 py-2 bg-[#171A2B] border border-white/10 rounded-xl text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => {
                  setConfirmBanModal(null);
                  setBanReasonInput("");
                }}
                disabled={actionLoading}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 font-semibold text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleBanToggle}
                disabled={actionLoading}
                className={`flex-1 py-2.5 rounded-xl font-bold text-xs shadow-md transition-all flex items-center justify-center gap-1.5 ${
                  confirmBanModal.isBanning
                    ? "bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/30"
                    : "bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/30"
                }`}
              >
                {actionLoading ? (
                  <span className="loading loading-spinner loading-xs"></span>
                ) : (
                  <span>{confirmBanModal.isBanning ? "Confirm Ban" : "Confirm Unban"}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Delete Account */}
      {confirmDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-sm bg-[#111422] border border-white/10 rounded-3xl p-6 shadow-2xl space-y-4 text-white animate-slide-up">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-500 mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="font-extrabold text-base text-white">
                Permanently Delete {confirmDeleteModal.firstName}'s Account?
              </h3>
              <p className="text-xs text-slate-400">
                This will delete their profile, photos, chat history, matches, and all reports. This action CANNOT be undone.
              </p>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => setConfirmDeleteModal(null)}
                disabled={actionLoading}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 font-semibold text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteAccount}
                disabled={actionLoading}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-md shadow-rose-600/30 transition-all flex items-center justify-center gap-1.5"
              >
                {actionLoading ? (
                  <span className="loading loading-spinner loading-xs"></span>
                ) : (
                  <span>Delete Permanently</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
