// The "Как это работает" page: the header and the app version.
import { T } from "./text.ru.mjs";
import { header } from "./dom.mjs";
import { takeKey, wireNav } from "./key.mjs";
import { makeApi } from "./api.mjs";

document.getElementById("top").append(header(T, "method"));
wireNav();
const key = takeKey();
if (key) {
  makeApi(key).catalog().then((c) => {
    document.getElementById("version").textContent = T.appVersion(c.appVersion);
  }).catch(() => {});
}
