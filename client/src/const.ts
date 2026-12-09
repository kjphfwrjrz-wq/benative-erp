export { COOKIE_NAME } from "@shared/const";

/** Send the browser to the shared-password login screen. */
export const goToLogin = () => {
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;
  window.location.assign("/login");
};
