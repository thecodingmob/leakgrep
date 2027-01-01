(function () {
  var burger = document.querySelector(".burger");
  var mobile = document.querySelector(".mobile");
  if (!burger || !mobile) return;
  function close() {
    burger.classList.remove("open"); mobile.classList.remove("show");
    burger.setAttribute("aria-expanded", "false");
  }
  burger.addEventListener("click", function () {
    var open = mobile.classList.toggle("show");
    burger.classList.toggle("open", open);
    burger.setAttribute("aria-expanded", String(open));
  });
  mobile.addEventListener("click", function (e) { if (e.target.tagName === "A") close(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
  window.addEventListener("resize", function () { if (window.innerWidth > 760) close(); });
})();
