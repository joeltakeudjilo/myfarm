import { useEffect, useState } from "react";
import {
    collection, collectionGroup, doc, setDoc, updateDoc, onSnapshot,
    Timestamp, serverTimestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import { fcfa, statutDe, nomSite } from "./utils";

const MODES = [
    ["especes", "Espèces"],
    ["mobile_money", "Mobile money"],
    ["autre", "Autre"],
];
const libelleMode = (m) => (MODES.find((x) => x[0] === m) || [m, m || "-"])[1];

export default function Remboursement({ user, profil, bande, bandes = [] }) {
    const [clients, setClients] = useState([]);
    const [sorties, setSorties] = useState([]);
    const [rembs, setRembs] = useState([]);

    const [date, setDate] = useState(new Date().toLocaleDateString("sv-SE"));
    const [clientId, setClientId] = useState("");
    const [bandeCibleId, setBandeCibleId] = useState("");
    const [montant, setMontant] = useState("");
    const [mode, setMode] = useState("especes");
    const [note, setNote] = useState("");
    const [msg, setMsg] = useState("");

    useEffect(() => {
        return onSnapshot(collection(db, "clients"), (snap) =>
            setClients(
                snap.docs
                    .map((d) => ({ id: d.id, ...d.data() }))
                    .filter((c) => typeof c.nom === "string" && c.nom.trim())
            )
        );
    }, []);

    useEffect(() => {
        return onSnapshot(collectionGroup(db, "sorties"), (snap) =>
            setSorties(snap.docs.map((d) => ({
                ...d.data(),
                bandeId: d.ref.parent.parent.id,
            })))
        );
    }, []);

    useEffect(() => {
        return onSnapshot(
            collection(db, "remboursements"),
            { includeMetadataChanges: true },
            (snap) =>
                setRembs(
                    snap.docs.map((d) => ({
                        id: d.id,
                        ...d.data(),
                        enAttente: d.metadata.hasPendingWrites,
                    }))
                )
        );
    }, []);

    function nomBande(bId) {
        if (!bId) return "Non rattachée";
        const b = bandes.find((x) => x.id === bId);
        if (!b) return "Bande inconnue";
        const nom = b.libelle || `Bande ${b.numero ?? "?"}`;
        const st = statutDe(b);
        const stLibelle = nomSite(st);
        return `${nom} (${stLibelle})`;
    }

    function detteDe(id) {
        const du = sorties
            .filter((s) => !s.annule && s.clientId === id)
            .reduce((s, x) => s + (Number(x.resteAPayer) || 0), 0);
        const paye = rembs
            .filter((r) => !r.annule && r.clientId === id)
            .reduce((s, r) => s + (Number(r.montant) || 0), 0);
        return du - paye;
    }

    function detteDetailDe(id) {
        const clientSorties = sorties
            .filter((s) => !s.annule && s.clientId === id)
            .sort((a, b) => (a.date?.toMillis?.() || 0) - (b.date?.toMillis?.() || 0));

        const clientRembs = rembs.filter((r) => !r.annule && r.clientId === id);

        const parBande = {};
        for (const s of clientSorties) {
            const bId = s.bandeId || "inconnue";
            if (!parBande[bId]) {
                parBande[bId] = {
                    bandeId: bId,
                    du: 0,
                    paye: 0,
                    reste: 0,
                    dateMin: s.date?.toMillis?.() || 0,
                };
            }
            parBande[bId].du += Number(s.resteAPayer) || 0;
        }

        let payeGenerale = 0;
        for (const r of clientRembs) {
            const m = Number(r.montant) || 0;
            if (r.bandeId && parBande[r.bandeId]) {
                parBande[r.bandeId].paye += m;
            } else {
                payeGenerale += m;
            }
        }

        for (const bId of Object.keys(parBande)) {
            if (parBande[bId].paye > parBande[bId].du) {
                payeGenerale += (parBande[bId].paye - parBande[bId].du);
                parBande[bId].paye = parBande[bId].du;
            }
            parBande[bId].reste = parBande[bId].du - parBande[bId].paye;
        }

        const bandesTriees = Object.values(parBande)
            .filter((b) => b.reste > 0)
            .sort((a, b) => a.dateMin - b.dateMin);

        for (const b of bandesTriees) {
            if (payeGenerale <= 0) break;
            const deduit = Math.min(b.reste, payeGenerale);
            b.reste -= deduit;
            payeGenerale -= deduit;
        }

        return Object.values(parBande)
            .filter((b) => b.reste > 0)
            .map((b) => ({
                bandeId: b.bandeId,
                libelle: nomBande(b.bandeId),
                montant: b.reste,
            }));
    }

    const dettes = clients
        .map((c) => ({
            ...c,
            dette: detteDe(c.id),
            parBande: detteDetailDe(c.id),
        }))
        .filter((c) => c.dette !== 0)
        .sort((a, b) => b.dette - a.dette);
    const totalDettes = dettes.reduce((s, c) => s + c.dette, 0);

    const client = clients.find((c) => c.id === clientId);
    const detteActuelle = client ? detteDe(client.id) : 0;
    const clientParBande = client ? detteDetailDe(client.id) : [];
    const m = Number(montant) || 0;
    const detteApres = detteActuelle - m;
    const nomClient = (id) => clients.find((c) => c.id === id)?.nom || "?";

    const recents = rembs
        .filter((r) => !r.annule)
        .sort((a, b) => (b.creeLe?.toMillis?.() || 0) - (a.creeLe?.toMillis?.() || 0))
        .slice(0, 10);
    const enAttente = rembs.filter((r) => r.enAttente).length;
    const peutEcrire = profil && ["admin", "saisie"].includes(profil.role);

    function enregistrer(e) {
        e.preventDefault();
        if (!client) return setMsg("Choisissez un client.");
        if (!Number.isInteger(m) || m < 1)
            return setMsg("Le montant doit être un entier supérieur ou égal à 1.");
        if (m > detteActuelle)
            return setMsg(
                `Le montant dépasse la dette actuelle (${fcfa(detteActuelle)}).`
            );

        const [y, mo, j] = date.split("-").map(Number);
        const ref = doc(collection(db, "remboursements"));
        setDoc(ref, {
            date: Timestamp.fromDate(new Date(y, mo - 1, j, 12)),
            clientId: client.id,
            montant: m,
            mode,
            sortieId: "",
            bandeId: bande ? bande.id : (bandeCibleId || ""),
            note: note.trim(),
            creePar: user.uid,
            creeLe: Timestamp.now(),
            syncLe: serverTimestamp(),
            source: "mobile",
            annule: false,
        }).catch((err) => setMsg("Refusé : " + err.code));

        setClientId(""); setBandeCibleId(""); setMontant(""); setMode("especes");
        setNote(""); setMsg("");
    }

    function annuler(r) {
        updateDoc(doc(db, "remboursements", r.id), { annule: true }).catch((err) =>
            setMsg("Refusé : " + err.code)
        );
    }

    return (
        <div>
            <p>
                Dettes clients : <b>{fcfa(totalDettes)}</b>
                {enAttente > 0 && ` · ${enAttente} en attente d'envoi`}
            </p>

            <h3>Qui doit quoi</h3>
            {dettes.length === 0 ? (
                <p>Aucune dette en cours.</p>
            ) : (
                <ul style={{ listStyle: "none", padding: 0 }}>
                    {dettes.map((c) => (
                        <li key={c.id} style={{ marginBottom: 12, paddingBottom: 10, borderBottom: "1px solid #8883" }}>
                            <div>
                                <b>{c.nom}</b> : <b>{fcfa(c.dette)}</b>{" "}
                                {peutEcrire && c.dette > 0 && (
                                    <button type="button" onClick={() => { setClientId(c.id); setBandeCibleId(""); }}>
                                        Rembourser
                                    </button>
                                )}
                            </div>
                            {c.parBande && c.parBande.length > 0 && (
                                <ul style={{ margin: "4px 0 0 16px", padding: 0, listStyle: "none", fontSize: 13, opacity: 0.85 }}>
                                    {c.parBande.map((pb) => (
                                        <li key={pb.bandeId} style={{ marginTop: 2 }}>
                                            ↳ {pb.libelle} : <b>{fcfa(pb.montant)}</b>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            {peutEcrire ? (
                <form onSubmit={enregistrer}>
                    <h3>Nouveau remboursement</h3>
                    <label>Date<br />
                        <input type="date" value={date}
                            onChange={(e) => setDate(e.target.value)} />
                    </label><br /><br />

                    <label>Client<br />
                        <select value={clientId} onChange={(e) => { setClientId(e.target.value); setBandeCibleId(""); }}>
                            <option value="">— choisir —</option>
                            {dettes.filter((c) => c.dette > 0).map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.nom} (doit {fcfa(c.dette)})
                                </option>
                            ))}
                        </select>
                    </label><br /><br />

                    {client && !bande && clientParBande.length > 1 && (
                        <>
                            <label>Rattacher à une bande particulière (facultatif)<br />
                                <select value={bandeCibleId} onChange={(e) => setBandeCibleId(e.target.value)}>
                                    <option value="">Toutes (chronologique)</option>
                                    {clientParBande.map((pb) => (
                                        <option key={pb.bandeId} value={pb.bandeId}>
                                            {pb.libelle} (doit {fcfa(pb.montant)})
                                        </option>
                                    ))}
                                </select>
                            </label><br /><br />
                        </>
                    )}

                    {client && clientParBande.length > 0 && (
                        <div style={{ marginBottom: 12, padding: "8px 10px", background: "rgba(128,128,128,0.08)", borderRadius: 6, fontSize: 13 }}>
                            <div style={{ fontWeight: 600, marginBottom: 4 }}>Détail des dettes du client :</div>
                            <ul style={{ margin: 0, paddingLeft: 18 }}>
                                {clientParBande.map((pb) => (
                                    <li key={pb.bandeId}>
                                        {pb.libelle} : <b>{fcfa(pb.montant)}</b>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    <label>Montant remboursé (F)<br />
                        <input type="number" inputMode="numeric" min="1" step="1"
                            value={montant} onChange={(e) => setMontant(e.target.value)} />
                    </label>{" "}
                    {client && (
                        <button type="button" onClick={() => setMontant(String(detteActuelle))}>
                            Tout rembourser
                        </button>
                    )}
                    <br /><br />

                    <label>Mode de paiement<br />
                        <select value={mode} onChange={(e) => setMode(e.target.value)}>
                            {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </label><br /><br />

                    {client && (
                        <p>
                            Dette avant : <b>{fcfa(detteActuelle)}</b><br />
                            Dette après : <b>{fcfa(detteApres)}</b>
                        </p>
                    )}

                    <label>Note (facultatif)<br />
                        <input value={note} onChange={(e) => setNote(e.target.value)} />
                    </label><br /><br />
                    <button type="submit">Enregistrer</button>
                </form>
            ) : (
                <p>Votre rôle ne permet pas de saisir.</p>
            )}
            {msg && <p style={{ color: "crimson" }}>{msg}</p>}

            <h3>Derniers remboursements</h3>
            <ul>
                {recents.map((r) => (
                    <li key={r.id}>
                        {r.date?.toDate ? r.date.toDate().toLocaleDateString("fr-FR") : "?"}{" "}
                        : {nomClient(r.clientId)} – <b>{fcfa(r.montant)}</b> (
                        {libelleMode(r.mode)})
                        {r.bandeId && (
                            <span style={{ fontSize: 12, opacity: 0.8 }}>
                                {" "}· {nomBande(r.bandeId)}
                            </span>
                        )}
                        {r.enAttente && " ⏳"}{" "}
                        {peutEcrire && (
                            <button type="button" onClick={() => annuler(r)}>Annuler</button>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}