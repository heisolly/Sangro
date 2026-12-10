"use client";

import type { ReactNode } from "react";
import { ThemeProvider } from "next-themes";
import { FluidRoot } from "@/components/fluid-root";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      forcedTheme="light"
      defaultTheme="light"
      enableSystem={false}
      disableTransitionOnChange
    >
      <FluidRoot>
        <TooltipProvider>
          <Toaster />
          {children}
        </TooltipProvider>
      </FluidRoot>
    </ThemeProvider>
  );
}
