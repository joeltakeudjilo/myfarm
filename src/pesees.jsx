import { useEffect, useState } from "react";
import {
    collection, doc, setDoc, updateDoc, onSnapshot, Timestamp, serverTimestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import { num, statutDe, joursEntre } from "./utils";
import { HUBBARD } from "./courbeHubbard";

const W = HUBBARD.poids;
const T95 = [12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23];
const tVal = (df) => (df < 1 ? 0 : df <= 10 ? T95[df - 1] : 2.0);
const f1 = (x) =>
    Number(x).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = (x) =>
    Number(x).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (x) => f1(x * 100) + " %";
const signe = (x) => (x > 0 ? "+" : x < 0 ? "−" : "");
const jourDe = (s) => {
    const [y, m, j] = s.split("-").map(Number);
    return new Date(y, m - 1, j, 12);
};

// Ta méthode : tours de n sujets dans un contenant dont le poids à vide est retiré
export function statsTours(tours, tare) {
    const t = num(tare);
    const l = tours
        .map((r) => ({ nb: Number(r.nb), brut: Number(r.brut) }))
        .filter((r) => r.nb > 0 && r.brut > t);
    const n = l.reduce((s, r) => s + r.nb, 0);
    if (!n) return null;
    const moy = l.reduce((s, r) => s + (r.brut - t), 0) / n;
    let marge = null;
    if (l.length >= 2) {
        const m = l.map((r) => (r.brut - t) / r.nb);
        const mm = m.reduce((s, x) => s + x, 0) / m.length;
        const s = Math.sqrt(m.reduce((a, x) => a + (x - mm) ** 2, 0) / (m.length - 1));
        marge = (tVal(l.length - 1) * s) / Math.sqrt(l.length);
    }
    return { n, moy, marge, nbTours: l.length, cv: null, unif: null };
}

// Méthode individuelle : un poids par sujet
export function statsIndiv(poids) {
    const p = poids.filter((x) => x > 0);
    const n = p.length;
    if (!n) return null;
    const moy = p.reduce((s, x) => s + x, 0) / n;
    let marge = null;
    let cv = null;
    if (n >= 2) {
        const s = Math.sqrt(p.reduce((a, x) => a + (x - moy) ** 2, 0) / (n - 1));
        cv = s / moy;
        marge = (tVal(n - 1) * s) / Math.sqrt(n);
    }
    const unif = p.filter((x) => Math.abs(x - moy) <= 0.1 * moy).length / n;
    return { n, moy, marge, nbTours: null, cv, unif };
}

export function statsDe(p) {
    return p.mode === "individuel" ? statsIndiv(p.poids || []) : statsTours(p.tours || [], p.tare);
}

// Comparaison à la courbe Hubbard tout-venant
export function reference(age, poids) {
    if (!Number.isInteger(age) || age < 0 || age >= W.length) return null;
    const norme = W[age];
    let equiv = null;
    if (poids >= W[0] && poids < W[W.length - 1]) {
        let k = 0;
        while (k < W.length - 2 && W[k + 1] <= poids) k++;
        equiv = k + (poids - W[k]) / (W[k + 1] - W[k]);
    }
    return { norme, ecart: poids - norme, ecartPct: (poids - norme) / norme, equiv };
}

export function detailPesee(p) {
    if (p.mode === "individuel") {
        return (p.poids || []).filter((x) => Number(x) > 0).join(", ");
    }
    const tours = (p.tours || [])
        .filter((r) => Number(r.nb) > 0 && Number(r.brut) > 0)
        .map((r) => `${r.nb}→${r.brut} g`)
        .join(", ");
    return `Tare ${num(p.tare)} g` + (tours ? ` ; ${tours}` : "");
}

function Courbe({ points }) {
    const L = 320, H = 190, ml = 40, mb = 22, mt = 8, mr = 8;
    const ageMax = Math.min(56, Math.max(21, ...points.map((p) => p.age + 7)));
    const wMax =
        Math.max(...W.slice(0, ageMax + 1), ...points.map((p) => p.poids)) * 1.05;
    const x = (a) => ml + (a / ageMax) * (L - ml - mr);
    const y = (w) => H - mb - (w / wMax) * (H - mb - mt);
    const ligne = W.slice(0, ageMax + 1).map((w, a) => `${x(a)},${y(w)}`).join(" ");
    const xs = [];
    for (let a = 0; a <= ageMax; a += 7) xs.push(a);
    const ys = [0, 1, 2, 3, 4].map((i) => Math.round((wMax / 4) * i));
    return (
        <svg viewBox={`0 0 ${L} ${H}`} width="100%" role="img"
            aria-label="Courbe Hubbard et pesées">
            {ys.map((w) => (
                <g key={w}>
                    <line x1={ml} x2={L - mr} y1={y(w)} y2={y(w)} stroke="currentColor" opacity="0.12" />
                    <text x={ml - 4} y={y(w) + 3} fontSize="9" textAnchor="end" fill="currentColor">{w}</text>
                </g>
            ))}
            {xs.map((a) => (
                <text key={a} x={x(a)} y={H - 8} fontSize="9" textAnchor="middle" fill="currentColor">{a}</text>
            ))}
            <polyline points={ligne} fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.7" />
            {points.map((p, i) => (
                <circle key={i} cx={x(p.age)} cy={y(p.poids)} r="4" fill="#B3402A">
                    <title>{`Âge ${p.age} j : ${f1(p.poids)} g`}</title>
                </circle>
            ))}
        </svg>
    );
}

export default function Pesees({ user, profil, bande }) {
    const aujourdhui = new Date().toLocaleDateString("sv-SE");
    const [pesees, setPesees] = useState([]);
    const [mode, setMode] = useState("tours");
    const [date, setDate] = useState(aujourdhui);
    const [tare, setTare] = useState("");
    const [tours, setTours] = useState(
        Array.from({ length: 6 }, () => ({ nb: "10", brut: "" })));
    const [indiv, setIndiv] = useState([]);
    const [saisie, setSaisie] = useState("");
    const [note, setNote] = useState("");
    const [msg, setMsg] = useState("");
    const [age0, setAge0] = useState(String(num(bande.ageArrivee)));

    useEffect(() => {
        return onSnapshot(
            collection(db, "bandes", bande.id, "pesees"),
            { includeMetadataChanges: true },
            (s) => setPesees(s.docs.map((d) => ({
                id: d.id, ...d.data(), enAttente: d.metadata.hasPendingWrites
            }))));
    }, [bande.id]);

    const roleOk = profil && ["admin", "saisie"].includes(profil.role);
    const peutEcrire = roleOk && statutDe(bande) !== "cloturee";
    const ageArrivee = num(bande.ageArrivee);

    const jours = joursEntre(bande.dateArrivee, Timestamp.fromDate(jourDe(date)));
    const ageRef = jours == null ? null : jours + ageArrivee;
    const st = mode === "tours" ? statsTours(tours, tare) : statsIndiv(indiv);
    const ref = st && ageRef != null ? reference(ageRef, st.moy) : null;

    const liste = pesees
        .filter((p) => !p.annule)
        .map((p) => {
            const s = statsDe(p);
            const j = joursEntre(bande.dateArrivee, p.date);
            const a = j == null ? null : j + ageArrivee;
            return { ...p, s, j, a, r: s && a != null ? reference(a, s.moy) : null };
        })
        .filter((p) => p.s)
        .sort((x, y) => (x.date?.toMillis?.() || 0) - (y.date?.toMillis?.() || 0));
    const points = liste.filter((p) => p.a != null && p.a >= 0 && p.a <= 56)
        .map((p) => ({ age: p.a, poids: p.s.moy }));
    const enAttente = pesees.filter((p) => p.enAttente).length;

    function majTour(i, champ, v) {
        setTours(tours.map((r, k) => (k === i ? { ...r, [champ]: v } : r)));
    }
    function ajouterIndiv() {
        const v = Number(String(saisie).replace(",", "."));
        if (!(v > 0) || v > 8000) return setMsg("Poids invalide (en grammes).");
        setIndiv([...indiv, v]);
        setSaisie("");
        setMsg("");
    }
    function majAge0() {
        const n = Number(age0);
        if (!Number.isInteger(n) || n < 0 || n > 5) return setMsg("Âge à l'arrivée : entier entre 0 et 5.");
        updateDoc(doc(db, "bandes", bande.id), { ageArrivee: n })
            .catch((err) => setMsg("Refusé : " + err.code));
        setMsg("");
    }

    function enregistrer(e) {
        e.preventDefault();
        if (!st) return setMsg("Aucune mesure valide à enregistrer.");
        if (date > aujourdhui) return setMsg("La date ne peut pas être dans le futur.");
        const base = {
            date: Timestamp.fromDate(jourDe(date)),
            mode,
            note: note.trim(),
            creePar: user.uid,
            creeParNom: profil?.nom || "",
            creeLe: Timestamp.now(),
            syncLe: serverTimestamp(),
            source: "mobile",
            annule: false,
        };
        if (mode === "tours") {
            const t = num(tare);
            if (!(t >= 0)) return setMsg("Indiquez le poids du contenant vide.");
            const valides = tours
                .map((r) => ({ nb: Number(r.nb), brut: Number(r.brut) }))
                .filter((r) => r.nb > 0 && r.brut > 0);
            if (valides.some((r) => r.brut <= t))
                return setMsg("Un tour pèse moins que le contenant vide : vérifiez le poids brut ou la tare.");
            setDoc(doc(collection(db, "bandes", bande.id, "pesees")), {
                ...base, tare: t, tours: valides,
            }).catch((err) => setMsg("Refusé : " + err.code));
            setTours(Array.from({ length: 6 }, () => ({ nb: "10", brut: "" })));
        } else {
            setDoc(doc(collection(db, "bandes", bande.id, "pesees")), {
                ...base, poids: indiv,
            }).catch((err) => setMsg("Refusé : " + err.code));
            setIndiv([]);
        }
        setNote("");
        setMsg("");
    }

    function annuler(p) {
        updateDoc(doc(db, "bandes", bande.id, "pesees", p.id), { annule: true })
            .catch((err) => setMsg("Refusé : " + err.code));
    }

    return (
        <div>
            <p style={{ fontSize: 13 }}>
                Référence : <b>{HUBBARD.nom}</b>. Âge de référence = jours depuis l'installation
                + âge des poussins à l'arrivée (<b>{ageArrivee} j</b>).
                {enAttente > 0 && ` · ${enAttente} en attente d'envoi ⏳`}
            </p>
            {profil?.role === "admin" && (
                <div className="carte">
                    <label style={{ marginTop: 0 }}>Âge des poussins à l'arrivée (jours depuis l'éclosion)
                        <input type="number" inputMode="numeric" min="0" max="5" value={age0}
                            onChange={(e) => setAge0(e.target.value)} />
                    </label>
                    <p style={{ margin: "8px 0 0" }}>
                        <button type="button" className="petit" onClick={majAge0}>Enregistrer</button>
                    </p>
                </div>
            )}

            {peutEcrire ? (
                <form onSubmit={enregistrer}>
                    <label>Date de la pesée
                        <input type="date" value={date} max={aujourdhui}
                            onChange={(e) => setDate(e.target.value)} />
                    </label>
                    <label>Méthode
                        <select value={mode} onChange={(e) => setMode(e.target.value)}>
                            <option value="tours">Par tours (groupes de sujets dans un contenant)</option>
                            <option value="individuel">Individuelle (un sujet à la fois)</option>
                        </select>
                    </label>

                    {mode === "tours" && (
                        <>
                            <label>Poids du contenant vide (g), à peser avant la série
                                <input type="number" inputMode="decimal" step="any" min="0" value={tare}
                                    onChange={(e) => setTare(e.target.value)} />
                            </label>
                            <h3>Les tours</h3>
                            {tours.map((r, i) => (
                                <div key={i} style={{ display: "grid", gridTemplateColumns: "90px 1fr", gap: 10, marginBottom: 8 }}>
                                    <input type="number" inputMode="numeric" min="1" value={r.nb}
                                        aria-label={`Sujets du tour ${i + 1}`}
                                        onChange={(e) => majTour(i, "nb", e.target.value)} />
                                    <input type="number" inputMode="decimal" step="any" min="0" value={r.brut}
                                        placeholder={`Tour ${i + 1} : poids brut (g)`}
                                        aria-label={`Poids brut du tour ${i + 1}`}
                                        onChange={(e) => majTour(i, "brut", e.target.value)} />
                                </div>
                            ))}
                            <p>
                                <button type="button" className="petit"
                                    onClick={() => setTours([...tours, { nb: "10", brut: "" }])}>
                                    Ajouter un tour
                                </button>{" "}
                                {tours.length > 1 && (
                                    <button type="button" className="petit"
                                        onClick={() => setTours(tours.slice(0, -1))}>
                                        Retirer le dernier
                                    </button>
                                )}
                            </p>
                            <div style={{ fontSize: 13, opacity: 0.85 }}>
                                Colonne de gauche : nombre de sujets du tour. Colonne de droite : poids brut
                                (sujets + contenant). Prenez les sujets à plusieurs endroits de la salle.
                            </div>
                        </>
                    )}

                    {mode === "individuel" && (
                        <>
                            <label>Poids du sujet (g)
                                <input type="number" inputMode="decimal" step="any" min="0" value={saisie}
                                    onChange={(e) => setSaisie(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); ajouterIndiv(); } }} />
                            </label>
                            <p>
                                <button type="button" onClick={ajouterIndiv}>Ajouter ce poids</button>{" "}
                                {indiv.length > 0 && (
                                    <>
                                        <button type="button" className="petit"
                                            onClick={() => setIndiv(indiv.slice(0, -1))}>Retirer le dernier</button>{" "}
                                        <button type="button" className="petit"
                                            onClick={() => setIndiv([])}>Tout effacer</button>
                                    </>
                                )}
                            </p>
                            <div style={{ fontSize: 13 }}>
                                {indiv.length} sujet(s) : {indiv.slice(-12).join(" · ")}
                                {indiv.length > 12 && " …"}
                            </div>
                        </>
                    )}

                    <label>Note (zone de la salle, balance, remarque)
                        <input value={note} onChange={(e) => setNote(e.target.value)} />
                    </label>

                    {st && (
                        <div className="carte" style={{ marginTop: 12 }}>
                            <b>{f1(st.moy)} g</b> en moyenne sur <b>{st.n}</b> sujets
                            {st.marge != null && <> (± {f1(st.marge)} g, environ 95 %)</>}
                            {st.cv != null && <><br />Dispersion : {pct(st.cv)} · uniformité (±10 %) : {pct(st.unif)}</>}
                            {ref ? (
                                <>
                                    <br />Jour {jours}, âge de référence {ageRef} j : norme <b>{ref.norme} g</b>
                                    <br />Écart : <b style={{ color: ref.ecart < 0 ? "crimson" : undefined }}>
                                        {signe(ref.ecart)}{f1(Math.abs(ref.ecart))} g ({signe(ref.ecart)}{pct(Math.abs(ref.ecartPct))})</b>
                                    {ref.equiv != null && (
                                        <><br />Poids standard de {f1(ref.equiv)} jours
                                            {ageRef - ref.equiv >= 0.5
                                                ? <> : retard d'environ <b>{f1(ageRef - ref.equiv)} j</b></>
                                                : ref.equiv - ageRef >= 0.5
                                                    ? <> : avance d'environ <b>{f1(ref.equiv - ageRef)} j</b></> : " : dans la norme"}</>
                                    )}
                                </>
                            ) : (
                                <><br />Pas de norme pour cet âge (la table va de 0 à 56 jours).</>
                            )}
                        </div>
                    )}
                    {msg && <p style={{ color: "crimson" }}>{msg}</p>}
                    <button type="submit">Enregistrer la pesée</button>
                </form>
            ) : (
                <p>Saisie impossible : bande clôturée ou rôle en lecture.</p>
            )}

            <h3>Pesées de la bande</h3>
            {points.length > 0 && <Courbe points={points} />}
            {points.length > 0 && (
                <p style={{ fontSize: 12, opacity: 0.8 }}>
                    Ligne : norme Hubbard (tout-venant). Points rouges : tes pesées. Axe horizontal : âge en jours.
                </p>
            )}
            {liste.length === 0 && <p>Aucune pesée enregistrée.</p>}
            <ul>
                {liste.slice().reverse().map((p) => {
                    const i = liste.findIndex((x) => x.id === p.id);
                    const prec = i > 0 ? liste[i - 1] : null;
                    const gmq = prec && p.j != null && prec.j != null && p.j > prec.j
                        ? (p.s.moy - prec.s.moy) / (p.j - prec.j) : null;
                    return (
                        <li key={p.id}>
                            {p.date?.toDate ? p.date.toDate().toLocaleDateString("fr-FR") : "?"} · jour {p.j} ·{" "}
                            {p.mode === "individuel" ? "individuelle" : "par tours"}
                            <br />
                            <b>{f1(p.s.moy)} g</b> sur {p.s.n} sujets
                            {p.s.marge != null && <> (± {f1(p.s.marge)} g)</>}
                            {p.r && (
                                <> · norme {p.r.norme} g · <span style={{ color: p.r.ecart < 0 ? "crimson" : undefined }}>
                                    {signe(p.r.ecart)}{pct(Math.abs(p.r.ecartPct))}</span></>
                            )}
                            {gmq != null && <><br />Gain depuis la pesée précédente : {f1(gmq)} g/jour</>}
                            {p.s.unif != null && <><br />Uniformité (±10 %) : {pct(p.s.unif)}</>}
                            <br />
                            <span style={{ fontSize: 12, opacity: 0.75 }}>
                                {p.creeParNom ? `pesé par ${p.creeParNom}` : ""}{p.note ? ` · ${p.note}` : ""}
                            </span>
                            {p.enAttente && " ⏳"}{" "}
                            {peutEcrire && (
                                <button type="button" onClick={() => annuler(p)}>Annuler</button>
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}