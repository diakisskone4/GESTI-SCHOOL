import { useMemo, useState } from "react";
import { Banknote, CheckCircle2, Download, Loader2, Plus, Search, Users } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import DataTable from "../../components/ui/DataTable";
import Modal from "../../components/ui/Modal";
import StatCard from "../../components/ui/StatCard";
import { useFetch } from "../../hooks/useFetch";
import { useToast, extractErrorMessage } from "../../context/ToastContext";
import { bulletinsPaieApi, employesApi, dashboardPaieApi } from "../../api/endpoints";
import { downloadAuthFile } from "../../utils/download";

const fmt = (n) => `${Number(n || 0).toLocaleString("fr-FR")} FCFA`;
const now = new Date();
const LISTE_COMPLETE = 5000; // tous les employés / bulletins en une fois

const TYPES_EMPLOYE = [
  { code: "", libelle: "Tous" },
  { code: "enseignant", libelle: "Enseignants" },
  { code: "administratif", libelle: "Administratifs" },
  { code: "surveillant", libelle: "Surveillants" },
  { code: "technique", libelle: "Personnel technique" },
  { code: "autre", libelle: "Autres" },
];

export default function PaiePage() {
  const { notify } = useToast();
  const [mois, setMois] = useState(now.getMonth() + 1);
  const [annee, setAnnee] = useState(now.getFullYear());

  // Tous les bulletins du mois et tous les employés actifs (et non seulement les 25 premiers)
  const { data: bulletins, loading, reload } = useFetch(() => bulletinsPaieApi.list({ mois, annee, page_size: LISTE_COMPLETE }), [mois, annee]);
  const { data: dashboard, reload: reloadDashboard } = useFetch(() => dashboardPaieApi.get({ mois, annee }), [mois, annee]);
  const { data: employesData, loading: chargementEmployes } = useFetch(
    () => employesApi.list({ actif: true, page_size: LISTE_COMPLETE }),
    []
  );
  const employes = useMemo(() => employesData?.results || [], [employesData]);
  const dejaPayes = useMemo(() => new Set((bulletins?.results || []).map((b) => String(b.employe))), [bulletins]);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ employe: "", salaire_base: "" });
  const [saving, setSaving] = useState(false);
  const [recherche, setRecherche] = useState("");
  const [type, setType] = useState("");

  const parType = (code) => employes.filter((e) => !code || e.type_employe === code).length;
  const affiches = employes.filter(
    (e) => (!type || e.type_employe === type)
      && `${e.nom} ${e.prenom} ${e.matricule} ${e.specialite || ""}`.toLowerCase().includes(recherche.trim().toLowerCase())
  );
  const choisi = employes.find((e) => String(e.id) === String(form.employe));

  const ouvrir = () => {
    setForm({ employe: "", salaire_base: "" });
    setRecherche("");
    setType("");
    setModalOpen(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await bulletinsPaieApi.create({ ...form, mois, annee });
      notify("Bulletin de paie généré.", "success");
      setModalOpen(false);
      reload();
      reloadDashboard();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Gestion de la paie"
        subtitle="Salaires, primes, retenues et bulletins de paie"
        actions={
          <button onClick={ouvrir} className="btn-primary">
            <Plus size={16} /> Nouveau bulletin
          </button>
        }
      />

      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Mois</label>
          <select className="input w-32" value={mois} onChange={(e) => setMois(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m.toString().padStart(2, "0")}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Année</label>
          <input type="number" className="input w-28" value={annee} onChange={(e) => setAnnee(Number(e.target.value))} />
        </div>
        <p className="ml-auto text-xs text-slate-500">
          <strong className="tabular-nums text-slate-700">{bulletins?.count ?? 0}</strong> bulletin(s) ce mois-ci pour{" "}
          <strong className="tabular-nums text-slate-700">{employes.length}</strong> employé(s) actif(s)
        </p>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard icon={Users} tone="brand" label="Employés payés" value={dashboard?.nb_employes_payes ?? "…"} />
        <StatCard icon={Banknote} tone="emerald" label="Masse salariale nette" value={fmt(dashboard?.masse_salariale_nette)} />
        <StatCard icon={Banknote} tone="sky" label="Masse salariale brute" value={fmt(dashboard?.masse_salariale_brute)} />
      </div>

      <DataTable
        loading={loading}
        rows={bulletins?.results || []}
        columns={[
          { key: "employe_nom", header: "Employé" },
          { key: "salaire_brut", header: "Salaire brut", render: (r) => fmt(r.salaire_brut) },
          { key: "total_retenues", header: "Retenues", render: (r) => fmt(r.total_retenues) },
          { key: "net_a_payer", header: "Net à payer", render: (r) => <span className="font-semibold text-slate-800">{fmt(r.net_a_payer)}</span> },
          { key: "statut", header: "Statut" },
          {
            key: "pdf", header: "",
            render: (r) => (
              <button
                onClick={() => downloadAuthFile(bulletinsPaieApi.pdfPath(r.id), `paie_${r.employe_nom}.pdf`)}
                className="flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline"
              >
                <Download size={14} /> PDF
              </button>
            ),
          },
        ]}
      />

      <Modal
        open={modalOpen} onClose={() => setModalOpen(false)} title="Nouveau bulletin de paie" width="max-w-2xl"
        footer={<>
          <button className="btn-secondary" onClick={() => setModalOpen(false)}>Annuler</button>
          <button className="btn-primary" disabled={saving || !form.employe} form="paie-form">
            {saving && <Loader2 size={16} className="animate-spin" />} Générer
          </button>
        </>}
      >
        <form id="paie-form" onSubmit={handleCreate} className="space-y-4">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="label mb-0">
                Employé <span className="font-normal text-slate-400">({employes.length} employé(s) actif(s))</span>
              </label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher un employé..." className="input w-52 py-1 pl-9 text-xs" />
              </div>
            </div>
            {/* Un bouton par catégorie de personnel, avec son effectif */}
            <div className="mb-2 flex flex-wrap gap-1.5">
              {TYPES_EMPLOYE.filter((t) => !t.code || parType(t.code) > 0).map((t) => (
                <button
                  key={t.code || "tous"}
                  type="button"
                  aria-pressed={type === t.code}
                  onClick={() => setType(t.code)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    type === t.code ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-brand-50"
                  }`}
                >
                  {t.libelle} <span className={type === t.code ? "text-white/80" : "text-slate-400"}>({parType(t.code)})</span>
                </button>
              ))}
            </div>
            {chargementEmployes && !employesData ? (
              <div className="flex justify-center py-6"><Loader2 className="animate-spin text-brand-600" size={22} /></div>
            ) : affiches.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500">Aucun employé.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200" role="radiogroup" aria-label="Employé">
                {affiches.map((emp) => {
                  const actif = String(form.employe) === String(emp.id);
                  const paye = dejaPayes.has(String(emp.id));
                  return (
                    <button
                      key={emp.id}
                      type="button"
                      role="radio"
                      aria-checked={actif}
                      disabled={paye}
                      title={paye ? "Un bulletin existe déjà pour ce mois" : ""}
                      onClick={() => setForm({ ...form, employe: emp.id })}
                      className={`flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-sm last:border-b-0 ${
                        paye ? "cursor-not-allowed bg-slate-50 text-slate-400" : actif ? "bg-brand-50 font-semibold text-brand-700" : "hover:bg-slate-50"
                      }`}
                    >
                      <span>
                        <span translate="no">{emp.nom_complet}</span>
                        {emp.specialite && <span className="ml-2 text-xs font-normal text-slate-400">{emp.specialite}</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        {paye && (
                          <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            <CheckCircle2 size={11} /> Déjà généré
                          </span>
                        )}
                        <span className="font-mono text-[11px] text-slate-400" translate="no">{emp.matricule}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {choisi && <p className="mt-1.5 text-xs text-brand-700">Sélectionné : <strong translate="no">{choisi.nom_complet}</strong></p>}
          </div>
          <div>
            <label className="label">Salaire de base (FCFA)</label>
            <input required type="number" min="0" className="input" value={form.salaire_base} onChange={(e) => setForm({ ...form, salaire_base: e.target.value })} />
          </div>
          <p className="text-xs text-slate-400">
            Période : {mois.toString().padStart(2, "0")}/{annee}. Ajoutez ensuite primes/retenues via le module dédié pour un calcul détaillé.
          </p>
        </form>
      </Modal>
    </div>
  );
}
