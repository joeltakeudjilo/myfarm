import { useEffect, useMemo, useState } from "react";
import {
    collection, doc, setDoc, updateDoc, onSnapshot, Timestamp, serverTimestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import { num, fcfa, statutDe } from "./utils";
import { useSoinsData, calculerSoins, formaterQte, UNITES } from "./soinsCalc";

const jourDe = (s) => {
    const [y, m, j] = s.split("-").map(Number);
    return new Date(y, m - 1, j, 12);
};
const dateFr = (ts) => (ts?.toDate ? ts.toDate().toLocaleDateString("fr-FR") : "?");
const parLabel = (base) => (base === "ml" ? "L" : "kg");

export default function Soins({ user, profil, bande }) {
    const aujourdhui = new Date().toLocaleDateString("sv-SE");
    const { achats, soins, calcul } = useSoinsData();
    const [produits, setProduits] = useState([]);
    const [vue, setVue] = useState(bande ? "soin" : "stock");
    const [msg, setMsg] = useState("");

    // Saisie d'un soin
    const [sDate, setSDate] = useState(aujourdhui);
    const [sProduit, setSProduit] = useState("");
    const [sQte, setSQte] = useState("");
    const [sUnite, setSUnite] = useState("");
    const [sNote, setSNote] = useState("");

    // Saisie d'un achat
    const [aDate, setADate] = useState(aujourdhui);
    const [aNom, setANom] = useState("");
    const [aType, setAType] = useState("poudre");
    const [aQte, setAQte] = useState("");
    const [aUnite, setAUnite] = useState("");
    const [aPrix, setAPrix] = useState("");
    const [aFourn, setAFourn] = useState("");
    const [aNote, setANote] = useState("");
    const [aInitial, setAInitial] = useState(false);
    const [aCat, setACat] = useState("soin");

    useEffect(() => {
        return onSnapshot(collection(db, "produits"), (s) =>
            setProduits(
                s.docs
                    .map((d) => ({ id: d.id, ...d.data() }))
                    .filter((p) => typeof p.nom === "string" && p.nom.trim() && p.actif !== false)
                    .sort((a, b) => a.nom.localeCompare(b.nom))
            ));
    }, []);

    const roleOk = profil && ["admin", "saisie"].includes(profil.role);
    const peutSoin = roleOk && bande && statutDe(bande) !== "cloturee";
    const peutAchat = roleOk;

    // ---- Aperçu d'un soin : coût imputé et stock après
    const prodS = produits.find((p) => p.id === sProduit);
    const baseS = prodS?.unite || "g";
    const optS = UNITES[baseS].find(([l]) => l === sUnite) || UNITES[baseS][0];
    const qS = (Number(sQte) || 0) * optS[1];
    const apercu = useMemo(() => {
        if (!prodS || !(qS > 0)) return null;
        const fictif = {
            cle: "__apercu__", produitId: prodS.id, quantite: qS,
            date: Timestamp.fromDate(jourDe(sDate)), creeLe: Timestamp.now(),
        };
        const r = calculerSoins(achats, [...soins, fictif]);
        return {
            cout: r.coutSoin.__apercu__?.cout || 0,
            estime: !!r.coutSoin.__apercu__?.estime,
            stockApres: r.stock[prodS.id]?.qte ?? -qS,
        };
    }, [prodS, qS, sDate, achats, soins]);

    // ---- Achat : produit existant ou nouveau
    const nomNet = aNom.trim();
    const existantA = produits.find((p) => p.nom.trim().toLowerCase() === nomNet.toLowerCase());
    const baseA = existantA ? existantA.unite : aType === "liquide" ? "ml" : "g";
    const optA = UNITES[baseA].find(([l]) => l === aUnite) || UNITES[baseA][0];
    const qA = (Number(aQte) || 0) * optA[1];
    const prixA = Number(aPrix) || 0;
    const puA = qA > 0 && prixA > 0 ? (prixA / qA) * 1000 : null; // prix par kg ou par L

    // ---- Listes
    const soinsBande = bande
        ? soins
            .filter((s) => s.bandeId === bande.id && !s.annule)
            .sort((a, b) => (b.date?.toMillis?.() || 0) - (a.date?.toMillis?.() || 0) ||
                (b.creeLe?.toMillis?.() || 0) - (a.creeLe?.toMillis?.() || 0))
        : [];
    const coutBande = soinsBande.reduce((s, x) => s + (calcul.coutSoin[x.cle]?.cout || 0), 0);
    const achatsListe = achats
        .filter((a) => !a.annule)
        .sort((a, b) => (b.date?.toMillis?.() || 0) - (a.date?.toMillis?.() || 0) ||
            (b.creeLe?.toMillis?.() || 0) - (a.creeLe?.toMillis?.() || 0))
        .slice(0, 10);
    const nomProduit = (id, repli) => produits.find((p) => p.id === id)?.nom || repli || "?";
    const enAttente =
        achats.filter((a) => a.enAttente).length + soins.filter((s) => s.enAttente).length;
    const valeurStock = produits.reduce((s, p) => s + (calcul.stock[p.id]?.valeur || 0), 0);

    function enregistrerSoin(e) {
        e.preventDefault();
        if (!prodS) return setMsg("Choisissez un produit.");
        if (!(qS > 0)) return setMsg("Indiquez la quantité utilisée.");
        if (sDate > aujourdhui) return setMsg("La date ne peut pas être dans le futur.");
        if (apercu && apercu.stockApres < -1e-9 &&
            !window.confirm(
                `Stock insuffisant pour ${prodS.nom}. La partie manquante sera valorisée ` +
                `au dernier prix connu. Pensez à saisir l'achat manquant. Continuer ?`))
            return;
        setDoc(doc(collection(db, "bandes", bande.id, "soins")), {
            date: Timestamp.fromDate(jourDe(sDate)),
            produitId: prodS.id,
            produitNom: prodS.nom,
            quantite: qS,
            unite: baseS,
            note: sNote.trim(),
            creePar: user.uid,
            creeParNom: profil?.nom || "",
            creeLe: Timestamp.now(),
            syncLe: serverTimestamp(),
            source: "mobile",
            annule: false,
        }).catch((err) => setMsg("Refusé : " + err.code));
        setSQte(""); setSNote(""); setMsg("");
    }

    function enregistrerAchat(e) {
        e.preventDefault();
        if (!nomNet) return setMsg("Indiquez le produit.");
        if (!(qA > 0)) return setMsg("Indiquez la quantité achetée.");
        if (!Number.isInteger(prixA) || prixA < 0)
            return setMsg("Le prix total doit être un nombre entier de francs.");
        if (aDate > aujourdhui) return setMsg("La date ne peut pas être dans le futur.");

        let produitId;
        if (existantA) {
            produitId = existantA.id;
        } else {
            const pref = doc(collection(db, "produits"));
            produitId = pref.id;
            setDoc(pref, {
                nom: nomNet, unite: baseA, actif: true,
                categorie: aCat, mode: "direct",
                doses: { prevention: null, cure: null }, incompatibles: [],
                creeLe: Timestamp.now(), creePar: user.uid,
            }).catch((err) => setMsg("Produit refusé : " + err.code));
        }
        setDoc(doc(collection(db, "achatsProduits")), {
            date: Timestamp.fromDate(jourDe(aDate)),
            produitId,
            produitNom: existantA ? existantA.nom : nomNet,
            quantite: qA,
            unite: baseA,
            prixTotal: prixA,
            fournisseur: aFourn.trim(),
            note: aNote.trim(),
            stockInitial: aInitial,
            creePar: user.uid,
            creeParNom: profil?.nom || "",
            creeLe: Timestamp.now(),
            syncLe: serverTimestamp(),
            source: "mobile",
            annule: false,
        }).catch((err) => setMsg("Refusé : " + err.code));
        setANom(""); setAQte(""); setAPrix(""); setAFourn(""); setANote("");
        setAInitial(false); setMsg("");
    }

    function annulerSoin(s) {
        updateDoc(doc(db, "bandes", s.bandeId, "soins", s.id), { annule: true })
            .catch((err) => setMsg("Refusé : " + err.code));
    }
    function annulerAchat(a) {
        if (!window.confirm(
            "Annuler cet achat ? Le coût des soins déjà saisis sera recalculé.")) return;
        updateDoc(doc(db, "achatsProduits", a.id), { annule: true })
            .catch((err) => setMsg("Refusé : " + err.code));
    }

    const onglet = (k, l) => (
        <button type="button" className="petit" onClick={() => { setVue(k); setMsg(""); }}
            disabled={vue === k}>{l}</button>
    );

    return (
        <div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                {bande && onglet("soin", "Saisir un soin")}
                {onglet("achat", "Achat / stock de départ")}
                {onglet("stock", "Stock")}
            </div>
            {enAttente > 0 && <p style={{ fontSize: 13 }}>{enAttente} en attente d'envoi ⏳</p>}
            {msg && <p style={{ color: "crimson" }}>{msg}</p>}

            {/* ---------------- SOIN ---------------- */}
            {vue === "soin" && bande && (
                <div>
                    <p>Coût des soins de cette bande : <b>{fcfa(coutBande)}</b></p>
                    {peutSoin ? (
                        <form onSubmit={enregistrerSoin}>
                            <label>Date
                                <input type="date" value={sDate} max={aujourdhui}
                                    onChange={(e) => setSDate(e.target.value)} />
                            </label>
                            <label>Produit utilisé
                                <select value={sProduit}
                                    onChange={(e) => { setSProduit(e.target.value); setSUnite(""); }}>
                                    <option value="">— choisir —</option>
                                    {produits.filter((p) => p.categorie !== "hygiene").map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.nom} (reste {formaterQte(calcul.stock[p.id]?.qte || 0, p.unite)})
                                        </option>
                                    ))}
                                </select>
                            </label>
                            {produits.length === 0 && (
                                <p style={{ fontSize: 13 }}>
                                    Aucun produit : enregistrez d'abord un achat ou un stock de départ.
                                </p>
                            )}
                            <label>Quantité utilisée
                                <input type="number" inputMode="decimal" step="any" min="0"
                                    value={sQte} onChange={(e) => setSQte(e.target.value)} />
                            </label>
                            <label>Unité
                                <select value={optS[0]} onChange={(e) => setSUnite(e.target.value)}>
                                    {UNITES[baseS].map(([l]) => <option key={l} value={l}>{l}</option>)}
                                </select>
                            </label>
                            <label>Raison, symptômes observés (facultatif)
                                <input value={sNote} onChange={(e) => setSNote(e.target.value)} />
                            </label>
                            {apercu && (
                                <div className="carte" style={{ marginTop: 12 }}>
                                    Coût imputé à cette bande : <b>{fcfa(apercu.cout)}</b>
                                    {apercu.estime && " (estimation : stock insuffisant)"}<br />
                                    Stock après ce soin : <b>{formaterQte(apercu.stockApres, baseS)}</b>
                                    {apercu.stockApres < -1e-9 && (
                                        <div style={{ color: "crimson", fontSize: 13 }}>
                                            Stock insuffisant : un achat manque dans l'app.
                                        </div>
                                    )}
                                </div>
                            )}
                            <button type="submit">Enregistrer le soin</button>
                        </form>
                    ) : (
                        <p>Saisie impossible : bande clôturée ou rôle en lecture.</p>
                    )}

                    <h3>Soins de cette bande</h3>
                    {soinsBande.length === 0 && <p>Aucun soin enregistré.</p>}
                    <ul>
                        {soinsBande.slice(0, 15).map((s) => {
                            const c = calcul.coutSoin[s.cle];
                            return (
                                <li key={s.id}>
                                    {dateFr(s.date)} : <b>{nomProduit(s.produitId, s.produitNom)}</b> –{" "}
                                    {formaterQte(num(s.quantite), s.unite)} ·{" "}
                                    <b>{fcfa(c?.cout || 0)}</b>{c?.estime && " (estimé)"}
                                    {s.note && <><br /><span style={{ fontSize: 13, opacity: 0.8 }}>{s.note}</span></>}
                                    {s.enAttente && " ⏳"}{" "}
                                    {peutSoin && (
                                        <button type="button" onClick={() => annulerSoin(s)}>Annuler</button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}

            {/* ---------------- ACHAT ---------------- */}
            {vue === "achat" && (
                <div>
                    <div className="carte" style={{ fontSize: 14 }}>
                        Un achat de produit de soin <b>entre en stock</b> : ce n'est pas une dépense de
                        la bande. Ne le saisissez plus dans l'écran Dépense, sinon il serait compté deux fois.
                    </div>
                    {peutAchat ? (
                        <form onSubmit={enregistrerAchat}>
                            <label>Date
                                <input type="date" value={aDate} max={aujourdhui}
                                    onChange={(e) => setADate(e.target.value)} />
                            </label>
                            <label>Produit (choisir ou taper un nouveau nom)
                                <input list="produits" value={aNom}
                                    onChange={(e) => { setANom(e.target.value); setAUnite(""); }}
                                    placeholder="Ex. Vitamines" />
                            </label>
                            <datalist id="produits">
                                {produits.map((p) => <option key={p.id} value={p.nom} />)}
                            </datalist>
                            {nomNet && !existantA && (
                                <label>Nouveau produit : c'est une…
                                    <select value={aType}
                                        onChange={(e) => { setAType(e.target.value); setAUnite(""); }}>
                                        <option value="poudre">poudre (kg ou g)</option>
                                        <option value="liquide">liquide (L ou mL)</option>
                                    </select>
                                </label>
                            )}
                            {nomNet && !existantA && (
                                <label>Catégorie
                                    <select value={aCat} onChange={(e) => setACat(e.target.value)}>
                                        <option value="soin">Soin (traitement des poulets)</option>
                                        <option value="hygiene">Hygiène (désinfectant)</option>
                                    </select>
                                </label>
                            )}
                            <label>Quantité achetée
                                <input type="number" inputMode="decimal" step="any" min="0"
                                    value={aQte} onChange={(e) => setAQte(e.target.value)} />
                            </label>
                            <label>Unité
                                <select value={optA[0]} onChange={(e) => setAUnite(e.target.value)}>
                                    {UNITES[baseA].map(([l]) => <option key={l} value={l}>{l}</option>)}
                                </select>
                            </label>
                            <label>Prix total payé (F)
                                <input type="number" inputMode="numeric" min="0" step="1"
                                    value={aPrix} onChange={(e) => setAPrix(e.target.value)} />
                            </label>
                            {puA != null && (
                                <div style={{ fontSize: 13 }}>
                                    Prix unitaire : <b>{fcfa(puA)} / {parLabel(baseA)}</b>
                                </div>
                            )}
                            <label>Fournisseur (facultatif)
                                <input value={aFourn} onChange={(e) => setAFourn(e.target.value)} />
                            </label>
                            <label>Note (facultatif)
                                <input value={aNote} onChange={(e) => setANote(e.target.value)} />
                            </label>
                            <label style={{ marginTop: 12 }}>
                                <input type="checkbox" checked={aInitial}
                                    onChange={(e) => setAInitial(e.target.checked)} />
                                Stock de départ (acheté avant l'app, prix estimé)
                            </label>
                            {aInitial && (
                                <div style={{ fontSize: 13 }}>
                                    Datez-le <b>avant</b> son premier usage dans l'app, et mettez le prix
                                    payé pour la quantité restante.
                                </div>
                            )}
                            <button type="submit">Enregistrer l'achat</button>
                        </form>
                    ) : (
                        <p>Saisie impossible : rôle en lecture.</p>
                    )}

                    <h3>Derniers achats</h3>
                    {achatsListe.length === 0 && <p>Aucun achat enregistré.</p>}
                    <ul>
                        {achatsListe.map((a) => (
                            <li key={a.id}>
                                {dateFr(a.date)} : <b>{nomProduit(a.produitId, a.produitNom)}</b> –{" "}
                                {formaterQte(num(a.quantite), a.unite)} · <b>{fcfa(a.prixTotal)}</b>
                                {a.stockInitial && " · stock de départ"}
                                {a.enAttente && " ⏳"}{" "}
                                {peutAchat && (
                                    <button type="button" onClick={() => annulerAchat(a)}>Annuler</button>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {/* ---------------- STOCK ---------------- */}
            {vue === "stock" && (
                <div>
                    <p>Valeur du stock de produits de soin : <b>{fcfa(valeurStock)}</b></p>
                    {produits.length === 0 && <p>Aucun produit enregistré.</p>}
                    <ul>
                        {produits.map((p) => {
                            const s = calcul.stock[p.id];
                            const q = s?.qte || 0;
                            return (
                                <li key={p.id}>
                                    <b>{p.nom}</b><br />
                                    Reste : <b style={{ color: q < -1e-9 ? "crimson" : undefined }}>
                                        {formaterQte(q, p.unite)}</b>
                                    {s && <> · valeur <b>{fcfa(s.valeur)}</b></>}
                                    {s?.pu != null && (
                                        <><br /><span style={{ fontSize: 13, opacity: 0.8 }}>
                                            Prix courant : {fcfa(s.pu * 1000)} / {parLabel(p.unite)}
                                        </span></>
                                    )}
                                    {s?.manque > 1e-9 && (
                                        <div style={{ color: "crimson", fontSize: 13 }}>
                                            Il manque {formaterQte(s.manque, p.unite)} : un achat n'est pas saisi.
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}
        </div>
    );
}