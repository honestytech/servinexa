"use client";

import { useEffect, useRef, useState } from "react";

const collapsedKey = "servinexa.sidebarCollapsed";

function isTextEntry(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement)
    return !["button", "checkbox", "radio", "submit", "reset"].includes(
      target.type,
    );
  return false;
}

export function useWorkspaceNavigation() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  // Phones (≤600 px) move the navigation button from the top bar to a
  // section bar under the availability strip.
  const [isPhone, setIsPhone] = useState(false);
  const sidebar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const update = () => {
      setIsMobile(media.matches);
      if (!media.matches) setMobileOpen(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 600px)");
    const update = () => setIsPhone(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Remember the collapsed sidebar for this browser.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(collapsedKey) === "1")
        setSidebarCollapsed(true);
    } catch {
      // Storage can be unavailable (private mode); keep the default.
    }
  }, []);
  useEffect(() => {
    try {
      // Only the non-default choice is kept; expanded leaves nothing stored.
      if (sidebarCollapsed) window.localStorage.setItem(collapsedKey, "1");
      else window.localStorage.removeItem(collapsedKey);
    } catch {
      // Storage can be unavailable (private mode); nothing to persist.
    }
  }, [sidebarCollapsed]);

  // Ctrl+B (Cmd+B on macOS) collapses or expands the sidebar on wide screens.
  useEffect(() => {
    if (isMobile) return;
    const handleKey = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "b" ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.defaultPrevented ||
        isTextEntry(event.target)
      )
        return;
      event.preventDefault();
      setSidebarCollapsed((value) => !value);
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [isMobile]);

  useEffect(() => {
    if (!isMobile || !mobileOpen) return;
    const opener = document.activeElement;
    const alreadyLocked = document.body.classList.contains("navigation-open");
    document.body.classList.add("navigation-open");
    const controls = () =>
      Array.from(
        sidebar.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], select:not(:disabled), [tabindex="0"]',
        ) || [],
      ).filter((element) => element.getClientRects().length);
    controls()[0]?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
      }
      if (event.key !== "Tab") return;
      const items = controls();
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      if (!alreadyLocked) document.body.classList.remove("navigation-open");
      // The opener can be unmounted while the drawer is open (crossing the
      // 600 px phone breakpoint swaps the navigation button): fall back to
      // the navigation button that is rendered now.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      else
        Array.from(
          document.querySelectorAll<HTMLElement>(
            'button[aria-controls="workspace-navigation"]',
          ),
        )
          .find((button) => button.isConnected)
          ?.focus();
    };
  }, [isMobile, mobileOpen]);

  return {
    mobileOpen,
    setMobileOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    isMobile,
    isPhone,
    sidebar,
  };
}
