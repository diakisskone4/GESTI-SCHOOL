import { useEffect, useMemo, useState } from "react";
import { BookOpenCheck, Calculator, Check, Download, FileText, Loader2, Search, Users } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import DataTable from "../../components/ui/DataTable";
import { useAuth } from "../../context/AuthContext";
import { useFetch } from "../../hooks/useFetch";
import { useToast, extractErrorMessage } from "../../context/ToastContext";
import {
  classesApi, periodesApi, matieresApi, bulletinsApi,
} from "../../api/endpoints";
import { downloadAuthFile } from "../../utils/download";
import CarnetNotes from "./CarnetNotes";

export default function BulletinsPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const etablissementId = user?.etablissement_courant;

  // Toutes les classes et toutes les matières de l'établissement (jusqu'à 5000), pas seulement les 200 premières
  const { data: classes, loading: chargementClasses } = useFetch(
    () => classesApi.list({ etablissement: etablissementId, page_size: 5000 }), [etablissementId],
  );
  const { data: matieres } = useFetch(
    () => matieresApi.list({ etablissement: etablissementId, page_size: 5000 }), [etablissementId],
  );

  const [anneeChoisie, setAnneeChoisie] = useState("");
  const [rechercheClasse, setRechercheClasse] = useState("");
  const [rechercheMatiere, setRechercheMatiere] = useState("");
  const [classeId, setClasseId] = useState("");
  const [periodeId, setPeriodeId] = useState("");
  const [matiereId, setMatiereId] = useState("");
  const [onglet, setOnglet] = useState("notes");
  const isAdmin = ["admin", "superadmin"].includes(user?.role);
  const [calculating, setCalculating] = useState(false);
  const [bulletins, setBulletins] = useState([]);
  const [chargementBulletins, setChargementBulletins] = useState(false);

  const toutesClasses = useMemo(() => classes?.results || [], [classes]);
  // Années scolaires présentes dans les classes ; l'année courante est choisie par défaut
  const annees = useMemo(() => {
    const vues = new Map();
    toutesClasses.forEach((c) => {
      if (!vues.has(c.annee_scolaire)) vues.set(c.annee_scolaire, { id: c.annee_scolaire, libelle: c.annee_scolaire_libelle, courante: c.annee_scolaire_courante });
    });
    return [...vues.values()].sort((a, b) => (b.courante - a.courante) || String(b.libelle).localeCompare(String(a.libelle)));
  }, [toutesClasses]);
  const annee = anneeChoisie || (annees[0] ? String(annees[0].id) : "");
  const classesAnnee = toutesClasses.filter((c) => String(c.annee_scolaire) === annee);
  const filtreClasse = rechercheClasse.trim().toLowerCase();
  const classesVisibles = classesAnnee.filter((c) => !filtreClasse || `${c.nom} ${c.niveau_nom || ""} ${c.serie_nom || ""}`.toLowerCase().includes(filtreClasse));
  // Classes regroupées par niveau (6e, 5e, ... Terminale), dans l'ordre renvoyé par l'API
  const groupes = [];
  classesVisibles.forEach((c) => {
    const nom = c.niveau_nom || "Autres classes";
    const groupe = groupes.find((g) => g.nom === nom);
    if (groupe) groupe.classes.push(c);
    else groupes.push({ nom, classes: [c] });
  });

  const selectedClass = toutesClasses.find((item) => String(item.id) === String(classeId));
  const { data: periodes } = useFetch(
    () => (selectedClass ? periodesApi.list({ annee_scolaire: selectedClass.annee_scolaire }) : Promise.resolve({ results: [] })),
    [selectedClass?.annee_scolaire],
  );
  const listePeriodes = useMemo(() => periodes?.results || [], [periodes]);
  // La période en cours est sélectionnée automatiquement
  useEffect(() => {
    if (!periodeId && listePeriodes.length) {
      const courante = listePeriodes.find((p) => p.est_courante) || listePeriodes[0];
      setPeriodeId(String(courante.id));
    }
  }, [listePeriodes, periodeId]);

  const listeMatieres = matieres?.results || [];
  const filtreMatiere = rechercheMatiere.trim().toLowerCase();
  const matieresVisibles = listeMatieres.filter((m) => !filtreMatiere || `${m.nom} ${m.code || ""}`.toLowerCase().includes(filtreMatiere));
  const matiereChoisie = listeMatieres.find((m) => String(m.id) === String(matiereId));
  const periodeChoisie = listePeriodes.find((p) => String(p.id) === String(periodeId));

  const choisirClasse = (id) => {
    setClasseId(String(id));
    const nouvelle = toutesClasses.find((c) => String(c.id) === String(id));
    if (!nouvelle || nouvelle.annee_scolaire !== selectedClass?.annee_scolaire) setPeriodeId("");
  };

  useEffect(() => {
    if (!(classeId && periodeId)) {
      setBulletins([]);
      return;
    }
    setChargementBulletins(true);
    bulletinsApi.list({ inscription__classe: classeId, periode: periodeId, page_size: 5000 })
      .then((r) => setBulletins(r.results || []))
      .catch(() => setBulletins([]))
      .finally(() => setChargementBulletins(false));
  }, [classeId, periodeId]);

  const handleCalculer = async () => {
    if (!classeId || !periodeId) {
      notify("Sélectionnez une classe et une période.", "error");
      return;
    }
    setCalculating(true);
    try {
      const res = await bulletinsApi.calculer(classeId, periodeId);
      setBulletins(res.bulletins || []);
      notify(res.detail, "success");
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setCalculating(false);
    }
  };

  return (
    <div>
      <PageHeader title="Notes & Bulletins" subtitle="Interrogations, devoirs et compositions : saisie des notes, moyennes et bulletins" />

      {/* 1. Classe : toutes les classes de l'année, regroupées par niveau, avec leur effectif */}
      <div className="card mb-4 p-5">
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-semibold text-slate-700">
            1. Classe
            <span className="ml-2 font-normal text-slate-400">
              ({classesAnnee.length} classe(s){classesVisibles.length !== classesAnnee.length ? ` · ${classesVisibles.length} affichée(s)` : ""})
            </span>
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            {annees.length > 1 && (
              <select className="input sm:w-44" value={annee} onChange={(e) => { setAnneeChoisie(e.target.value); setClasseId(""); setPeriodeId(""); }}>
                {annees.map((a) => <option key={a.id} value={a.id}>{a.libelle}{a.courante ? " (en cours)" : ""}</option>)}
              </select>
            )}
            <label className="relative block sm:w-64">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="input pl-9" placeholder="Rechercher une classe…" value={rechercheClasse} onChange={(e) => setRechercheClasse(e.target.value)} />
            </label>
          </div>
        </div>
        {chargementClasses && !toutesClasses.length ? (
          <p className="flex items-center gap-2 py-4 text-sm text-slate-400"><Loader2 size={15} className="animate-spin" /> Chargement des classes...</p>
        ) : groupes.length === 0 ? (
          <p className="py-4 text-sm text-slate-400">{classesAnnee.length ? "Aucune classe ne correspond à la recherche." : "Aucune classe enregistrée pour cette année scolaire."}</p>
        ) : (
          <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {groupes.map((g) => (
              <div key={g.nom}>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">{g.nom}</p>
                <div className="flex flex-wrap gap-2">
                  {g.classes.map((c) => {
                    const choisie = String(c.id) === String(classeId);
                    return (
                      <button
                        key={c.id}
                        onClick={() => choisirClasse(c.id)}
                        className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                          choisie ? "border-brand-600 bg-brand-600 text-white shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50"
                        }`}
                      >
                        {choisie && <Check size={14} />} {c.nom}
                        <span className={`flex items-center gap-0.5 text-xs font-normal ${choisie ? "text-white/80" : "text-slate-400"}`}>
                          <Users size={11} /> {c.effectif_actuel ?? 0}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Période et 3. Matière */}
      <div className="card mb-6 grid grid-cols-1 gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div>
          <p className="mb-2 text-sm font-semibold text-slate-700">2. Période</p>
          {!selectedClass ? (
            <p className="text-sm text-slate-400">Choisissez d'abord une classe.</p>
          ) : listePeriodes.length === 0 ? (
            <p className="text-sm text-slate-400">Aucune période pour cette année : créez-les dans « Années & Périodes ».</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {listePeriodes.map((p) => {
                const choisie = String(p.id) === String(periodeId);
                return (
                  <button key={p.id} onClick={() => setPeriodeId(String(p.id))}
                    className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${choisie ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                    {p.libelle}{p.est_courante ? " •" : ""}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-slate-700">
              3. Matière <span className="font-normal text-slate-400">({listeMatieres.length})</span>
            </p>
            {listeMatieres.length > 8 && (
              <label className="relative block w-48">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input className="input py-1.5 pl-8 text-xs" placeholder="Rechercher…" value={rechercheMatiere} onChange={(e) => setRechercheMatiere(e.target.value)} />
              </label>
            )}
          </div>
          {listeMatieres.length === 0 ? (
            <p className="text-sm text-slate-400">Aucune matière enregistrée : ajoutez-les dans « Classes & Niveaux ».</p>
          ) : (
            <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto pr-1">
              {matieresVisibles.map((m) => {
                const choisie = String(m.id) === String(matiereId);
                return (
                  <button key={m.id} onClick={() => setMatiereId(String(m.id))}
                    className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${choisie ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                    {m.nom}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {selectedClass && (
          <p className="rounded-xl bg-slate-50 px-4 py-2.5 text-sm text-slate-600 lg:col-span-2">
            Sélection : <strong className="text-slate-800">{selectedClass.nom}</strong> ({selectedClass.effectif_actuel ?? 0} élève(s))
            {periodeChoisie && <> · <strong className="text-slate-800">{periodeChoisie.libelle}</strong></>}
            {matiereChoisie && <> · <strong className="text-slate-800">{matiereChoisie.nom}</strong></>}
          </p>
        )}
      </div>

      <div className="mb-4 inline-flex rounded-xl bg-slate-100 p-1">
        {[
          { key: "notes", label: "Carnet de notes", icon: BookOpenCheck },
          { key: "bulletins", label: "Bulletins", icon: FileText },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setOnglet(key)}
            className={`flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-semibold transition-all ${
              onglet === key ? "bg-white text-brand-600 shadow-sm" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {onglet === "notes" && (
        <div className="card p-5">
          {classeId && matiereId && periodeId ? (
            <CarnetNotes
              classeId={classeId}
              periodeId={periodeId}
              matiereId={matiereId}
              etablissementId={etablissementId}
              isAdmin={isAdmin}
            />
          ) : (
            <p className="py-8 text-center text-sm text-slate-400">
              Choisissez une classe, une période et une matière pour ouvrir le carnet de notes.
            </p>
          )}
        </div>
      )}

      {onglet === "bulletins" && !(classeId && periodeId) && (
        <div className="card p-5">
          <p className="py-8 text-center text-sm text-slate-400">Choisissez une classe et une période pour voir les bulletins.</p>
        </div>
      )}

      {onglet === "bulletins" && classeId && periodeId && (
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-700">Bulletins de la classe</p>
            {isAdmin && (
              <button onClick={handleCalculer} disabled={calculating} className="btn-secondary">
                {calculating ? <Loader2 size={16} className="animate-spin" /> : <Calculator size={16} />}
                Calculer moyennes & rangs
              </button>
            )}
          </div>
          <DataTable
            rows={bulletins}
            columns={[
              { key: "eleve_nom", header: "Élève" },
              { key: "moyenne_generale", header: "Moyenne générale" },
              { key: "rang", header: "Rang", render: (r) => (r.rang ? `${r.rang}/${r.effectif_classe}` : "—") },
              { key: "mention", header: "Mention" },
              {
                key: "pdf", header: "",
                render: (r) => (
                  <div className="flex items-center justify-end gap-3">
                    <button
                      onClick={() => downloadAuthFile(bulletinsApi.pdfPath(r.id), `bulletin_${r.eleve_nom}.pdf`)}
                      className="flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline"
                    >
                      <Download size={14} /> PDF (A4)
                    </button>
                    <button
                      onClick={() => downloadAuthFile(bulletinsApi.pdfPathA5(r.id), `bulletin_${r.eleve_nom}_A5.pdf`)}
                      className="flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline"
                    >
                      <Download size={14} /> PDF (A5)
                    </button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
