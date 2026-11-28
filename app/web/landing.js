// Landing motion: content is fully visible without this script. With it, sections rise once as they
// scroll into view. Nothing moves under prefers-reduced-motion.
(() => {
  // The overdue count is computed from the gauge's real due date, the same way the app does it.
  for (const el of document.querySelectorAll("[data-overdue-since]")) {
    const days = Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(el.dataset.overdueSince)) / 86400000);
    if (days > 0) el.textContent = `${days} days`;
  }
  const els = document.querySelectorAll(".rise");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) {
    els.forEach((el) => el.classList.add("in"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("in");
        io.unobserve(e.target);
      }
    },
    { rootMargin: "0px 0px -10% 0px", threshold: 0.12 },
  );
  els.forEach((el) => io.observe(el));
})();
