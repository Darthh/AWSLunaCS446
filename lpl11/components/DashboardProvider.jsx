"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { DEFAULT_LAYOUT, readLayout, WIDGETS, writeLayout } from "@/lib/dashboardWidgets";

const DashboardContext = createContext(null);

export const useDashboard = () => useContext(DashboardContext);

export default function DashboardProvider({ children }) {
  const [savedLayout, setLayout] = useState(null);
  const layout = savedLayout ?? DEFAULT_LAYOUT;

  useEffect(() => {
    // Read the saved order after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLayout(readLayout());
  }, []);

  useEffect(() => {
    if (savedLayout) writeLayout(savedLayout);
  }, [savedLayout]);

  const value = useMemo(() => ({
    layout,
    open(id) {
      if (!Object.hasOwn(WIDGETS, id)) return;
      setLayout((current) => {
        const panels = current ?? DEFAULT_LAYOUT;
        if (panels[0]?.id === id) return current;
        const existing = panels.find((panel) => panel.id === id);
        const { span, rows = 1 } = WIDGETS[id];
        return [existing ?? { id, span, rows }, ...panels.filter((panel) => panel.id !== id)];
      });
    },
    remove(id) {
      setLayout((current) => (current ?? DEFAULT_LAYOUT).filter((panel) => panel.id !== id));
    },
    resize(id, { span, rows }) {
      setLayout((current) => (current ?? DEFAULT_LAYOUT).map((panel) => panel.id === id ? {
        ...panel,
        span: span === undefined ? panel.span : Math.min(12, Math.max(3, span)),
        rows: Number.isFinite(rows) ? Math.max(1, Math.round(rows)) : panel.rows,
      } : panel));
    },
  }), [layout]);

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}
