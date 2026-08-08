(() => {
  const stored = localStorage.getItem("bili-cleaner-theme");
  const migrated = stored === "light" || stored === "system" ? "paper" : stored;
  document.documentElement.dataset.theme = ["dark", "matcha", "paper", "ink", "aurora", "porcelain", "amber", "terminal"].includes(migrated)
    ? migrated
    : "dark";
})();
