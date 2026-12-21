const CACHE = "suivi-bandes-v3";
const COQUILLE = [
    "/", "/index.html", "/manifest.webmanifest",
    "/pwa-192x192.png", "/pwa-512x512.png", "/favicon.svg",
];

self.addEventListener("install", (e) => {
    e.waitUntil(
        caches.open(CACHE)
            .then((c) => c.addAll(COQUILLE))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches.keys()
            .then((cles) => Promise.all(cles.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", (e) => {
    const req = e.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    // Firebase et Google passent par leur propre SDK : on n'y touche pas
    if (url.origin !== self.location.origin) return;

    // Ouverture de l'app : la page la plus récente d'abord, la copie locale en secours
    if (req.mode === "navigate") {
        const reseau = fetch(new Request("/index.html", { cache: "no-store" })).then((res) => {
            if (res.ok) {
                const copie = res.clone();
                caches.open(CACHE).then((c) => c.put("/index.html", copie));
            }
            return res;
        });
        reseau.catch(() => { });
        e.waitUntil(reseau.catch(() => { }));
        e.respondWith(
            (async () => {
                try {
                    const delai = new Promise((r) => setTimeout(() => r(null), 4000));
                    const res = await Promise.race([reseau, delai]);
                    if (res && res.ok) return res;
                } catch (err) { /* pas de réseau */ }
                const copie = await caches.match("/index.html");
                return copie || reseau;
            })()
        );
        return;
    }

    // Fichiers de l'app (noms uniques) : copie locale d'abord, sinon réseau
    e.respondWith(
        caches.match(req).then(
            (trouve) =>
                trouve ||
                fetch(req).then((res) => {
                    if (res.ok) {
                        const c = res.clone();
                        caches.open(CACHE).then((cache) => cache.put(req, c));
                    }
                    return res;
                })
        )
    );
});