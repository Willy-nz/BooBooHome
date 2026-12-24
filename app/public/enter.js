(function () {
  "use strict";
  document.getElementById("enter").onsubmit = function (event) {
    event.preventDefault();
    Boo.call("POST", "/api/enter", { code: document.getElementById("code").value }, function (error) {
      if (error) document.getElementById("problem").textContent = error;
      else window.location.href = "/";
    });
  };
})();
