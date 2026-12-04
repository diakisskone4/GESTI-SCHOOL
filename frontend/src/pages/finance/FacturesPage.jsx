import { useEffect, useMemo, useRef, useState } from "react";
import { CreditCard, Download, FileText, ListChecks, Loader2, Plus, Receipt, Search, Users, Wallet, X } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import DataTable from "../../components/ui/DataTable";
import Modal from "../../components/ui/Modal";
import Pagination from "../../components/ui/Pagination";
import StatCard from "../../components/ui/StatCard";
import { useFetch } from "../../hooks/useFetch";
import { useAuth } from "../../context/AuthContext";
import { useToast, extractErrorMessage } from "../../context/ToastContext";
import { facturesApi, paiementsApi, typesFraisApi, dashboardFinancierApi } from "../../api/endpoints";
import { downloadAuthFile } from "../../utils/download";

const fmt = (n) => `${Number(n || 0).toLocaleString("fr-FR")} FCFA`;

const STATUT_LABELS = { payee: "Payée", partielle: "Partielle", impayee: "Impayée", annulee: "Annulée" };

const STATUT_STYLES = {
  payee: "bg-emerald-50 text-emerald-600",
  partielle: "bg-amber-50 text-amber-600",
  impayee: "bg-rose-50 text-rose-600",
  annulee: "bg-slate-100 text-slate-500",
};

const FORMULAIRE_VIDE = { type_frais: "", montant_du: "", montant_remise: "", date_echeance: "", libelle: "" };

