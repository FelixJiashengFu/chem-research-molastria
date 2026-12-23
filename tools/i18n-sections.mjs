// Shared mapping between i18n/sources.json entries, public/i18n/en-<section>.js chunks, and HTML pages.
// Imported by tools/i18n-translate.ts, tools/build-seo.ts, and tools/i18n-test.mjs.

export const CORE_SOURCES = [
  "shared-nav.js",
  "nav/nav-panels.js",
  "nav/nav-download.js",
  "nav/nav-desktop-updater.js",
  "nav/nav-lang-restore.js",
  "pay/account.js",
  "sync/sync.js",
  "ai/ai.js",
  "deploy/account-worker.js",
];

// Files scanned for hand-added entries (keys in i18n/en.json not listed in i18n/sources.json)
// that belong in en-core.js because they can appear on any page.
export const CORE_HAND_FILES = [
  "public/shared-nav.js",
  "public/nav/nav-panels.js",
  "public/nav/nav-download.js",
  "public/nav/nav-desktop-updater.js",
  "public/nav/nav-lang-restore.js",
  "public/pay/account.js",
  "public/pay/config.js",
  "public/sync/sync.js",
  "public/ai/ai.js",
  "public/ai/files-core.js",
  "deploy/account-worker.js",
];

// Each section key emits public/i18n/en-<section>.js containing all translated entries
// from the listed i18n/sources.json sources that are not already in en-core.js.
export const SECTION_SOURCES = {
  home: ["index.html", "app.js", "websearch/web-core.js", "websearch/web.js", "sources", "categories", "tags"],
  atlas: ["atlas/index.html", "atlas/app.js", "atlas/resources.js", "atlas data", "guide titles", "sources"],
  manual: ["manual/index.html", "manual/app.js", "guide titles", "tools/build-seo.ts"],
  resources: ["tools/build-seo.ts", "sources", "categories", "tags"],
  hub: ["hub/index.html", "hub/app.js", "hub data", "sources", "categories", "tags"],
  // The table of databases shows the catalogue's own descriptions ("atlas data"). Resource names are hand-added to en.json
  // (i18n-extract does not collect them), so the data files they stand in are listed too, here and for atlas.
  network: ["hub/network.html", "hub/network.js", "hub/net-engine.js", "merged-data.js", "hub data", "atlas data", "sources", "categories", "tags"],
  journals: ["journals/index.html", "journals/journals.js"],
  scimodels: ["scimodels/index.html", "scimodels/scimodels.js"],
  videos: ["videos/index.html", "videos/videos.js"],
  fundamental: ["fundamental-science/index.html", "fundamental-science/fundamental.js", "fundamental-science/math/index.html"],
  quantum: ["quantum/index.html", "quantum/physics/index.html", "quantum/biology/index.html", "quantum/biology/qb.js", "quantum/algorithms/index.html", "quantum/computing/index.html", "quantum/computing/qc.js", "viewer/mol3d.js"],
  nmr: ["nmr/index.html", "nmr/nmr.js", "nmr/nmrium/index.html"],
  spectra: ["spectra/index.html"],
  digest: ["digest/index.html", "digest/digest.js", "digest/digest-card.js"],
  lab: ["lab/index.html", "lab/lab.js", "lab/chem.js"],
  meta: ["meta/index.html", "meta/meta.js", "lab/chem.js", "viewer/sketch.js"],
  models: ["models/index.html", "models/models.js", "models/ts-core.js", "lab/chem.js", "viewer/sketch.js", "viewer/mol3d.js"],
  train: ["train/index.html", "train/train.js"],
  pro: ["pro/index.html", "pro/pro.js", "pro/account.html", "pro/account-page.js", "pro/success.html", "pro/terms.html", "pro/refund.html", "pro/privacy.html", "download/index.html"],
  about: ["about/index.html"],
  api: ["api/index.html", "api/api.js", "api/compute.js"],
  radar: ["radar/index.html", "radar/app/index.html", "radar/app/app.js", "radar/app/radar-web.js"],
  qchem: ["qchem/index.html", "qchem/play.js", "qchem/play-quantum.js", "qchem/play-wave2d.js", "qchem/play-3d.js"],
  review: ["review/index.html", "review/review.js", "review/review-core.js"],
  learn: ["learn/index.html", "learn/learn-core.js", "sources"],
  code: ["code/index.html", "code/code.js", "code/code-core.js", "code/cheminf.js", "code/cheminf-core.js", "code/quacc.js", "code/quacc-core.js", "code/phonon.js", "code/phonon-core.js", "viewer/mol3d.js", "viewer/sketch.js", "lab/chem.js"],
  chat: ["chat/index.html"],
  realms: ["physics-realms/index.html"],
  me: ["me/index.html"],
};

/**
 * Returns the section chunk name (e.g. "home", "atlas", "quantum") for a page path
 * relative to public/, or null if the page only needs en-core.js (e.g. translate="no"
 * / self-bilingual pages such as open-chem-index/index.html and chemistry/*).
 */
export function chunkForPage(relPath) {
  const p = String(relPath).replace(/^\/+/, "");
  if (p === "index.html") return "home";
  if (p === "404.html" || p.startsWith("resources/")) return "resources";
  if (p.startsWith("guide/") || p.startsWith("manual/")) return "manual";
  if (p.startsWith("atlas/")) return "atlas";
  if (p === "hub/network.html") return "network";
  if (p.startsWith("hub/")) return "hub";
  if (p.startsWith("journals/")) return "journals";
  if (p.startsWith("scimodels/")) return "scimodels";
  if (p.startsWith("videos/")) return "videos";
  if (p.startsWith("fundamental-science/")) return "fundamental";
  if (p.startsWith("quantum/")) return "quantum";
  if (p === "nmr/index.html" || p === "nmr/nmrium/index.html") return "nmr";
  if (p.startsWith("spectra/")) return "spectra";
  if (p.startsWith("digest/")) return "digest";
  if (p.startsWith("lab/")) return "lab";
  if (p.startsWith("meta/")) return "meta";
  if (p.startsWith("models/")) return "models";
  if (p.startsWith("train/")) return "train";
  if (p.startsWith("pro/") || p.startsWith("download/")) return "pro";
  if (p.startsWith("about/")) return "about";
  if (p.startsWith("api/")) return "api";
  if (p.startsWith("radar/")) return "radar";
  if (p === "qchem/index.html") return "qchem";
  if (p.startsWith("review/")) return "review";
  if (p.startsWith("learn/")) return "learn";
  if (p.startsWith("code/")) return "code";
  if (p.startsWith("chat/")) return "chat";
  if (p.startsWith("physics-realms/")) return "realms";
  if (p.startsWith("me/")) return "me";
  return null;
}
