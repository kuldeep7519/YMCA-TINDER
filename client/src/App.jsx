import React, { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Provider } from "react-redux";
import appStore from "./utils/appStore";
import Body from "./components/Body";
import Feed from "./pages/Feed";

const Login = lazy(() => import("./pages/Login"));
const Profile = lazy(() => import("./pages/Profile"));
const Connections = lazy(() => import("./pages/Connections"));
const Requests = lazy(() => import("./pages/Requests"));
const Chat = lazy(() => import("./pages/Chat"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const Support = lazy(() => import("./pages/Support"));

const RouteLoader = () => (
  <div className="min-h-[60vh] flex items-center justify-center">
    <span className="loading loading-spinner loading-lg text-[#A855F7]" />
  </div>
);

function App() {
  return (
    <Provider store={appStore}>
      <BrowserRouter>
        <Suspense fallback={<RouteLoader />}>
          <Routes>
            <Route path="/" element={<Body />}>
              <Route index element={<Feed />} />
              <Route path="feed" element={<Navigate to="/" replace />} />
              <Route path="login" element={<Login />} />
              <Route path="profile" element={<Profile />} />
              <Route path="matches" element={<Connections />} />
              <Route path="matches/:targetUserId" element={<Chat />} />
              <Route path="chat/:targetUserId" element={<Chat />} />
              <Route path="requests" element={<Requests />} />
              <Route path="support" element={<Support />} />
            </Route>
            <Route path="/admin" element={<AdminDashboard />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </Provider>
  );
}

export default App;
