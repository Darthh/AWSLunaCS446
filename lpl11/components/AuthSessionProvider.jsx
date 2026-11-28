"use client";

import { SessionProvider } from "next-auth/react";

export default function AuthSessionProvider({ children, enabled }) {
  return (
    <SessionProvider session={enabled ? undefined : null} refetchOnWindowFocus={enabled}>
      {children}
    </SessionProvider>
  );
}
