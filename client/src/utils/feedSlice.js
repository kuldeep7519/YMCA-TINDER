import { createSlice } from "@reduxjs/toolkit";

const feedSlice = createSlice({
  name: "feed",
  initialState: null,
  reducers: {
    addFeed: (_state, action) => {
      return action.payload;
    },
    appendFeed: (state, action) => {
      const incoming = Array.isArray(action.payload) ? action.payload : [];
      if (!Array.isArray(state)) return incoming;
      const seenIds = new Set(state.map((u) => u._id));
      const uniqueNew = incoming.filter((u) => u?._id && !seenIds.has(u._id));
      return [...state, ...uniqueNew];
    },
    restoreUserToFeed: (state, action) => {
      const card = action.payload;
      if (!card?._id) return state;
      if (!Array.isArray(state)) return [card];
      if (state.some((u) => u._id === card._id)) return state;
      return [card, ...state];
    },
    removeUserFromFeed: (state, action) => {
      if (!state) return null;
      return state.filter((user) => user._id !== action.payload);
    },
  },
});

export const { addFeed, appendFeed, restoreUserToFeed, removeUserFromFeed } = feedSlice.actions;
export default feedSlice.reducer;
