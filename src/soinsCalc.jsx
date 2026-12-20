import { useEffect, useMemo, useState } from "react";
import { collection, collectionGroup, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import { num } from "./utils";

// Unités de saisie selon l'unité de base du produit (g pour les poudres, ml pour les liquides)
export const UNITES = {
    g: [["kg", 1000], ["g", 1]],
    ml: [["L", 1000], ["mL", 1]],
};

const ms = (ts) => ts?.toMillis?.() || 0;
const nf = (x) => x.toLocaleString("fr-FR", { maximumFractionDigits: 3 });

export function formaterQte(q, base) {
    const a = Math.abs(q);
    if (base === "ml") return a >= 1000 ? nf(q / 1000) + " L" : nf(q) + " mL";
    return a >= 1000 ? nf(q / 1000) + " kg" : nf(q) + " g";
}

// Coût des soins : premier arrivé, premier consommé, produit par produit
export function calculerSoins(achats, soins) {
    const lots = achats
        .filter((a) => !a.annule && num(a.quantite) > 0 && a.produitId)
        .map((a) => ({
            produitId: a.produitId, date: ms(a.date), cree: ms(a.creeLe),
            reste: num(a.quantite), pu: num(a.prixTotal) / num(a.quantite),
        }))
        .sort((x, y) => x.date - y.date || x.cree - y.cree);
    const utilisations = soins
        .filter((s) => !s.annule && num(s.quantite) > 0 && s.produitId)
        .sort((x, y) => ms(x.date) - ms(y.date) || ms(x.creeLe) - ms(y.creeLe));

    const coutSoin = {};
    const manques = {};
    utilisations.forEach((s) => {
        let besoin = num(s.quantite);
        let cout = 0;
        const duProduit = lots.filter((l) => l.produitId === s.produitId);
        for (const l of duProduit) {
            if (besoin <= 0) break;
            if (l.reste <= 0) continue;
            const pris = Math.min(l.reste, besoin);
            cout += pris * l.pu;
            l.reste -= pris;
            besoin -= pris;
        }
        let estime = false;
        if (besoin > 1e-9) {
            // Stock insuffisant : la partie manquante est valorisée au dernier prix connu
            const dernier = duProduit[duProduit.length - 1];
            cout += dernier ? besoin * dernier.pu : 0;
            estime = true;
            manques[s.produitId] = (manques[s.produitId] || 0) + besoin;
        }
        coutSoin[s.cle] = { cout, estime };
    });

    const stock = {};
    lots.forEach((l) => {
        const e = (stock[l.produitId] = stock[l.produitId] || { qte: 0, valeur: 0, pu: null, manque: 0 });
        e.qte += l.reste;
        e.valeur += l.reste * l.pu;
        if (e.pu == null && l.reste > 0) e.pu = l.pu;
        e.dernierPu = l.pu;
    });
    Object.keys(manques).forEach((id) => {
        const e = (stock[id] = stock[id] || { qte: 0, valeur: 0, pu: null, manque: 0 });
        e.manque = manques[id];
        e.qte -= manques[id];
    });
    Object.values(stock).forEach((e) => { if (e.pu == null) e.pu = e.dernierPu ?? null; });
    return { coutSoin, stock };
}

// Achats (toutes bandes) et soins (toutes bandes), avec le calcul global
export function useSoinsData() {
    const [achats, setAchats] = useState([]);
    const [soins, setSoins] = useState([]);
    useEffect(() => {
        const u1 = onSnapshot(
            collection(db, "achatsProduits"), { includeMetadataChanges: true },
            (s) => setAchats(s.docs.map((d) => ({
                id: d.id, ...d.data(), enAttente: d.metadata.hasPendingWrites
            }))));
        const u2 = onSnapshot(
            collectionGroup(db, "soins"), { includeMetadataChanges: true },
            (s) => setSoins(s.docs.map((d) => ({
                id: d.id, bandeId: d.ref.parent.parent.id, cle: d.ref.path,
                ...d.data(), enAttente: d.metadata.hasPendingWrites
            }))));
        return () => { u1(); u2(); };
    }, []);
    const calcul = useMemo(() => calculerSoins(achats, soins), [achats, soins]);
    return { achats, soins, calcul };
}

// Coût des soins imputé à une bande
export function useCoutSoins(bandeId) {
    const { soins, calcul } = useSoinsData();
    return useMemo(() => {
        let cout = 0;
        let estimes = 0;
        soins.filter((s) => s.bandeId === bandeId && !s.annule).forEach((s) => {
            const c = calcul.coutSoin[s.cle];
            if (c) { cout += c.cout; if (c.estime) estimes += 1; }
        });
        return { cout, estimes };
    }, [soins, calcul, bandeId]);
}