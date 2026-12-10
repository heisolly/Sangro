"use client";

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { BrandMark } from "@/components/brand-logo";

const SPLASH_HOLD_MS = 3400;
const REDUCED_SPLASH_HOLD_MS = 1000;
const CURTAIN_STAGGER = 0.14;
const CURTAIN_REVEAL_TRANSITION = {
  type: "tween" as const,
  duration: 1.15,
  ease: [0.22, 1, 0.36, 1] as const,
};
const CURTAIN_FALLBACK_MS =
  (4 * CURTAIN_STAGGER + CURTAIN_REVEAL_TRANSITION.duration) * 1000 + 300;
const LOGO_FADE_TRANSITION = {
  type: "tween" as const,
  duration: 0.55,
  ease: "easeOut" as const,
};
const REDUCED_FADE_TRANSITION = {
  type: "tween" as const,
  duration: 0.4,
  ease: "easeOut" as const,
};

type SplashPhase = "loading" | "revealing" | "reduced-exit" | "done";

export function SplashScreen({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<SplashPhase>("loading");
  const [flight, setFlight] = useState<{
    x: number;
    y: number;
    scale: number;
  } | null>(null);
  const flyingLogoRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (phase !== "loading") return;

    let active = true;
    let holdTimer = 0;
    let loadHandler: (() => void) | undefined;
    const imageCleanups: Array<() => void> = [];
    const cleanupImageWait = () =>
      imageCleanups.forEach((cleanup) => cleanup());
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const holdDuration = reducedMotion
      ? REDUCED_SPLASH_HOLD_MS
      : SPLASH_HOLD_MS;
    const loadReady = new Promise<void>((resolve) => {
      if (document.readyState === "complete") {
        resolve();
        return;
      }

      loadHandler = () => resolve();
      window.addEventListener("load", loadHandler, { once: true });
    });
    const imageReady = Promise.all(
      Array.from(
        document.querySelectorAll<HTMLImageElement>("img[data-splash-media]"),
      )
        .filter((image) => image.getClientRects().length > 0)
        .map(
          (image) =>
            new Promise<void>((resolve) => {
              if (image.complete) {
                if (image.naturalWidth === 0) {
                  console.error("A splash media image failed to load.");
                }
                resolve();
                return;
              }

              const settle = (loaded: boolean) => {
                if (!loaded) {
                  console.error("A splash media image failed to load.");
                }
                image.removeEventListener("load", onLoad);
                image.removeEventListener("error", onError);
                resolve();
              };
              const onLoad = () => settle(true);
              const onError = () => settle(false);

              image.addEventListener("load", onLoad, { once: true });
              image.addEventListener("error", onError, { once: true });
              imageCleanups.push(() => {
                image.removeEventListener("load", onLoad);
                image.removeEventListener("error", onError);
              });
            }),
        ),
    );
    const holdReady = new Promise<void>((resolve) => {
      holdTimer = window.setTimeout(resolve, holdDuration);
    });

    void Promise.all([
      loadReady,
      imageReady,
      document.fonts.ready,
      holdReady,
    ]).then(() => {
      if (!active) return;

      if (reducedMotion) {
        setPhase("reduced-exit");
        return;
      }

      const source = flyingLogoRef.current;
      const target = document.querySelector<SVGSVGElement>(
        '[data-splash-target="header"]',
      );

      if (!source || !target) {
        console.error(
          "Splash reveal could not find the logo flight endpoints.",
        );
        setPhase("done");
        return;
      }

      const sourceRect = source.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      setFlight({
        x:
          targetRect.left +
          targetRect.width / 2 -
          (sourceRect.left + sourceRect.width / 2),
        y:
          targetRect.top +
          targetRect.height / 2 -
          (sourceRect.top + sourceRect.height / 2),
        scale: Math.min(
          targetRect.width / sourceRect.width,
          targetRect.height / sourceRect.height,
        ),
      });
      setPhase("revealing");
    });

    return () => {
      active = false;
      window.clearTimeout(holdTimer);
      if (loadHandler) window.removeEventListener("load", loadHandler);
      cleanupImageWait();
    };
  }, [phase]);

  useEffect(() => {
    if (phase === "done") return;

    const skip = () => setPhase("done");
    window.addEventListener("pointerdown", skip);
    window.addEventListener("keydown", skip);

    return () => {
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", skip);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "revealing" && phase !== "reduced-exit") return;

    const duration =
      phase === "revealing"
        ? CURTAIN_FALLBACK_MS
        : REDUCED_FADE_TRANSITION.duration * 1000 + 200;
    const timer = window.setTimeout(() => setPhase("done"), duration);

    return () => window.clearTimeout(timer);
  }, [phase]);

  return (
    <>
      <div
        className="splash-content"
        aria-hidden={phase !== "done"}
        inert={phase !== "done"}
      >
        {children}
      </div>
      {phase !== "done" && (
        <motion.div
          className="splash-screen"
          data-phase={phase}
          aria-hidden="true"
          initial={false}
          animate={{ opacity: phase === "reduced-exit" ? 0 : 1 }}
          transition={
            phase === "reduced-exit" ? REDUCED_FADE_TRANSITION : { duration: 0 }
          }
          onAnimationComplete={() => {
            if (phase === "reduced-exit") setPhase("done");
          }}
        >
          <div className="splash-curtain" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => (
              <motion.span
                key={index}
                className="splash-curtain-panel"
                initial={false}
                animate={{
                  y: phase === "revealing" ? "-100%" : "0%",
                  opacity: phase === "revealing" ? 0 : 1,
                }}
                transition={
                  phase === "revealing"
                    ? {
                        ...CURTAIN_REVEAL_TRANSITION,
                        delay: index * CURTAIN_STAGGER,
                      }
                    : { duration: 0 }
                }
                onAnimationComplete={() => {
                  if (index === 4 && phase === "revealing") setPhase("done");
                }}
              />
            ))}
          </div>
          <div className="splash-logo-row" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => {
              const isFlyer = index === 2;
              const target =
                phase === "revealing" && flight
                  ? {
                      x: flight.x,
                      y: flight.y,
                      scale: flight.scale,
                    }
                  : { x: 0, y: 0, scale: 1 };
              const isFading = phase === "revealing" && !isFlyer;

              return (
                <motion.span
                  key={index}
                  ref={isFlyer ? flyingLogoRef : undefined}
                  className="splash-logo-wrap"
                  initial={false}
                  animate={isFading ? { opacity: 0, scale: 0.9 } : target}
                  transition={
                    isFlyer && phase === "revealing"
                      ? CURTAIN_REVEAL_TRANSITION
                      : isFading
                        ? LOGO_FADE_TRANSITION
                        : { duration: 0 }
                  }
                >
                  <BrandMark className="splash-brand-mark" />
                </motion.span>
              );
            })}
          </div>
        </motion.div>
      )}
    </>
  );
}
