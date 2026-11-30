import axios from "axios";
import { BASE_URL } from "./constants";

const axiosClient = axios.create({
  baseURL: BASE_URL,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

let unauthorizedHandler = null;

export const registerUnauthorizedHandler = (handler) => {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) unauthorizedHandler = null;
  };
};

const AUTH_PROBE_ROUTES = [
  "/profile/view",
  "/login",
  "/signup",
  "/send-otp",
  "/verify-otp",
  "/forgot-password/",
  "/admin/verify-passcode",
];

axiosClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const reqUrl = String(error?.config?.url || "");
    const isAuthProbe = AUTH_PROBE_ROUTES.some((route) => reqUrl.includes(route));

    if (status === 401 && !isAuthProbe && typeof unauthorizedHandler === "function") {
      unauthorizedHandler(error);
    }
    return Promise.reject(error);
  }
);

export default axiosClient;
