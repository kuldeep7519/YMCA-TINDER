import React, { useState, useRef, useEffect } from "react";
import { useSelector, useDispatch } from "react-redux";
import { Link, useNavigate, useLocation } from "react-router-dom";
import {
  Flame,
  Heart,
  Sparkles,
  User as UserIcon,
  LogOut,
  MessageCircleHeart,
  ShieldAlert,
  ShieldCheck,
  Bell,
  CheckCheck,
  Trash2,
  X,
} from "lucide-react";
import axiosClient from "../utils/axiosClient";
import { disconnectSocket } from "../utils/socket";
import { removeUser } from "../utils/userSlice";
import {
  clearUnreadCount,
  dismissToast,
  markSystemNotificationRead,
  markAllSystemNotificationsRead,
  removeSystemNotification,
  clearAllSystemNotifications,
} from "../utils/notificationSlice";
import {
  getNotificationMeta,
  isSafeInternalRoute,
  formatRelativeTime,
} from "../utils/notificationMeta";

const Navbar = () => {
  const user = useSelector((store) => store.user);
  const requests = useSelector((store) => store.requests);
  const connections = useSelector((store) => store.connections);
  const unreadCount = useSelector((store) => store.notifications.unreadCount);
  const systemItems = useSelector((store) => store.notifications.systemItems || []);
  const bellUnreadCount = useSelector((store) => store.notifications.bellUnreadCount || 0);
  const [bellOpen, setBellOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const bellContainerRef = useRef(null);
  const profileMenuRef = useRef(null);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    setBellOpen(false);
    setProfileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (bellContainerRef.current && !bellContainerRef.current.contains(e.target)) {
        setBellOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
        setProfileMenuOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === "Escape") {
        setBellOpen(false);
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, []);

  const handleLogout = async () => {
    try {
      await axiosClient.post("/logout");
    } catch (err) {
      console.error("Logout failed:", err);
    } finally {
      disconnectSocket();
      dispatch(clearUnreadCount());
      dispatch(dismissToast());
      dispatch(clearAllSystemNotifications());
      dispatch(removeUser());
      navigate("/login");
    }
  };

  const handleOpenNotification = async (item) => {
    if (!item.isRead) {
      dispatch(markSystemNotificationRead(item._id));
      axiosClient.patch(`/notifications/${item._id}/read`).catch(() => {});
    }
    setBellOpen(false);
    if (isSafeInternalRoute(item.link)) {
      navigate(item.link);
    }
  };

  const handleMarkAllRead = async () => {
    dispatch(markAllSystemNotificationsRead());
    axiosClient.patch("/notifications/read-all").catch(() => {});
  };

  const handleDeleteOne = async (e, id) => {
    e.stopPropagation();
    dispatch(removeSystemNotification(id));
    axiosClient.delete(`/notifications/${id}`).catch(() => {});
  };

  const handleClearAll = async () => {
    dispatch(clearAllSystemNotifications());
    axiosClient.delete("/notifications/clear-all").catch(() => {});
  };

  const isActive = (path) => location.pathname === path;

  return (
    <>
      <header className="sticky top-0 z-50 glass-nav transition-all duration-300">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 relative">
          {/* Brand / Logo */}
          <Link to="/" className="flex items-center gap-2 sm:gap-2.5 group shrink-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-[#6366F1] via-[#A855F7] to-[#EC4899] flex items-center justify-center shadow-lg shadow-purple-500/25 group-hover:scale-105 transition-transform duration-200">
              <Flame className="w-5 h-5 sm:w-6 sm:h-6 text-white fill-white" />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-lg sm:text-xl tracking-tight bg-gradient-to-r from-white via-slate-100 to-purple-200 bg-clip-text text-transparent">
                YMCA<span className="bg-gradient-to-r from-[#A855F7] to-[#EC4899] bg-clip-text text-transparent">Match</span>
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-300 border border-purple-500/20 uppercase tracking-widest hidden sm:inline-block">
                JC Bose UST
              </span>
            </div>
          </Link>

          {/* Desktop / Tablet Center Navigation */}
          {user && (
            <nav className="hidden md:flex items-center gap-2">
              <Link
                to="/"
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
                  isActive("/")
                    ? "bg-gradient-to-r from-purple-500/20 to-pink-500/20 text-white border border-purple-500/30 shadow-sm shadow-purple-500/10"
                    : "text-slate-300 hover:text-white hover:bg-white/5"
                }`}
              >
                <Flame className="w-4 h-4 text-[#A855F7]" />
                <span>Discover</span>
              </Link>

              <Link
                to="/matches"
                onClick={() => dispatch(clearUnreadCount())}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all relative ${
                  isActive("/matches") || location.pathname.startsWith("/chat")
                    ? "bg-gradient-to-r from-purple-500/20 to-pink-500/20 text-white border border-purple-500/30 shadow-sm shadow-purple-500/10"
                    : "text-slate-300 hover:text-white hover:bg-white/5"
                }`}
              >
                <div className="relative flex items-center">
                  <MessageCircleHeart className="w-4 h-4 text-[#EC4899]" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-pink-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-pink-500"></span>
                    </span>
                  )}
                </div>
                <span>Campus Matches</span>
                {unreadCount > 0 ? (
                  <span className="badge badge-xs bg-gradient-to-r from-purple-600 to-pink-600 text-white font-black px-1.5 py-2 border-0 animate-pulse shadow-md shadow-pink-500/30">
                    {unreadCount}
                  </span>
                ) : connections && connections.length > 0 ? (
                  <span className="badge badge-xs bg-gradient-to-r from-purple-600 to-pink-600 text-white font-bold px-1.5 py-2 border-0">
                    {connections.length}
                  </span>
                ) : null}
              </Link>

              <Link
                to="/requests"
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all relative ${
                  isActive("/requests")
                    ? "bg-gradient-to-r from-purple-500/20 to-pink-500/20 text-white border border-purple-500/30 shadow-sm shadow-purple-500/10"
                    : "text-slate-300 hover:text-white hover:bg-white/5"
                }`}
              >
                <div className="relative flex items-center">
                  <Sparkles className="w-4 h-4 text-[#6366F1]" />
                  {requests && requests.length > 0 && !isActive("/requests") && (
                    <span className="absolute -top-1.5 -right-1.5 flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-purple-500"></span>
                    </span>
                  )}
                </div>
                <span>Requests</span>
                {requests && requests.length > 0 && (
                  <span className="badge badge-xs bg-gradient-to-r from-[#6366F1] to-[#A855F7] text-white font-bold px-1.5 py-2 border-0 shadow-sm shadow-purple-500/20">
                    {requests.length}
                  </span>
                )}
              </Link>
            </nav>
          )}

          {/* Right Section: Notification Bell & Always-Visible Profile Menu */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {user && (
              <div ref={bellContainerRef} className="sm:relative">
                <button
                  type="button"
                  onClick={() => {
                    setBellOpen((prev) => !prev);
                    setProfileMenuOpen(false);
                  }}
                  className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition-all ${
                    bellOpen
                      ? "bg-purple-500/20 border-purple-500/50 text-white"
                      : "bg-white/5 hover:bg-white/10 border-white/10 text-slate-300 hover:text-white"
                  }`}
                  title="Campus Notifications"
                  aria-label="Notifications"
                >
                  <Bell className="w-4 h-4" />
                  {bellUnreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-gradient-to-r from-rose-500 to-pink-600 text-white text-[10px] font-black flex items-center justify-center shadow-lg shadow-rose-500/40 ring-2 ring-[#07080E]">
                      {bellUnreadCount > 99 ? "99+" : bellUnreadCount}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div className="absolute left-3 right-3 sm:left-auto sm:right-0 top-full mt-2.5 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-[#0F1221] border border-purple-500/30 shadow-[0_24px_70px_rgba(0,0,0,0.95)] overflow-hidden z-[80] animate-fade-in">
                    {/* Drawer Header */}
                    <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-[#161A2E]">
                      <div className="flex items-center gap-2">
                        <Bell className="w-4 h-4 text-purple-400" />
                        <h3 className="text-sm font-extrabold text-white">Notifications</h3>
                        {bellUnreadCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-bold">
                            {bellUnreadCount} new
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {bellUnreadCount > 0 && (
                          <button
                            type="button"
                            onClick={handleMarkAllRead}
                            className="px-2 py-1 rounded-lg bg-white/5 hover:bg-purple-500/20 text-[11px] font-semibold text-slate-300 hover:text-purple-200 flex items-center gap-1 transition-colors"
                            title="Mark all read"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            <span>Read all</span>
                          </button>
                        )}
                        {systemItems.length > 0 && (
                          <button
                            type="button"
                            onClick={handleClearAll}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors"
                            title="Clear all notifications"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Notification List */}
                    <div className="max-h-[65vh] sm:max-h-96 overflow-y-auto divide-y divide-white/5">
                      {systemItems.length === 0 ? (
                        <div className="py-10 px-4 text-center space-y-2">
                          <div className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-slate-500">
                            <Bell className="w-5 h-5" />
                          </div>
                          <p className="text-xs font-bold text-slate-300">You&apos;re all caught up!</p>
                          <p className="text-[11px] text-slate-500">
                            Campus notices, matches, and likes will appear here.
                          </p>
                        </div>
                      ) : (
                        systemItems.map((item) => {
                          const meta = getNotificationMeta(item.type);
                          const TypeIcon = meta.Icon;
                          return (
                            <div
                              key={item._id}
                              onClick={() => handleOpenNotification(item)}
                              className={`px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer group ${
                                item.isRead
                                  ? "bg-[#0F1221] hover:bg-[#161A2E]"
                                  : "bg-[#191834] hover:bg-[#221F44]"
                              }`}
                            >
                              <div
                                className={`w-9 h-9 rounded-xl bg-gradient-to-tr ${meta.avatarClass} flex items-center justify-center flex-shrink-0 shadow-md mt-0.5`}
                              >
                                <TypeIcon className="w-4 h-4 text-white" />
                              </div>

                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                                    {!item.isRead && (
                                      <span className="w-2 h-2 rounded-full bg-pink-500 flex-shrink-0" />
                                    )}
                                    <span className="truncate">{item.title}</span>
                                  </p>
                                  <span className="text-[10px] text-slate-400 flex-shrink-0">
                                    {formatRelativeTime(item.createdAt)}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-300 mt-0.5 leading-snug break-words">
                                  {item.message}
                                </p>
                                <div className="flex items-center gap-2 mt-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full border text-[9px] font-bold uppercase tracking-wider ${meta.badgeClass}`}
                                  >
                                    {item.senderLabel || meta.label}
                                  </span>
                                  {isSafeInternalRoute(item.link) && (
                                    <span className="text-[10px] text-purple-400 font-semibold group-hover:underline">
                                      Tap to open →
                                    </span>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={(e) => handleDeleteOne(e, item._id)}
                                className="opacity-60 sm:opacity-0 group-hover:opacity-100 p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition-all flex-shrink-0"
                                title="Remove"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {user ? (
              <div ref={profileMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen((prev) => !prev);
                    setBellOpen(false);
                  }}
                  aria-label="Open Profile Menu"
                  aria-expanded={profileMenuOpen}
                  className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full p-0.5 border transition-all flex items-center justify-center shrink-0 ${
                    profileMenuOpen || isActive("/profile")
                      ? "border-purple-400 ring-2 ring-purple-500/50"
                      : "border-white/15 hover:border-purple-500/50 ring-2 ring-purple-500/25"
                  }`}
                >
                  <img
                    src={
                      user.photoUrl ||
                      "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250"
                    }
                    alt={user.firstName}
                    className="object-cover w-full h-full rounded-full"
                    onError={(e) => {
                      e.target.src =
                        "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250";
                    }}
                  />
                </button>

                {profileMenuOpen && (
                  <ul className="absolute right-0 top-full mt-2.5 z-[80] p-2 shadow-[0_24px_70px_rgba(0,0,0,0.95)] bg-[#0F1221] rounded-2xl w-56 max-w-[calc(100vw-1.5rem)] border border-white/15 text-slate-200 animate-fade-in space-y-0.5">
                    <li className="px-3 py-2 border-b border-white/10 mb-1">
                      <p className="font-bold text-white text-sm truncate">
                        {user.firstName} {user.lastName}
                      </p>
                      <p className="text-[11px] text-purple-400 font-medium truncate">
                        {user.branch || "YMCA Student"}
                      </p>
                    </li>
                    <li>
                      <Link
                        to="/profile"
                        className="flex items-center gap-2.5 px-3 py-2 text-xs font-semibold hover:bg-white/5 rounded-xl transition-colors"
                      >
                        <UserIcon className="w-4 h-4 text-purple-400" />
                        <span>Edit Profile</span>
                      </Link>
                    </li>
                    <li>
                      <Link
                        to="/matches"
                        onClick={() => dispatch(clearUnreadCount())}
                        className="flex items-center gap-2.5 px-3 py-2 text-xs font-semibold hover:bg-white/5 rounded-xl transition-colors"
                      >
                        <Heart className="w-4 h-4 text-pink-400" />
                        <span>Campus Matches</span>
                      </Link>
                    </li>
                    <li>
                      <Link
                        to="/support"
                        className="flex items-center gap-2.5 px-3 py-2 text-xs font-semibold hover:bg-white/5 rounded-xl transition-colors"
                      >
                        <ShieldCheck className="w-4 h-4 text-sky-400" />
                        <span>Help & Support</span>
                      </Link>
                    </li>
                    {(user.role === "admin" || user.email === "kuldeeprao9812@gmail.com") &&
                      user.email === "kuldeeprao9812@gmail.com" && (
                        <li>
                          <Link
                            to="/admin"
                            className="flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-purple-500/15 text-purple-300 font-semibold rounded-xl transition-colors"
                          >
                            <ShieldAlert className="w-4 h-4 text-purple-400" />
                            <span>Moderation HQ</span>
                          </Link>
                        </li>
                      )}
                    <li className="pt-1 mt-1 border-t border-white/10">
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 rounded-xl font-semibold transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Sign Out</span>
                      </button>
                    </li>
                  </ul>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  to="/login"
                  className="px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] hover:opacity-90 shadow-md shadow-purple-500/25 transition-all"
                >
                  Get Started
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Thumb-friendly Fixed Bottom Tab Bar for Mobile / Phone Viewports */}
      {user && (
        <nav
          aria-label="Mobile Navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-50 glass-nav border-t border-white/10 border-b-0 px-2 pt-1.5 pb-[calc(env(safe-area-inset-bottom,0px)+0.45rem)]"
        >
          <div className="grid grid-cols-4 gap-1 max-w-md mx-auto">
            <Link
              to="/"
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all ${
                isActive("/") ? "text-white bg-purple-500/15" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Flame className={`w-5 h-5 ${isActive("/") ? "text-[#A855F7] fill-[#A855F7]/20" : ""}`} />
              <span className="text-[10px] font-bold">Discover</span>
            </Link>

            <Link
              to="/matches"
              onClick={() => dispatch(clearUnreadCount())}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all ${
                isActive("/matches") || location.pathname.startsWith("/chat")
                  ? "text-white bg-purple-500/15"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <div className="relative">
                <MessageCircleHeart
                  className={`w-5 h-5 ${
                    isActive("/matches") || location.pathname.startsWith("/chat") ? "text-[#EC4899]" : ""
                  }`}
                />
                {unreadCount > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-gradient-to-r from-purple-600 to-pink-600 text-white text-[9px] font-black flex items-center justify-center animate-pulse">
                    {unreadCount}
                  </span>
                ) : connections && connections.length > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-purple-600/90 text-white text-[9px] font-bold flex items-center justify-center">
                    {connections.length}
                  </span>
                ) : null}
              </div>
              <span className="text-[10px] font-bold">Matches</span>
            </Link>

            <Link
              to="/requests"
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all ${
                isActive("/requests") ? "text-white bg-purple-500/15" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <div className="relative">
                <Sparkles className={`w-5 h-5 ${isActive("/requests") ? "text-[#6366F1]" : ""}`} />
                {requests && requests.length > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-gradient-to-r from-[#6366F1] to-[#A855F7] text-white text-[9px] font-bold flex items-center justify-center">
                    {requests.length}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-bold">Requests</span>
            </Link>

            <Link
              to="/profile"
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-all ${
                isActive("/profile") ? "text-white bg-purple-500/15" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full overflow-hidden ring-1 ${
                  isActive("/profile") ? "ring-purple-400" : "ring-white/30"
                }`}
              >
                <img
                  src={
                    user.photoUrl ||
                    "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=100"
                  }
                  alt={user.firstName}
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    e.target.src =
                      "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=100";
                  }}
                />
              </div>
              <span className="text-[10px] font-bold">Profile</span>
            </Link>
          </div>
        </nav>
      )}
    </>
  );
};

export default Navbar;
