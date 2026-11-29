"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

const THEME_STORAGE_KEY = "theme";
const VALID_THEMES = new Set(["light", "auto", "dark"]);

const ThemeContext = createContext({
  theme: "light",
  resolvedTheme: "light",
  setTheme: () => {},
});

function getStoredTheme() {
  if (typeof window === "undefined") return "light";
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  return VALID_THEMES.has(stored) ? stored : "light";
}

function getSystemIsDark() {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyThemeClass(theme) {
  if (typeof document === "undefined") return;
  const isDark = theme === "dark" || (theme === "auto" && getSystemIsDark());
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
}

function subscribeTheme(callback) {
  const onStorage = (e) => {
    if (e.key === THEME_STORAGE_KEY || e.key === null) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("theme-change", callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("theme-change", callback);
  };
}

function subscribeSystemTheme(callback) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

export function ThemeProvider({ children }) {
  const theme = useSyncExternalStore(
    subscribeTheme,
    getStoredTheme,
    () => "light",
  );

  const systemIsDark = useSyncExternalStore(
    subscribeSystemTheme,
    getSystemIsDark,
    () => false,
  );

  const resolvedTheme =
    theme === "dark" || (theme === "auto" && systemIsDark) ? "dark" : "light";

  useEffect(() => {
    applyThemeClass(theme);
  }, [theme, systemIsDark]);

  const setTheme = (nextTheme) => {
    if (!VALID_THEMES.has(nextTheme)) return;
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    applyThemeClass(nextTheme);
    window.dispatchEvent(new Event("theme-change"));
  };

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
