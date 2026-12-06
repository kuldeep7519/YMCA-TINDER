import { configureStore, combineReducers } from "@reduxjs/toolkit";
import userReducer from "./userSlice";
import feedReducer from "./feedSlice";
import connectionReducer from "./connectionSlice";
import requestReducer from "./requestSlice";
import notificationReducer from "./notificationSlice";
import quotaReducer from "./quotaSlice";

const combinedReducer = combineReducers({
  user: userReducer,
  feed: feedReducer,
  connections: connectionReducer,
  requests: requestReducer,
  notifications: notificationReducer,
  quota: quotaReducer,
});

// Reset all user-scoped slices whenever a user signs out, expires (401), or deletes their account
const rootReducer = (state, action) => {
  if (action.type === "user/removeUser") {
    return combinedReducer(undefined, action);
  }
  return combinedReducer(state, action);
};

const appStore = configureStore({
  reducer: rootReducer,
});

export default appStore;
