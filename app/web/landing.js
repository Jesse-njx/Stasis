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
})();
