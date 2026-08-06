(() => {
  const theme = localStorage.getItem("bili-cleaner-theme");
  document.documentElement.dataset.theme = ["system", "light", "dark"].includes(theme)
    ? theme
    : "system";
})();
