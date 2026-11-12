"use client";

import { useEffect, useRef, useState } from "react";

const preference = "servinexa-public-theme";

export default function usePublicTheme() {
  const [dark, setDark] = useState(false);
  const explicit = useRef(false);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(preference);
      if (saved === "dark" || saved === "light") {
        explicit.current = true;
        setDark(saved === "dark");
      }
    } catch {}
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const changed = () => {
      if (!explicit.current) setDark(system.matches);
    };
    changed();
    system.addEventListener("change", changed);
    return () => system.removeEventListener("change", changed);
  }, []);
  function changeTheme() {
    explicit.current = true;
    const next = !dark;
    setDark(next);
    try {
      window.localStorage.setItem(preference, next ? "dark" : "light");
    } catch {}
  }
  return { dark, changeTheme };
}
