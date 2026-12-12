"use client";

import { useEffect } from "react";

// Ported from feargreedflow.com (sentiment-lab components/HoverMenus.tsx).
// Every dropdown's trigger, and every panel those triggers open. The "+" file
// button is left out: its click opens the system file picker.
const TRIGGERS = ".stock-cmp-btn, .fga > button, .rle-alertmenu > button, .rle-select-button, .rle-technical-button, .tnav-settings-trigger, .auth-buttons > button[aria-expanded], .ai-model-trigger, .rp-btn[aria-label=\"Open export menu\"]";
const PANELS = ".stock-cmp-menu, .fga-panel, .rle-alertmenu-panel, .rle-select-menu, .rle-technical-menu, .settings-panel, .auth-menu, .ai-settings, .rp-export-menu";
// Time to cross the gap between a trigger and its panel.
const GRACE_MS = 150;

// Dropdowns open when a mouse hovers their trigger, and close once it leaves
// both trigger and panel. It works by clicking the trigger, so each menu keeps
// its own open state, keyboard handling and outside-click close. Touch and pen
// are left alone: a tap still toggles.
export default function HoverMenus() {
  useEffect(() => {
    let hovered = null;
    let timer;
    const isOpen = (el) => el.getAttribute("aria-expanded") === "true";
    const close = () => {
      if (hovered && isOpen(hovered)) hovered.click();
      hovered = null;
    };
    // Typing in a menu's field, or a native select whose popup takes the
    // pointer, must not close the menu under the user.
    const typing = () => {
      const el = document.activeElement;
      return !!el?.closest(PANELS) && (el.tagName === "SELECT" || (el.matches("textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit])") && !!el.value));
    };

    const onOver = (event) => {
      if (event.pointerType !== "mouse" || !(event.target instanceof Element)) return;
      if (hovered && !isOpen(hovered)) hovered = null; // closed some other way
      const target = event.target;
      if (hovered && (hovered.contains(target) || target.closest(PANELS))) {
        clearTimeout(timer);
        return;
      }
      const trigger = target.closest(TRIGGERS);
      if (trigger && !trigger.disabled && !isOpen(trigger)) {
        clearTimeout(timer);
        close();
        trigger.click();
        hovered = trigger;
      } else if (hovered) {
        clearTimeout(timer);
        timer = setTimeout(() => { if (!typing()) close(); }, GRACE_MS);
      }
    };
    // Hover already opened it, so a click out of habit must not shut it again.
    // Window capture runs ahead of React's listeners on the document.
    const onClick = (event) => {
      if (event.isTrusted && hovered && isOpen(hovered) && hovered.contains(event.target)) event.stopPropagation();
    };

    window.addEventListener("pointerover", onOver, { passive: true });
    window.addEventListener("click", onClick, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerover", onOver);
      window.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}
