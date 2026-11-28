// Landing motion: content is fully visible without this script. With it, sections rise once as they
// scroll into view. Nothing moves under prefers-reduced-motion.
(() => {
  // The overdue count is computed from the gauge's real due date, the same way the app does it.
  for (const el of document.querySelectorAll("[data-overdue-since]")) {
    const days = Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(el.dataset.overdueSince)) / 86400000);
    if (days > 0) el.textContent = `${days} days`;
  }
  // Progressive enhancement: sections are visible by default. Only when an observer is running are
  // they hidden until they scroll into view, and if it has not fired within a second, everything shows.
  const els = [...document.querySelectorAll(".rise")];
  const root = document.documentElement;
  const showAll = () => els.forEach((el) => el.classList.add("in"));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return showAll();
  try {
    let fired = false;
    const io = new IntersectionObserver(
      (entries) => {
        fired = true;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.12 },
    );
    els.forEach((el) => io.observe(el));
    root.classList.add("reveal-on");
    setTimeout(() => {
      if (!fired) {
        io.disconnect();
        showAll();
      }
    }, 1000);
  } catch {
    root.classList.remove("reveal-on");
    showAll();
  }
})();
