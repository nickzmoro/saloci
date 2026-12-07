"use client";

import { useEffect, useRef, useState } from "react";
import { gsap } from "gsap";
import { OpeningSymbol } from "./opening-symbol";
import "./site-opening.css";

export const siteRevealEvent = "saloci:site-reveal";

export function SiteOpening() {
  const overlay = useRef<HTMLDivElement>(null);
  const lockup = useRef<HTMLDivElement>(null);
  const symbol = useRef<HTMLDivElement>(null);
  const wordmark = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const layer = overlay.current;
    const brand = lockup.current;
    const mark = symbol.current;
    const word = wordmark.current;
    if (!layer || !brand || !mark || !word) return;

    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let revealed = false;

    function revealSite() {
      if (revealed) return;
      revealed = true;
      window.dispatchEvent(new Event(siteRevealEvent));
    }

    function finish() {
      if (!layer || layer.hidden) return;
      layer.hidden = true;
      setVisible(false);
      revealSite();
    }

    if (
      preference.matches ||
      getComputedStyle(layer).visibility === "hidden"
    ) {
      finish();
      return;
    }

    const context = gsap.context(() => {
      const outline = mark.querySelector("[data-opening-outline]")!;
      const fill = mark.querySelector("[data-opening-fill]")!;
      const paths = outline.querySelectorAll("path");
      const timeline = gsap.timeline({
        onComplete: finish,
        defaults: { ease: "power2.out" },
      });

      timeline
        .set(mark, { x: () => (brand.offsetWidth - mark.offsetWidth) / 2 })
        .set(word, { xPercent: -105, visibility: "visible" })
        .to(paths, {
          attr: { "stroke-dashoffset": 0 },
          duration: 0.56,
          stagger: 0.07,
          ease: "power1.inOut",
        })
        .to(fill, { fillOpacity: 1, duration: 0.24 }, "fill")
        .to(outline, { opacity: 0, duration: 0.24 }, "fill")
        .to(mark, { x: 0, duration: 0.4 }, "lockup")
        .to(word, { xPercent: 0, duration: 0.4 }, "lockup")
        .addLabel("reveal", "+=0.12")
        .call(revealSite, [], "reveal")
        .to(
          layer,
          { yPercent: -100, duration: 0.56, ease: "power3.inOut" },
          "reveal",
        );
    }, layer);

    const skip = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Tab") {
        context.revert();
        finish();
      }
    };
    const reduce = () => {
      if (preference.matches) {
        context.revert();
        finish();
      }
    };
    window.addEventListener("keydown", skip);
    preference.addEventListener("change", reduce);

    return () => {
      window.removeEventListener("keydown", skip);
      preference.removeEventListener("change", reduce);
      context.revert();
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      ref={overlay}
      data-site-opening
      role="status"
      aria-label="Carregando Saloci"
      className="site-opening fixed inset-0 z-[100] grid touch-none place-items-center overflow-hidden bg-[var(--night)] motion-reduce:hidden"
    >
      <div
        ref={lockup}
        className="flex w-[min(75vw,24rem)] items-center gap-[5%]"
        aria-hidden="true"
      >
        <div
          ref={symbol}
          className="relative z-10 aspect-[179/192] w-[21%] flex-none"
        >
          <OpeningSymbol />
        </div>
        <div className="min-w-0 flex-1 overflow-hidden">
          <img
            ref={wordmark}
            src="/brand/opening-wordmark.svg"
            width={665}
            height={164}
            alt=""
            fetchPriority="high"
            style={{ visibility: "hidden" }}
            className="block h-auto w-full"
          />
        </div>
      </div>
    </div>
  );
}
