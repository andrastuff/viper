import axios from "axios";
import { getClientForwardHost } from "@/lib/client-host";

const baseURL =
  process.env.NEXT_PUBLIC_API_URL ||
  "http://localhost:3000/api/v1";
  
const api = axios.create({
  baseURL: baseURL,
  headers: { 
    "Content-Type": "application/json",
    "X-Account-Type": "viper-ai", 
  },
  timeout: 60000,
});

// 🔹 Request Interceptor: Attach Authorization Token
api.interceptors.request.use(
  (config) => {
    if (typeof window !== "undefined") {

      const token = document.cookie
        .split("; ")
        .find(row => row.startsWith("app_token="))
        ?.split("=")[1];
        
      // console.log("API Request Interceptor: Token Retrieved:", token);

      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }

      config.headers["X-Forwarded-Host"] = getClientForwardHost();
    }
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    if (status === 401 || status === 403) {
      if (typeof window !== "undefined") {
        if (window.location.pathname !== "/") {
          window.location.href = "/";
        }
      }
    }
    return Promise.reject(error);
  }
);

export default api;
