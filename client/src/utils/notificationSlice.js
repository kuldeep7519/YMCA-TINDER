import { createSlice } from "@reduxjs/toolkit";

const notificationSlice = createSlice({
  name: "notifications",
  initialState: {
    unreadCount: 0, // Unread chat message count
    toast: null, // Active floating toast (chat message OR system notification)
    onlineUsers: [], // Array of online user IDs
    systemItems: [], // Persistent notifications from MongoDB
    bellUnreadCount: 0, // Unread Bell notifications count
  },
  reducers: {
    addNotification: (state, action) => {
      state.unreadCount += 1;
      state.toast = action.payload;
    },
    clearUnreadCount: (state) => {
      state.unreadCount = 0;
    },
    dismissToast: (state) => {
      state.toast = null;
    },
    setOnlineUsers: (state, action) => {
      state.onlineUsers = action.payload || [];
    },
    setSystemNotifications: (state, action) => {
      const items = action.payload?.data || [];
      state.systemItems = items;
      state.bellUnreadCount =
        typeof action.payload?.unreadCount === "number"
          ? action.payload.unreadCount
          : items.filter((n) => !n.isRead).length;
    },
    prependSystemNotification: (state, action) => {
      const notif = action.payload;
      if (!notif) return;
      const exists = notif._id && state.systemItems.some((item) => item._id === notif._id);
      if (!exists) {
        state.systemItems.unshift(notif);
        if (state.systemItems.length > 50) {
          state.systemItems.pop();
        }
        if (!notif.isRead) {
          state.bellUnreadCount += 1;
        }
      }
      state.toast = { ...notif, isSystem: true };
    },
    markSystemNotificationRead: (state, action) => {
      const id = action.payload;
      const target = state.systemItems.find((item) => item._id === id);
      if (target && !target.isRead) {
        target.isRead = true;
        state.bellUnreadCount = Math.max(0, state.bellUnreadCount - 1);
      }
    },
    markAllSystemNotificationsRead: (state) => {
      state.systemItems.forEach((item) => {
        item.isRead = true;
      });
      state.bellUnreadCount = 0;
    },
    removeSystemNotification: (state, action) => {
      const id = action.payload;
      const idx = state.systemItems.findIndex((item) => item._id === id);
      if (idx > -1) {
        if (!state.systemItems[idx].isRead) {
          state.bellUnreadCount = Math.max(0, state.bellUnreadCount - 1);
        }
        state.systemItems.splice(idx, 1);
      }
    },
    clearAllSystemNotifications: (state) => {
      state.systemItems = [];
      state.bellUnreadCount = 0;
    },
    removeBroadcastById: (state, action) => {
      const broadcastId = action.payload;
      if (!broadcastId) return;
      state.systemItems = state.systemItems.filter((item) => item.broadcastId !== broadcastId);
      state.bellUnreadCount = state.systemItems.filter((item) => !item.isRead).length;
      if (state.toast?.broadcastId === broadcastId) {
        state.toast = null;
      }
    },
  },
});

export const {
  addNotification,
  clearUnreadCount,
  dismissToast,
  setOnlineUsers,
  setSystemNotifications,
  prependSystemNotification,
  markSystemNotificationRead,
  markAllSystemNotificationsRead,
  removeSystemNotification,
  clearAllSystemNotifications,
  removeBroadcastById,
} = notificationSlice.actions;
export default notificationSlice.reducer;