/** Boutons de classe (effectif entre parenthèses) : un clic choisit la classe. */
function BoutonsClasses({ classes, choisie, onChoisir }) {
  return (
    <div className="flex flex-wrap gap-2">
      {classes.map((c) => {
        const actif = String(choisie) === String(c.id);
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={actif}
            onClick={() => onChoisir(c)}
            className={`rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors ${
              actif ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-brand-400 hover:bg-brand-50"
            }`}
          >
            <span translate="no">{c.nom}</span>{" "}
            <span className={`text-xs font-normal ${actif ? "text-white/80" : "text-slate-400"}`}>({c.effectif})</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Nouvelle facture : choix de la classe, puis d'un ou plusieurs élèves dans la liste complète de la classe.
 * La même facture est créée pour chaque élève coché.
 */
function NouvelleFactureModal({ open, onClose, classes, depart, typesFrais, etablissementId, onTypeCree, onCree }) {
  const { notify } = useToast();
  const [classe, setClasse] = useState(null);
  const [eleves, setEleves] = useState(null);
  const [choisis, setChoisis] = useState(new Set());
  const [recherche, setRecherche] = useState("");
  const [form, setForm] = useState(FORMULAIRE_VIDE);
  const [saving, setSaving] = useState(false);
  const [newTypeOpen, setNewTypeOpen] = useState(false);
  const [newTypeNom, setNewTypeNom] = useState("");
  const [savingType, setSavingType] = useState(false);

  // Ouverture : classe et élèves éventuellement choisis depuis la liste de la classe
  useEffect(() => {
    if (!open) return;
    setForm(FORMULAIRE_VIDE);
    setRecherche("");
    setClasse(depart?.classe || null);
    setChoisis(new Set(depart?.inscriptions || []));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !classe) return;
    let annule = false;
    setEleves(null);
    facturesApi
      .elevesClasse(classe.id)
      .then((d) => !annule && setEleves(d.eleves))
      .catch((err) => notify(extractErrorMessage(err), "error"));
    return () => { annule = true; };
  }, [open, classe?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const affiches = (eleves || []).filter((el) =>
    `${el.nom} ${el.prenom} ${el.matricule}`.toLowerCase().includes(recherche.trim().toLowerCase())
  );
  const basculer = (inscription) =>
    setChoisis((prec) => {
      const suivant = new Set(prec);
      if (suivant.has(inscription)) suivant.delete(inscription);
      else suivant.add(inscription);
      return suivant;
    });
  const toutAffiche = affiches.length > 0 && affiches.every((el) => choisis.has(el.inscription));
  const basculerTout = () =>
    setChoisis((prec) => {
      const suivant = new Set(prec);
      affiches.forEach((el) => (toutAffiche ? suivant.delete(el.inscription) : suivant.add(el.inscription)));
      return suivant;
    });

  const creerType = async () => {
    if (!newTypeNom.trim()) return;
    setSavingType(true);
    try {
      const cree = await typesFraisApi.create({ nom: newTypeNom.trim(), etablissement: etablissementId, periodicite: "trimestriel", obligatoire: true });
      notify("Type de frais créé.", "success");
      setNewTypeNom("");
      setNewTypeOpen(false);
      await onTypeCree();
      setForm((f) => ({ ...f, type_frais: cree.id }));
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSavingType(false);
    }
  };

  const envoyer = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const r = await facturesApi.parClasse({ ...form, classe: classe.id, inscriptions: [...choisis] });
      notify(`${r.creees} facture(s) créée(s).`, "success");
      onCree();
      onClose();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open} onClose={onClose} title="Nouvelle facture de frais" width="max-w-2xl"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Annuler</button>
        <button className="btn-primary" disabled={saving || choisis.size === 0} form="facture-form">
          {saving && <Loader2 size={16} className="animate-spin" />}
          Créer {choisis.size > 1 ? `${choisis.size} factures` : "la facture"}
        </button>
      </>}
    >
      <form id="facture-form" onSubmit={envoyer} className="space-y-4">
        <div>
          <label className="label">Classe</label>
          <BoutonsClasses classes={classes} choisie={classe?.id} onChoisir={(c) => { setClasse(c); setChoisis(new Set()); setRecherche(""); }} />
        </div>

        {classe && (
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="label mb-0">
                Élèves {eleves && <span className="font-normal text-slate-400">({eleves.length} élève(s) dans la classe · {choisis.size} sélectionné(s))</span>}
              </label>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher un élève..." className="input w-44 py-1 pl-9 text-xs" />
                </div>
                <button type="button" onClick={basculerTout} disabled={!eleves?.length} className="btn-secondary py-1 text-xs">
                  {toutAffiche ? "Tout désélectionner" : "Tout sélectionner"}
                </button>
              </div>
            </div>
            {!eleves ? (
              <div className="flex justify-center py-6"><Loader2 className="animate-spin text-brand-600" size={22} /></div>
            ) : eleves.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500">Aucun élève inscrit dans cette classe.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200">
                {affiches.map((el) => (
                  <label
                    key={el.inscription}
                    className={`flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-b-0 ${choisis.has(el.inscription) ? "bg-brand-50" : "hover:bg-slate-50"}`}
                  >
                    <input type="checkbox" checked={choisis.has(el.inscription)} onChange={() => basculer(el.inscription)} />
                    <span className="flex-1 font-medium text-slate-800" translate="no">{el.nom} {el.prenom}</span>
                    {el.boursier && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">Boursier</span>}
                    {el.reste > 0 && <span className="text-[11px] font-semibold text-rose-600">Reste {fmt(el.reste)}</span>}
                    <span className="font-mono text-[11px] text-slate-400" translate="no">{el.matricule}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="label mb-0">Type de frais</label>
            <button type="button" className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => setNewTypeOpen((v) => !v)}>
              {newTypeOpen ? "Annuler" : "+ Nouveau type"}
            </button>
          </div>
          {newTypeOpen && (
            <div className="mb-2 flex items-center gap-2">
              <input className="input" placeholder="Ex: Scolarité, Cantine, Transport..." value={newTypeNom} onChange={(e) => setNewTypeNom(e.target.value)} />
              <button type="button" className="btn-secondary" disabled={savingType} onClick={creerType}>Ajouter</button>
              <button type="button" className="text-slate-400" onClick={() => setNewTypeOpen(false)}><X size={16} /></button>
            </div>
          )}
          <select required className="input" value={form.type_frais} onChange={(e) => setForm({ ...form, type_frais: e.target.value })}>
            <option value="">Sélectionner...</option>
            {typesFrais.map((t) => <option key={t.id} value={t.id}>{t.nom}</option>)}
          </select>
          {typesFrais.length === 0 && !newTypeOpen && (
            <p className="mt-1 text-xs text-slate-400">Aucun type de frais configuré. Cliquez sur « + Nouveau type » pour en créer un.</p>
          )}
        </div>
        <div>
          <label className="label">Libellé (optionnel)</label>
          <input className="input" value={form.libelle} onChange={(e) => setForm({ ...form, libelle: e.target.value })} placeholder="Ex: Scolarité Trimestre 1" />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="label">Montant dû (FCFA)</label>
            <input required type="number" min="0" className="input" value={form.montant_du} onChange={(e) => setForm({ ...form, montant_du: e.target.value })} />
          </div>
          <div>
            <label className="label">Remise (FCFA)</label>
            <input type="number" min="0" className="input" value={form.montant_remise} onChange={(e) => setForm({ ...form, montant_remise: e.target.value })} placeholder="0" />
          </div>
          <div>
            <label className="label">Date d'échéance</label>
            <input required type="date" className="input" value={form.date_echeance} onChange={(e) => setForm({ ...form, date_echeance: e.target.value })} />
          </div>
        </div>
      </form>
    </Modal>
  );
}

/** Liste complète d'une classe : chaque élève et ce qu'il lui reste à payer. */
function ListeClasse({ classe, onFermer, onFacturer, onVoirFactures, ref }) {
  const { notify } = useToast();
  const [donnees, setDonnees] = useState(null);
  const [recherche, setRecherche] = useState("");
  const [choisis, setChoisis] = useState(new Set());

  useEffect(() => {
    let annule = false;
    facturesApi.elevesClasse(classe.id).then((d) => !annule && setDonnees(d)).catch((err) => notify(extractErrorMessage(err), "error"));
    return () => { annule = true; };
  }, [classe.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const eleves = donnees?.eleves || [];
  const affiches = eleves.filter((el) => `${el.nom} ${el.prenom} ${el.matricule}`.toLowerCase().includes(recherche.trim().toLowerCase()));
  const reste = eleves.reduce((s, el) => s + el.reste, 0);
  const aJour = eleves.filter((el) => el.reste <= 0).length;
  const basculer = (id) => setChoisis((prec) => { const s = new Set(prec); if (s.has(id)) s.delete(id); else s.add(id); return s; });

  return (
    <section ref={ref} className="card mb-6 scroll-mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Classe <span translate="no">{classe.nom}</span></h2>
          <p className="text-xs text-slate-500">{classe.annee_scolaire}</p>
        </div>
        <button onClick={onFermer} className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Fermer la liste"><X size={18} /></button>
      </div>
      {!donnees ? (
        <div className="flex justify-center p-12"><Loader2 className="animate-spin text-brand-600" size={28} /></div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-sm">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 font-semibold text-brand-700">
              <Users size={15} /> <span className="tabular-nums">{eleves.length}</span> élève(s) dans la classe
            </span>
            <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700"><span className="tabular-nums">{aJour}</span> à jour</span>
            <span className="rounded-full bg-rose-50 px-3 py-1 font-semibold text-rose-700">Reste à recouvrer : {fmt(reste)}</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher un élève..." className="input w-52 py-1.5 pl-9 text-xs" />
              </div>
              <button onClick={() => onVoirFactures(classe)} className="btn-secondary py-1.5 text-xs"><FileText size={14} /> Voir les factures</button>
              <button onClick={() => onFacturer(classe, choisis.size ? [...choisis] : eleves.map((el) => el.inscription))} disabled={!eleves.length} className="btn-primary py-1.5 text-xs">
                <Plus size={14} /> {choisis.size ? `Facturer ${choisis.size} élève(s)` : "Facturer toute la classe"}
              </button>
            </div>
          </div>
          {eleves.length === 0 ? (
            <p className="px-5 pb-8 pt-4 text-center text-sm text-slate-500">Aucun élève inscrit dans cette classe.</p>
          ) : (
            <div className="max-h-[60vh] overflow-auto border-t border-slate-100">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="w-10 px-4 py-2">
                      <input
                        type="checkbox" aria-label="Tout sélectionner"
                        checked={affiches.length > 0 && affiches.every((el) => choisis.has(el.inscription))}
                        onChange={(e) => setChoisis(e.target.checked ? new Set(affiches.map((el) => el.inscription)) : new Set())}
                      />
                    </th>
                    <th className="px-2 py-2">N°</th>
                    <th className="px-2 py-2">Élève</th>
                    <th className="px-2 py-2">Factures non soldées</th>
                    <th className="px-2 py-2">Reste à payer</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {affiches.map((el) => (
                    <tr key={el.inscription} className={`border-t border-slate-100 ${choisis.has(el.inscription) ? "bg-brand-50/60" : ""}`}>
                      <td className="px-4 py-2"><input type="checkbox" checked={choisis.has(el.inscription)} onChange={() => basculer(el.inscription)} aria-label="Sélectionner" /></td>
                      <td className="px-2 py-2 text-xs tabular-nums text-slate-400">{eleves.indexOf(el) + 1}</td>
                      <td className="px-2 py-2" translate="no">
                        <div className="font-semibold text-slate-900">{el.nom} {el.prenom}</div>
                        <div className="font-mono text-[11px] text-slate-400">{el.matricule}</div>
                      </td>
                      <td className="px-2 py-2 tabular-nums">{el.factures_ouvertes}</td>
                      <td className={`px-2 py-2 font-semibold tabular-nums ${el.reste > 0 ? "text-rose-600" : "text-emerald-600"}`}>
                        {el.reste > 0 ? fmt(el.reste) : "À jour"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <button onClick={() => onFacturer(classe, [el.inscription])} className="text-xs font-semibold text-brand-600 hover:underline">Facturer</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default function FacturesPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const etablissementId = user?.etablissement_courant;

  // Factures : filtre par classe, recherche et pagination côté serveur (toutes les factures sont accessibles)
  const [filtreClasse, setFiltreClasse] = useState("");
  const [filtreStatut, setFiltreStatut] = useState("");
  const [saisie, setSaisie] = useState("");
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(1);
  const [taille, setTaille] = useState(25);
  useEffect(() => {
    const t = setTimeout(() => { setRecherche(saisie.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [saisie]);
  const { data: factures, loading, reload } = useFetch(
    () => facturesApi.list({
      inscription__classe: filtreClasse || undefined, statut: filtreStatut || undefined,
      search: recherche || undefined, page, page_size: taille,
    }),
    [filtreClasse, filtreStatut, recherche, page, taille]
  );
  const { data: finance, reload: reloadFinance } = useFetch(() => dashboardFinancierApi.get({ etablissement: etablissementId }), [etablissementId]);
  const { data: typesFraisData, reload: reloadTypesFrais } = useFetch(() => typesFraisApi.list({ etablissement: etablissementId }), [etablissementId]);
  const typesFrais = typesFraisData?.results || [];
  const { data: resume, loading: chargementClasses, reload: reloadClasses } = useFetch(() => facturesApi.classes(), [etablissementId]);
  const classes = useMemo(() => resume?.classes || [], [resume]);

  const [classeOuverte, setClasseOuverte] = useState(null);
  const zoneClasse = useRef(null);
  useEffect(() => {
    if (classeOuverte) zoneClasse.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [classeOuverte?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [nouvelle, setNouvelle] = useState(null); // { classe, inscriptions } ou {} : fenêtre « Nouvelle facture »
  const [payModal, setPayModal] = useState(null);
  const [payForm, setPayForm] = useState({ montant: "", mode_paiement: "especes" });
  const [paying, setPaying] = useState(false);
  const zoneFactures = useRef(null);

  const toutRecharger = () => { reload(); reloadFinance(); reloadClasses(); setClasseOuverte((c) => (c ? { ...c } : c)); };

  const voirFactures = (classe) => {
    setFiltreClasse(String(classe.id));
    setPage(1);
    setTimeout(() => zoneFactures.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const handlePay = async (e) => {
    e.preventDefault();
    setPaying(true);
    try {
      const paiement = await paiementsApi.create({
        facture: payModal.id, montant: payForm.montant, mode_paiement: payForm.mode_paiement,
      });
      notify("Paiement enregistré.", "success");
      await downloadAuthFile(paiementsApi.recuPath(paiement.id), `recu_${paiement.numero_recu || paiement.id}.pdf`);
      setPayModal(null);
      toutRecharger();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setPaying(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Facturation & frais scolaires"
        subtitle="Frais de scolarité, factures et paiements"
        actions={
          <button onClick={() => setNouvelle({})} className="btn-primary">
            <Plus size={16} /> Nouvelle facture
          </button>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard icon={Wallet} tone="emerald" label="Total encaissé" value={fmt(finance?.total_encaisse)} />
        <StatCard icon={CreditCard} tone="rose" label="Total impayé" value={fmt(finance?.total_impaye)} />
        <StatCard icon={Wallet} tone="brand" label="Nombre de factures" value={finance?.nb_factures ?? "…"} />
      </div>

      {/* Un bouton par classe : effectif complet, factures non soldées et reste à recouvrer */}
      <section className="mb-6 space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Factures par classe</h2>
        {chargementClasses && !resume ? (
          <div className="flex justify-center p-8"><Loader2 className="animate-spin text-brand-600" size={26} /></div>
        ) : classes.length === 0 ? (
          <div className="card p-8 text-center text-sm text-slate-500">Aucune classe.</div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {classes.map((c) => {
              const ouverte = classeOuverte?.id === c.id;
              return (
                <button
                  key={c.id}
                  onClick={() => setClasseOuverte(ouverte ? null : c)}
                  aria-pressed={ouverte}
                  title={`Ouvrir la liste complète de la classe ${c.nom} (${c.effectif} élève(s))`}
                  className={`card flex flex-col p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${ouverte ? "ring-2 ring-brand-500" : ""}`}
                >
                  <p className="line-clamp-2 font-bold leading-tight text-slate-900" translate="no">{c.nom}</p>
                  <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                    <Users size={12} /> <span className="tabular-nums font-semibold text-slate-700">{c.effectif}</span> élève(s)
                  </p>
                  <p className={`mb-3 mt-1.5 text-[11px] font-semibold ${c.reste > 0 ? "text-rose-600" : "text-emerald-600"}`}>
                    {c.reste > 0 ? `Reste ${fmt(c.reste)}` : "Tout est réglé"}
                  </p>
                  <span className={`mt-auto flex w-full items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-[11px] font-semibold ${ouverte ? "bg-brand-600 text-white" : "bg-brand-50 text-brand-700"}`}>
                    <ListChecks size={14} /> {ouverte ? "Liste ouverte" : "Liste complète"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {classeOuverte && (
        <ListeClasse
          ref={zoneClasse}
          key={`${classeOuverte.id}-${factures?.count ?? ""}`}
          classe={classeOuverte}
          onFermer={() => setClasseOuverte(null)}
          onFacturer={(classe, inscriptions) => setNouvelle({ classe, inscriptions })}
          onVoirFactures={voirFactures}
        />
      )}

      {/* Toutes les factures */}
      <section ref={zoneFactures} className="scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Factures</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={saisie} onChange={(e) => setSaisie(e.target.value)} placeholder="Rechercher par nom ou matricule..." className="input w-60 py-1.5 pl-9 text-sm" />
            </div>
            <select className="input w-44 py-1.5 text-sm" value={filtreClasse} onChange={(e) => { setFiltreClasse(e.target.value); setPage(1); }}>
              <option value="">Toutes les classes</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
            </select>
            <select className="input w-40 py-1.5 text-sm" value={filtreStatut} onChange={(e) => { setFiltreStatut(e.target.value); setPage(1); }}>
              <option value="">Tous les statuts</option>
              <option value="impayee">Impayées</option>
              <option value="partielle">Partielles</option>
              <option value="payee">Payées</option>
              <option value="annulee">Annulées</option>
            </select>
          </div>
        </div>
        <DataTable
          loading={loading}
          rows={factures?.results || []}
          empty="Aucune facture."
          columns={[
            { key: "eleve_nom", header: "Élève" },
            { key: "classe_nom", header: "Classe", render: (r) => r.classe_nom || "—" },
            { key: "libelle", header: "Motif", render: (r) => r.libelle || "—" },
            { key: "montant_net", header: "Montant dû", render: (r) => fmt(r.montant_net) },
            { key: "montant_paye", header: "Payé", render: (r) => fmt(r.montant_paye) },
            { key: "solde", header: "Solde", render: (r) => fmt(r.solde) },
            {
              key: "statut", header: "Statut",
              render: (r) => <span className={`badge ${STATUT_STYLES[r.statut]}`}>{STATUT_LABELS[r.statut] || r.statut}</span>,
            },
            {
              key: "action", header: "",
              render: (r) => {
                const dernierRecu = (r.paiements || []).filter((p) => !p.annule).at(-1);
                return (
                  <div className="flex items-center justify-end gap-3">
                    <button
                      onClick={() => downloadAuthFile(facturesApi.pdfPath(r.id), `facture_${r.eleve_nom || r.id}.pdf`)}
                      className="flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-brand-600"
                      title="Télécharger la facture (PDF A4)"
                    >
                      <FileText size={14} /> Facture
                    </button>
                    {dernierRecu && (
                      <button
                        onClick={() => downloadAuthFile(paiementsApi.recuPath(dernierRecu.id), `recu_${dernierRecu.numero_recu || dernierRecu.id}.pdf`)}
                        className="flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-brand-600"
                        title="Télécharger le dernier reçu de paiement (PDF A5)"
                      >
                        <Receipt size={14} /> Reçu
                      </button>
                    )}
                    {r.statut !== "payee" && r.statut !== "annulee" && (
                      <button
                        onClick={() => { setPayModal(r); setPayForm({ montant: r.solde, mode_paiement: "especes" }); }}
                        className="text-sm font-semibold text-brand-600 hover:underline"
                      >
                        Encaisser
                      </button>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
        <Pagination
          page={page} taille={taille} total={factures?.count ?? 0} chargement={loading} libelle="facture(s)"
          onPage={setPage} onTaille={(t) => { setTaille(t); setPage(1); }}
        />
      </section>

      <NouvelleFactureModal
        open={!!nouvelle}
        onClose={() => setNouvelle(null)}
        classes={classes}
        depart={nouvelle}
        typesFrais={typesFrais}
        etablissementId={etablissementId}
        onTypeCree={reloadTypesFrais}
        onCree={toutRecharger}
      />

      <Modal
        open={!!payModal} onClose={() => setPayModal(null)} title="Encaisser un paiement"
        footer={<>
          <button className="btn-secondary" onClick={() => setPayModal(null)}>Annuler</button>
          <button className="btn-primary" disabled={paying} form="pay-form">
            <Download size={15} /> Encaisser & imprimer le reçu
          </button>
        </>}
      >
        <form id="pay-form" onSubmit={handlePay} className="space-y-4">
          <p className="text-sm text-slate-500">
            Solde restant : <span className="font-semibold text-slate-700">{fmt(payModal?.solde)}</span>
          </p>
          <div>
            <label className="label">Montant payé</label>
            <input required type="number" className="input" value={payForm.montant} onChange={(e) => setPayForm({ ...payForm, montant: e.target.value })} />
          </div>
          <div>
            <label className="label">Mode de paiement</label>
            <select className="input" value={payForm.mode_paiement} onChange={(e) => setPayForm({ ...payForm, mode_paiement: e.target.value })}>
              <option value="especes">Espèces</option>
              <option value="mobile_money">Mobile Money</option>
              <option value="virement">Virement bancaire</option>
              <option value="cheque">Chèque</option>
              <option value="carte">Carte bancaire</option>
            </select>
          </div>
        </form>
      </Modal>
    </div>
  );
}
