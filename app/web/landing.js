// Landing motion: content is fully visible without this script. With it, sections rise once as they
// scroll into view. Nothing moves under prefers-reduced-motion.
(() => {
  // The overdue count is computed from the gauge's real due date, the same way the app does it.
  for (const el of document.querySelectorAll("[data-overdue-since]")) {
    const days = Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(el.dataset.overdueSince)) / 86400000);
    if (days > 0) el.textContent = `${days} days`;
  }
  // Progressive enhancement: every section is visible by default and stays visible. Elements that
  // start below the fold get a one-shot fade-up when they scroll in; if the observer never fires,
  // or a renderer captures the whole page without scrolling, they simply show as they are.
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
  try {
    const below = [...document.querySelectorAll(".rise")].filter((el) => el.getBoundingClientRect().top > innerHeight);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("play");
          io.unobserve(e.target);
        }
      },
      { threshold: 0 },
    );
    below.forEach((el) => io.observe(el));
  } catch {
    /* no animation, content already visible */
  }

  // Scroll is the narrative: GSAP ScrollTrigger drives the document stack, the workflow and the dial.
  // All of it is enhancement on top of a page that is complete without it.
  const gsap = window.gsap;
  if (!gsap || !window.ScrollTrigger) return;
  gsap.registerPlugin(window.ScrollTrigger);
  // Kinetic headline: each word rises out of its own clip.
  const h1 = document.querySelector(".hero h1");
  if (h1) {
    h1.classList.remove("reveal");
    h1.innerHTML = h1.textContent.trim().split(/\s+/).map((w) => `<span class="wd"><span>${w}</span></span>`).join(" ");
    gsap.from(h1.querySelectorAll(".wd > span"), { yPercent: 110, duration: 0.9, ease: "expo.out", stagger: 0.06, delay: 0.15 });
  }
  // The evidence stack turns towards the reader and its sheets lift apart as the hero scrolls away.
  const stack = document.querySelector(".stack");
  if (stack) gsap.to(stack, { "--rx": "18deg", "--rz": "-8deg", "--lift": 2.6, ease: "none", scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: 0.5 } });
  // The readiness dial in the preview counts up as it enters.
  const pct = document.querySelector(".pv-ring .pct");
  if (pct) {
    const to = parseInt(pct.textContent, 10) || 0;
    const o = { v: 0 };
    gsap.to(o, { v: to, duration: 1.4, ease: "power3.out", onUpdate: () => (pct.textContent = `${Math.round(o.v)}%`), scrollTrigger: { trigger: pct, start: "top 85%", once: true } });
  }
  // The four workflow steps pin and advance one at a time (wide screens only).
  const flow = document.querySelector(".flow");
  if (flow && innerWidth >= 1024) {
    const steps = [...flow.querySelectorAll(".step")];
    flow.classList.add("scrolly");
    steps.forEach((el) => el.classList.remove("rise")); // the scroll position owns these now, not the one-shot fade
    const bar = document.createElement("div");
    bar.className = "flow-progress";
    bar.innerHTML = "<i></i>";
    flow.after(bar);
    steps[0].classList.add("on");
    window.ScrollTrigger.create({
      trigger: "#workflow",
      start: "top 12%",
      end: "+=700",
      pin: true,
      scrub: true,
      onUpdate: (st) => {
        const k = Math.min(steps.length - 1, Math.floor(st.progress * steps.length));
        steps.forEach((el, j) => el.classList.toggle("on", j <= k));
        bar.firstChild.style.transform = `scaleX(${st.progress})`;
      },
    });
  }
  // Magnetic calls to action: 4px at most.
  if (matchMedia("(hover: hover) and (pointer: fine)").matches)
    for (const b of document.querySelectorAll(".btn.primary")) {
      b.addEventListener("mousemove", (e) => {
        const r = b.getBoundingClientRect();
        b.style.translate = `${((e.clientX - r.left) / r.width - 0.5) * 8}px ${((e.clientY - r.top) / r.height - 0.5) * 8}px`;
      });
      b.addEventListener("mouseleave", () => b.style.removeProperty("translate"));
    }
})();
