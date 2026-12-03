// The "Как это работает" page: the header and the app version.
import { T, lang, applyLang } from "./i18n.mjs";
import { header } from "./dom.mjs";
import { takeKey, wireNav } from "./key.mjs";
import { makeApi } from "./api.mjs";

applyLang("method");
document.getElementById("top").append(header(T, "method", lang));
wireNav();
const key = takeKey();
if (key) {
  makeApi(key).catalog().then((c) => {
    document.getElementById("version").textContent = T.appVersion(c.appVersion);
  }).catch(() => {});
}
