import React, { useEffect, useState, useRef } from "react";
import { useSelector, useDispatch } from "react-redux";
import axiosClient from "../utils/axiosClient";
import {
  addFeed,
  appendFeed,
  restoreUserToFeed,
  removeUserFromFeed,
} from "../utils/feedSlice";
import { setQuota } from "../utils/quotaSlice";
import { removeRequest } from "../utils/requestSlice";
import { addConnections } from "../utils/connectionSlice";
import SwipeCard from "../components/SwipeCard";
import MatchModal from "../components/MatchModal";
import FilterModal from "../components/FilterModal";
import TeaserFeed from "../components/TeaserFeed";
import DailyLimitModal from "../components/DailyLimitModal";
import {
  RefreshCw,
  Sparkles,
  HeartCrack,
  Users,
  SlidersHorizontal,
  Flame,
  AlertTriangle,
} from "lucide-react";
import { Link } from "react-router-dom";

const Feed = () => {
  const feed = useSelector((store) => store.feed);
  const loggedInUser = useSelector((store) => store.user);
  const quota = useSelector((store) => store.quota);
  const dispatch = useDispatch();

  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [recoverablePassCount, setRecoverablePassCount] = useState(0);
  const [recyclingPasses, setRecyclingPasses] = useState(false);
  const [matchedUser, setMatchedUser] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [showDailyLimitModal, setShowDailyLimitModal] = useState(false);
  const toastTimerRef = useRef(null);
  const fetchingMoreRef = useRef(false);
  const requestSeqRef = useRef(0);
  const loadedUserIdRef = useRef(null);

  const [filters, setFilters] = useState({
    gender: "all",
    branch: "all",
    year: "all",
  });

  const activeFilterCount =
    (filters.gender !== "all" ? 1 : 0) +
    (filters.branch !== "all" ? 1 : 0) +
    (filters.year !== "all" ? 1 : 0);

  const showFeedToast = (msg, durationMs = 2500) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), durationMs);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const getFeed = async (activeFilters = filters, { append = false } = {}) => {
    if (append && fetchingMoreRef.current) return;
    const reqId = append ? requestSeqRef.current : ++requestSeqRef.current;

    try {
      if (append) {
        fetchingMoreRef.current = true;
      } else {
        setLoading(true);
        setFetchError(null);
      }

      const params = { limit: 25 };
      if (activeFilters.gender && activeFilters.gender !== "all") {
        params.gender = activeFilters.gender;
      }
      if (activeFilters.branch && activeFilters.branch !== "all") {
        params.branch = activeFilters.branch;
      }
      if (activeFilters.year && activeFilters.year !== "all") {
        params.year = activeFilters.year;
      }
      if (append && Array.isArray(feed) && feed.length > 0) {
        params.excludeIds = feed.map((u) => u._id).join(",");
      }

      const res = await axiosClient.get("/user/feed", { params });
      if (reqId !== requestSeqRef.current) return;

      const incoming = res.data?.data || [];
      if (append) {
        if (incoming.length > 0) {
          dispatch(appendFeed(incoming));
        }
        setHasMore(incoming.length > 0 && Boolean(res.data?.hasMore));
      } else {
        dispatch(addFeed(incoming));
        setHasMore(Boolean(res.data?.hasMore));
        if (typeof res.data?.recoverablePassCount === "number") {
          setRecoverablePassCount(res.data.recoverablePassCount);
        }
      }

      if (res.data?.quota) {
        dispatch(setQuota(res.data.quota));
      }
    } catch (err) {
      if (!append && reqId === requestSeqRef.current) {
        setFetchError(err.response?.data?.message || "Failed to load campus feed. Please try again.");
      }
      console.error("Failed to fetch feed:", err);
    } finally {
      if (append) {
        fetchingMoreRef.current = false;
      } else if (reqId === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    const uid = loggedInUser?._id || null;
    if (!uid) {
      loadedUserIdRef.current = null;
      return;
    }
    const switchedUser = loadedUserIdRef.current !== uid;
    if (switchedUser || !feed) {
      loadedUserIdRef.current = uid;
      getFeed();
    }
  }, [feed, loggedInUser?._id]);

  // Pre-fetch next batch cleanly while cards remain and server indicates more profiles exist
  useEffect(() => {
    if (loggedInUser?._id && Array.isArray(feed) && feed.length > 0 && feed.length <= 2 && hasMore && !loading) {
      getFeed(filters, { append: true });
    }
  }, [feed?.length, hasMore, loading, loggedInUser?._id]);

  // If visitor is unauthenticated, render the Teaser / Blurred Feed
  if (!loggedInUser) {
    return <TeaserFeed />;
  }

  const handleApplyFilters = (newFilters) => {
    setFilters(newFilters);
    getFeed(newFilters);
    showFeedToast("Discovery preferences updated!");
  };

  const handleResetFilters = () => {
    const defaultFilters = { gender: "all", branch: "all", year: "all" };
    setFilters(defaultFilters);
    getFeed(defaultFilters);
    showFeedToast("Preferences reset to all YMCA students.");
  };

  const handleRecyclePasses = async () => {
    if (recyclingPasses) return;
    try {
      setRecyclingPasses(true);
      const res = await axiosClient.post("/user/feed/recycle-passes");
      setRecoverablePassCount(0);
      showFeedToast(res.data?.message || "Restored passed profiles for a second look!", 3000);
      await getFeed(filters);
    } catch (err) {
      showFeedToast(err.response?.data?.message || "Could not restore passed profiles.", 3000);
    } finally {
      setRecyclingPasses(false);
    }
  };

  const handleSwipe = async (status, targetUserId) => {
    // If daily campus swipe limit reached on like/superlike, show limit modal
    if (
      (status === "interested" || status === "superlike") &&
      quota &&
      quota.remainingSwipes <= 0
    ) {
      setShowDailyLimitModal(true);
      return;
    }

    const currentCard = feed?.find((u) => u._id === targetUserId);

    // Optimistically remove card from deck
    dispatch(removeUserFromFeed(targetUserId));

    try {
      const res = await axiosClient.post(`/request/send/${status}/${targetUserId}`);

      if (res.data?.remainingSwipes !== undefined) {
        dispatch(
          setQuota({
            remainingSwipes: res.data.remainingSwipes,
            dailyLimit: res.data.dailyLimit || 15,
          })
        );
      }

      // If both students liked each other, sync requests/connections and show "It's a Match!" modal
      if (res.data?.isMatch) {
        setMatchedUser(res.data.matchedUser || currentCard);
        dispatch(removeRequest(targetUserId));
        axiosClient
          .get("/user/connection")
          .then((connRes) => {
            if (Array.isArray(connRes.data?.data)) {
              dispatch(addConnections(connRes.data.data));
            }
          })
          .catch(() => {});
      } else if (status === "superlike") {
        showFeedToast(`You Super Liked ${currentCard?.firstName || "this student"}! ⭐ Campus Crush sent!`);
      } else if (status === "interested") {
        showFeedToast(`You liked ${currentCard?.firstName || "this student"}! 💖`);
      } else {
        setRecoverablePassCount((c) => c + 1);
        showFeedToast(`Passed on ${currentCard?.firstName || "student"}.`);
      }
    } catch (err) {
      if (currentCard) {
        dispatch(restoreUserToFeed(currentCard));
      }
      if (err.response?.status === 429 || err.response?.data?.limitReached) {
        dispatch(setQuota({ remainingSwipes: 0 }));
        setShowDailyLimitModal(true);
      } else {
        showFeedToast(err.response?.data?.message || "Could not save swipe. Card restored.", 3000);
      }
      console.error("Error sending swipe:", err);
    }
  };

  const handleBlock = async (targetUserId) => {
    const student = feed?.find((u) => u._id === targetUserId);
    dispatch(removeUserFromFeed(targetUserId));
    try {
      await axiosClient.post(`/user/block/${targetUserId}`);
      showFeedToast(`Blocked ${student?.firstName || "user"}. They won't appear again.`, 3000);
    } catch (err) {
      if (student) dispatch(restoreUserToFeed(student));
      showFeedToast(err.response?.data?.message || "Could not block user. Please retry.", 3000);
      console.error("Error blocking user:", err);
    }
  };

  const handleReport = (targetUserId, wasBlocked) => {
    if (wasBlocked) {
      dispatch(removeUserFromFeed(targetUserId));
    }
    showFeedToast("Report submitted. Thank you for keeping YMCA Match safe.", 3500);
  };

  return (
    <div className="min-h-[calc(100dvh-8.5rem)] md:min-h-[calc(100vh-4rem)] flex flex-col items-center justify-center px-3 sm:px-4 py-3 sm:py-6 relative">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 z-40 bg-[#111422]/95 backdrop-blur-xl border border-purple-500/30 text-white text-xs font-semibold px-4 py-2.5 rounded-2xl shadow-xl animate-fade-in flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#A855F7]" />
          {toastMessage}
        </div>
      )}

      {/* Discovery Filters Modal */}
      <FilterModal
        isOpen={showFilterModal}
        onClose={() => setShowFilterModal(false)}
        filters={filters}
        onApplyFilters={handleApplyFilters}
        onResetFilters={handleResetFilters}
      />

      {/* Match Popup Modal */}
      <MatchModal
        isOpen={!!matchedUser}
        matchedUser={matchedUser}
        loggedInUser={loggedInUser}
        onClose={() => setMatchedUser(null)}
      />

      {/* Daily Campus Swipe Limit Modal */}
      <DailyLimitModal
        isOpen={showDailyLimitModal}
        onClose={() => setShowDailyLimitModal(false)}
        dailyLimit={quota?.dailyLimit || 15}
        remainingSwipes={quota?.remainingSwipes ?? 15}
      />

      {/* Discovery Header Controls */}
      <div className="w-full max-w-sm sm:max-w-md flex items-center justify-between mb-4 px-1">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <div className="flex items-center gap-1.5 text-slate-300">
            <Flame className="w-4 h-4 text-[#A855F7] fill-[#A855F7]" />
            <span>Discover</span>
          </div>

          {/* Daily Swipes Counter Badge (Persists in Redux across all page navigations) */}
          <button
            onClick={() => setShowDailyLimitModal(true)}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold border transition-all cursor-pointer hover:scale-105 active:scale-95 shadow-sm ${
              (quota?.remainingSwipes ?? 15) === 0
                ? "bg-rose-500/20 border-rose-500/40 text-rose-300 animate-pulse hover:bg-rose-500/30 shadow-rose-500/20"
                : (quota?.remainingSwipes ?? 15) <= 5
                ? "bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30 shadow-amber-500/10"
                : "bg-purple-500/20 border-purple-500/40 text-purple-300 hover:bg-purple-500/30 shadow-purple-500/10"
            }`}
            title="Click to view daily swipe balance and recharge timer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#EC4899]" />
            <span>{(quota?.remainingSwipes ?? 15)}/{quota?.dailyLimit || 15} left</span>
          </button>
        </div>

        {/* Discovery Gender Filter Button */}
        <button
          onClick={() => setShowFilterModal(true)}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all border ${
            activeFilterCount > 0
              ? "bg-purple-500/15 border-purple-500/40 text-purple-300 shadow-sm shadow-purple-500/20"
              : "bg-white/5 border-white/10 text-slate-300 hover:text-white hover:bg-white/10"
          }`}
          title="Change Discovery Preference"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#A855F7]" />
          <span>
            {activeFilterCount > 1
              ? `${activeFilterCount} Filters`
              : filters.branch !== "all"
              ? filters.branch.split("(")[0].trim()
              : filters.year !== "all"
              ? filters.year.split(" ")[0]
              : filters.gender === "female"
              ? "Women"
              : filters.gender === "male"
              ? "Men"
              : filters.gender === "others"
              ? "Others"
              : "Filters"}
          </span>
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-purple-500 text-white text-[10px] font-black leading-tight">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      {loading ? (
        <div className="flex flex-col items-center gap-4 text-center py-20">
          <span className="loading loading-spinner loading-lg text-[#A855F7]"></span>
          <p className="text-slate-400 font-medium text-sm animate-pulse">
            Finding YMCA students near you...
          </p>
        </div>
      ) : feed && feed.length > 0 ? (
        <div className="relative w-full max-w-sm sm:max-w-md flex flex-col items-center">
          {/* Deck Stacking Effect */}
          {feed.length > 1 && (
            <div className="absolute top-2 w-[92%] h-[min(540px,calc(100dvh-12.5rem))] min-h-[430px] sm:h-[620px] rounded-3xl bg-[#0c0d16] border border-white/5 opacity-50 scale-95 pointer-events-none -z-10 shadow-lg" />
          )}

          {/* Top Card */}
          <SwipeCard
            key={feed[0]._id}
            user={feed[0]}
            isTop={true}
            onSwipe={handleSwipe}
            onBlock={handleBlock}
            onReport={handleReport}
          />

          {/* Remaining Count Indicator */}
          <div className="mt-4 flex items-center gap-2 text-xs font-semibold text-slate-400 bg-white/5 px-3 py-1.5 rounded-full border border-white/5">
            <Users className="w-3.5 h-3.5 text-[#A855F7]" />
            <span>{feed.length} students in queue</span>
            {activeFilterCount > 0 && (
              <span className="text-[#EC4899] text-[11px] font-bold">
                ({activeFilterCount} {activeFilterCount === 1 ? "filter" : "filters"} active)
              </span>
            )}
          </div>
        </div>
      ) : fetchError ? (
        /* Feed Error State */
        <div className="max-w-md w-full bg-[#111422] rounded-3xl p-6 sm:p-8 text-center border border-rose-500/30 shadow-2xl space-y-5 animate-fade-in">
          <div className="w-16 h-16 mx-auto rounded-3xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-black text-white">Couldn&apos;t Load Discover Feed</h3>
            <p className="text-slate-400 text-xs sm:text-sm leading-relaxed">{fetchError}</p>
          </div>
          <button
            onClick={() => getFeed(filters)}
            className="w-full px-5 py-3 rounded-2xl bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white font-bold text-sm shadow-lg shadow-purple-500/25 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            Retry Loading Feed
          </button>
        </div>
      ) : (
        /* Empty Deck State */
        <div className="max-w-md w-full bg-[#111422] rounded-3xl p-6 sm:p-8 text-center border border-white/10 shadow-2xl space-y-5 sm:space-y-6 animate-fade-in">
          <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto rounded-3xl bg-gradient-to-tr from-purple-500/20 to-pink-500/20 border border-purple-500/30 flex items-center justify-center text-[#A855F7]">
            <HeartCrack className="w-8 h-8 sm:w-10 sm:h-10" />
          </div>

          <div className="space-y-2">
            <h3 className="text-xl sm:text-2xl font-black text-white">
              {activeFilterCount > 0 ? "No Profiles Match Filter" : "That's Everyone for Today!"}
            </h3>
            <p className="text-slate-400 text-xs sm:text-sm leading-relaxed">
              {activeFilterCount > 0
                ? "Switch preferences back to view all students across JC Bose UST campus."
                : recoverablePassCount > 0
                ? `You've seen every new student right now, or give ${recoverablePassCount} passed profile${recoverablePassCount === 1 ? "" : "s"} a second look!`
                : "You've swiped through all available JC Bose UST profiles. Check back later or review your incoming requests!"}
            </p>
          </div>

          <div className="flex flex-col items-center justify-center gap-2.5 pt-1">
            {activeFilterCount > 0 ? (
              <button
                onClick={handleResetFilters}
                className="w-full px-5 py-3 rounded-2xl bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white font-bold text-sm shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                <RefreshCw className="w-4 h-4" />
                Reset Filters & Refresh
              </button>
            ) : (
              <>
                {recoverablePassCount > 0 && (
                  <button
                    onClick={handleRecyclePasses}
                    disabled={recyclingPasses}
                    className="w-full px-5 py-3 rounded-2xl bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white font-bold text-sm shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Sparkles className="w-4 h-4" />
                    {recyclingPasses
                      ? "Restoring Profiles..."
                      : `Review ${recoverablePassCount} Passed Profile${recoverablePassCount === 1 ? "" : "s"} (Second Look)`}
                  </button>
                )}

                <button
                  onClick={() => getFeed()}
                  className={`w-full px-5 py-3 rounded-2xl font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                    recoverablePassCount > 0
                      ? "bg-white/10 hover:bg-white/15 text-white border border-white/10"
                      : "bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40 hover:scale-[1.02] active:scale-95"
                  }`}
                >
                  <RefreshCw className="w-4 h-4" />
                  Refresh Deck
                </button>
              </>
            )}

            <Link
              to="/requests"
              className="w-full px-5 py-3 rounded-2xl bg-white/5 hover:bg-white/10 text-slate-200 hover:text-white font-semibold text-sm transition-all"
            >
              See Who Liked You
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default Feed;
