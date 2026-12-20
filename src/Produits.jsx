import { useEffect, useState } from "react";
import {
    collection, doc, setDoc, updateDoc, onSnapshot, Timestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import { UNITES } from "./soinsCalc";

const CATS = { soin: "Soin", hygiene: "Hygiène" };
const uBase = (b) => (b === "ml" ? "mL" : "g");
const nf = (x) => Number(x).toLocaleString("fr-FR", { maximumFractionDigits: 4 });
const libDose = (d, base) =>
    d == null ? "non définie" : `${nf(d)} ${uBase(base)} par litre`;

// Convertit "quantité + unité pour V litres" en dose par litre (unité de base)
function dosePourLitre(q, unite, v, base) {
    const f = (UNITES[base].find(([l]) => l === unite) || UNITES[base][0])[1];
    const qn = Number(q);
    const vn = Number(v);
    if (!(qn > 0) || !(vn > 0)) return null;
    return (qn * f) / vn;
}

function ChampDose({ titre, etat, setEtat, base }) {
    const d = dosePourLitre(etat.q, etat.u || UNITES[base][0][0], etat.v, base);
    return (
        <div className="carte">
            <b>{titre}</b>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label>Quantité
                    <input type="number" inputMode="decimal" step="any" min="0" value={etat.q}
                        onChange={(e) => setEtat({ ...etat, q: e.target.value })} />
                </label>
                <label>Unité
                    <select value={etat.u || UNITES[base][0][0]}
                        onChange={(e) => setEtat({ ...etat, u: e.target.value })}>
                        {UNITES[base].map(([l]) => <option key={l} value={l}>{l}</option>)}
                    </select>
                </label>
            </div>
            <label>pour combien de litres d'eau
                <input type="number" inputMode="decimal" step="any" min="0" value={etat.v}
                    onChange={(e) => setEtat({ ...etat, v: e.target.value })} />
            </label>
            <div style={{ fontSize: 13, marginTop: 6 }}>
                {d != null ? <>Soit <b>{nf(d)} {uBase(base)} par litre</b></> : "Laissez vide si cette dose n'existe pas."}
            </div>
        </div>
    );
}

export default function Produits({ user, profil }) {
    const [produits, setProduits] = useState([]);
    const [edit, setEdit] = useState(null);
    const [msg, setMsg] = useState("");

    const [cat, setCat] = useState("soin");
    const [mode, setMode] = useState("direct");
    const [prev, setPrev] = useState({ q: "", u: "", v: "" });
    const [cure, setCure] = useState({ q: "", u: "", v: "" });
    const [incomp, setIncomp] = useState({});

    const [nNom, setNNom] = useState("");
    const [nType, setNType] = useState("poudre");
    const [nCat, setNCat] = useState("soin");

    const admin = profil?.role === "admin";

    useEffect(() => {
        return onSnapshot(collection(db, "produits"), (s) =>
            setProduits(
                s.docs
                    .map((d) => ({ id: d.id, ...d.data() }))
                    .filter((p) => typeof p.nom === "string" && p.nom.trim() && p.actif !== false)
                    .sort((a, b) => a.nom.localeCompare(b.nom))
            ));
    }, []);

    const incompatiblesDe = (p) =>
        produits.filter((x) =>
            (p.incompatibles || []).includes(x.id) || (x.incompatibles || []).includes(p.id));

    function ouvrir(p) {
        const base = p.unite || "g";
        const vers = (d) => (d == null ? { q: "", u: UNITES[base][0][0], v: "" }
            : { q: String(d), u: uBase(base), v: "1" });
        setEdit(p);
        setCat(p.categorie || "soin");
        setMode(p.mode || "direct");
        setPrev(vers(p.doses?.prevention));
        setCure(vers(p.doses?.cure));
        const m = {};
        incompatiblesDe(p).forEach((x) => { m[x.id] = true; });
        setIncomp(m);
        setMsg("");
        window.scrollTo(0, 0);
    }

    function enregistrer(e) {
        e.preventDefault();
        const base = edit.unite || "g";
        const dp = prev.q === "" ? null : dosePourLitre(prev.q, prev.u, prev.v, base);
        const dc = cure.q === "" ? null : dosePourLitre(cure.q, cure.u, cure.v, base);
        if (prev.q !== "" && dp == null) return setMsg("Dose préventive : quantité et volume doivent être positifs.");
        if (cure.q !== "" && dc == null) return setMsg("Dose curative : quantité et volume doivent être positifs.");
        if (cat === "soin" && mode === "eau" && dp == null && dc == null)
            return setMsg("Le mode « dans l'eau » demande au moins une dose.");
        updateDoc(doc(db, "produits", edit.id), {
            categorie: cat,
            mode: cat === "hygiene" ? "direct" : mode,
            doses: { prevention: cat === "soin" ? dp : null, cure: cat === "soin" ? dc : null },
            incompatibles: cat === "soin"
                ? Object.keys(incomp).filter((k) => incomp[k]) : [],
            modifieLe: Timestamp.now(),
            modifiePar: user.uid,
        }).catch((err) => setMsg("Refusé : " + err.code));
        setEdit(null);
        setMsg("");
    }

    function ajouter(e) {
        e.preventDefault();
        const nom = nNom.trim();
        if (!nom) return setMsg("Indiquez le nom du produit.");
        if (produits.some((p) => p.nom.trim().toLowerCase() === nom.toLowerCase()))
            return setMsg("Ce produit existe déjà.");
        setDoc(doc(collection(db, "produits")), {
            nom,
            unite: nType === "liquide" ? "ml" : "g",
            categorie: nCat,
            mode: "direct",
            doses: { prevention: null, cure: null },
            incompatibles: [],
            actif: true,
            creeLe: Timestamp.now(),
            creePar: user.uid,
        }).catch((err) => setMsg("Refusé : " + err.code));
        setNNom(""); setMsg("");
    }

    if (edit) {
        const base = edit.unite || "g";
        const autres = produits.filter((x) => x.id !== edit.id && (x.categorie || "soin") === "soin");
        return (
            <form onSubmit={enregistrer}>
                <h2>{edit.nom}</h2>
                <p style={{ fontSize: 13 }}>Unité de base : {base === "ml" ? "millilitres (liquide)" : "grammes (poudre)"}</p>
                <label>Catégorie
                    <select value={cat} onChange={(e) => setCat(e.target.value)}>
                        <option value="soin">Soin (traitement des poulets)</option>
                        <option value="hygiene">Hygiène (désinfectant)</option>
                    </select>
                </label>

                {cat === "soin" && (
                    <>
                        <label>Comment il se donne
                            <select value={mode} onChange={(e) => setMode(e.target.value)}>
                                <option value="direct">Quantité directe (je saisis la quantité)</option>
                                <option value="eau">Dans l'eau (calcul d'après les litres d'eau)</option>
                            </select>
                        </label>
                        <p style={{ fontSize: 13, opacity: 0.85 }}>
                            Les doses sont celles de la notice du fabricant ou de votre vétérinaire.
                            L'application ne propose aucune dose : elle applique celles que vous inscrivez ici.
                        </p>
                        <ChampDose titre="Dose préventive" etat={prev} setEtat={setPrev} base={base} />
                        <ChampDose titre="Dose curative" etat={cure} setEtat={setCure} base={base} />

                        <h3>Ne se mélange pas avec</h3>
                        {autres.length === 0 && <p>Aucun autre produit de soin.</p>}
                        {autres.map((x) => (
                            <label key={x.id}>
                                <input type="checkbox" checked={!!incomp[x.id]}
                                    onChange={(e) => setIncomp({ ...incomp, [x.id]: e.target.checked })} />
                                {x.nom}
                            </label>
                        ))}
                    </>
                )}
                {cat === "hygiene" && (
                    <p style={{ fontSize: 13 }}>
                        Un produit d'hygiène se mesure en quantité (kg ou L). Sa consommation est
                        calculée à la fin de la bande, par comptage du stock.
                    </p>
                )}
                {msg && <p style={{ color: "crimson" }}>{msg}</p>}
                <button type="submit">Enregistrer</button>
                <button type="button" onClick={() => { setEdit(null); setMsg(""); }}>Annuler</button>
            </form>
        );
    }

    return (
        <div>
            <p style={{ fontSize: 14 }}>
                Chaque produit est décrit une fois : catégorie, façon de le donner, doses.
                {!admin && " Seul un administrateur peut modifier ces réglages."}
            </p>
            {msg && <p style={{ color: "crimson" }}>{msg}</p>}
            {produits.length === 0 && (
                <p>Aucun produit. Ajoutez-en un ci-dessous, ou enregistrez un achat dans « Produits de soin et stock ».</p>
            )}
            <ul>
                {produits.map((p) => {
                    const base = p.unite || "g";
                    const inc = incompatiblesDe(p);
                    return (
                        <li key={p.id}>
                            <b>{p.nom}</b> · {CATS[p.categorie || "soin"]} · {base === "ml" ? "liquide" : "poudre"}
                            <br />
                            {(p.categorie || "soin") === "soin" ? (
                                <span style={{ fontSize: 13 }}>
                                    {p.mode === "eau" ? "Dans l'eau" : "Quantité directe"}
                                    {p.mode === "eau" && <>
                                        <br />Préventif : {libDose(p.doses?.prevention, base)}
                                        <br />Curatif : {libDose(p.doses?.cure, base)}
                                    </>}
                                    {inc.length > 0 && <><br />Ne pas mélanger avec : {inc.map((x) => x.nom).join(", ")}</>}
                                </span>
                            ) : (
                                <span style={{ fontSize: 13 }}>Consommation mesurée en fin de bande</span>
                            )}
                            {admin && (
                                <p style={{ margin: "8px 0 0" }}>
                                    <button type="button" onClick={() => ouvrir(p)}>Modifier</button>
                                </p>
                            )}
                        </li>
                    );
                })}
            </ul>

            {admin && (
                <form onSubmit={ajouter}>
                    <h3>Ajouter un produit</h3>
                    <label>Nom
                        <input value={nNom} onChange={(e) => setNNom(e.target.value)} />
                    </label>
                    <label>Il se présente en
                        <select value={nType} onChange={(e) => setNType(e.target.value)}>
                            <option value="poudre">poudre (kg ou g)</option>
                            <option value="liquide">liquide (L ou mL)</option>
                        </select>
                    </label>
                    <label>Catégorie
                        <select value={nCat} onChange={(e) => setNCat(e.target.value)}>
                            <option value="soin">Soin</option>
                            <option value="hygiene">Hygiène</option>
                        </select>
                    </label>
                    <button type="submit">Ajouter</button>
                </form>
            )}
        </div>
    );
}