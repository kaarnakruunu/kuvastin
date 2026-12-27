// Runs before the first paint so a chosen theme never flashes. Also keeps the phone's address bar in the colour of the page.
{
  const root = document.documentElement, bars = [...document.querySelectorAll('meta[name="theme-color"]')], own = bars.map((m) => m.content);
  const bar = () => bars.forEach((m, i) => { m.content = own[{ light: 0, dark: 1 }[root.dataset.theme] ?? i]; });
  try { const t = localStorage.getItem("theme"); if (t === "light" || t === "dark") root.dataset.theme = t; } catch { /* storage blocked: follow the device */ }
  bar();
  new MutationObserver(bar).observe(root, { attributeFilter: ["data-theme"] });
}
