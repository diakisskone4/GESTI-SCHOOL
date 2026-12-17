import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, Plus, School, Search, Trash2, User, Users } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import DataTable from "../../components/ui/DataTable";
import Modal from "../../components/ui/Modal";
import Pagination from "../../components/ui/Pagination";
import { useFetch } from "../../hooks/useFetch";
import { useAuth } from "../../context/AuthContext";
import { useToast, extractErrorMessage } from "../../context/ToastContext";
import { classesApi, documentsGeneresApi, elevesApi, employesApi } from "../../api/endpoints";
import { downloadAuthFile } from "../../utils/download";

// Documents destinés à un élève (ou son parent/tuteur).
const TYPES_ELEVE = [
  { value: "certificat_scolarite", label: "Certificat de scolarité" },
  { value: "certificat_frequentation", label: "Certificat de fréquentation" },
  { value: "convocation_examen", label: "Convocation - Examen" },
  { value: "convocation_reunion", label: "Convocation - Réunion" },
  { value: "attestation_reussite", label: "Attestation de réussite" },
  { value: "attestation_passage", label: "Attestation de passage" },
  { value: "fiche_permission", label: "Fiche de permission" },
  { value: "fiche_medicale", label: "Fiche médicale" },
  { value: "billet_entree", label: "Billet d'entrée" },
  { value: "avis_recouvrement", label: "Avis de recouvrement" },
];

// Documents internes / RH concernant un employé — jamais destinés à un élève.
const TYPES_EMPLOYE = [
  { value: "attestation_travail", label: "Attestation de travail" },
  { value: "certificat_travail", label: "Certificat de travail" },
  { value: "certificat_fin_contrat", label: "Certificat de fin de contrat" },
  { value: "attestation_fin_stage", label: "Attestation de fin de stage (stagiaire externe possible)" },
  { value: "fiche_licenciement", label: "Fiche de licenciement" },
];

const TYPE_META = {
  certificat_scolarite: { objetLabel: "Objet / précisions (optionnel)" },
  certificat_frequentation: { objetLabel: "Objet / précisions (optionnel)" },
  convocation_examen: { showDate: true, dateLabel: "Date de l'examen", showLieu: true, lieuLabel: "Lieu", objetLabel: "Objet / précisions" },
  convocation_reunion: { showDate: true, dateLabel: "Date de la réunion", showLieu: true, lieuLabel: "Lieu", objetLabel: "Objet / précisions" },
  attestation_reussite: { objetLabel: "Précisions (optionnel)" },
  attestation_passage: { objetLabel: "Précisions (optionnel)" },
  fiche_permission: {
    showDate: true, dateLabel: "Date de début de la permission",
    showFinDate: true, finDateLabel: "Date de fin (optionnel)",
    objetLabel: "Durée et motif (ex: 15 jours pour mariage)",
  },
  fiche_medicale: { showLieu: true, lieuLabel: "Lieu de consultation", objetLabel: "Motif de la consultation" },
  billet_entree: { objetLabel: "Motif d'entrée" },
  avis_recouvrement: { showDate: true, dateLabel: "Date limite de paiement", objetLabel: "Précisions (optionnel)" },
  attestation_travail: { objetLabel: "Poste occupé (qualité)", employeRequired: true },
  certificat_travail: { objetLabel: "Poste occupé (qualité)", employeRequired: true },
  certificat_fin_contrat: { objetLabel: "Poste occupé (qualité)", employeRequired: true },
  attestation_fin_stage: {
    showDate: true, dateLabel: "Date de début du stage (optionnel)",
    showFinDate: true, finDateLabel: "Date de fin du stage (optionnel)",
    showLieu: true, lieuLabel: "Établissement d'origine et spécialité (ex: Faculté des Langues (FLSL) - Anglais)",
    objetLabel: "Nom du/de la stagiaire (si non enregistré comme employé)",
  },
  fiche_licenciement: { objetLabel: "Motif du licenciement", employeRequired: true },
};

const TABS = [
  { key: "eleve", label: "Documents élèves", types: TYPES_ELEVE },
  { key: "employe", label: "Documents employés", types: TYPES_EMPLOYE },
];

const EMPTY_FORM = { type_document: "", eleve: "", employe: "", objet: "", date_evenement: "", date_fin_evenement: "", lieu_evenement: "" };
const TYPE_LABELS = Object.fromEntries([...TYPES_ELEVE, ...TYPES_EMPLOYE].map((t) => [t.value, t.label]));
const TYPES_EMPLOYE_LABELS = {
  enseignant: "Enseignant", administratif: "Administratif", surveillant: "Surveillant", technique: "Technique / entretien", autre: "Autre",
};

/** Le message d'erreur d'une réponse reçue en « blob » (PDF attendu) est lu comme du JSON. */
async function messageErreurBlob(err) {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const json = JSON.parse(await data.text());
      return extractErrorMessage({ response: { ...err.response, data: json } });
    } catch {
      return "La génération a échoué.";
    }
  }
  return extractErrorMessage(err);
}

/** Classes de l'établissement, l'année en cours d'abord (libellé « 6e A (2026-2027) »). */
function useClasses(etablissementId) {
  const { data } = useFetch(() => classesApi.list({ etablissement: etablissementId, page_size: 5000 }), [etablissementId]);
  return useMemo(() => {
    const liste = data?.results || [];
    return [...liste].sort((a, b) => (Number(!!b.annee_scolaire_courante) - Number(!!a.annee_scolaire_courante)));
  }, [data]);
}
const libelleClasse = (c) => `${c.nom}${c.annee_scolaire_libelle ? ` (${c.annee_scolaire_libelle})` : ""}`;

export default function DocumentsPage() {
  const { notify } = useToast();
  const { user } = useAuth();
  const etablissementId = user?.etablissement_courant;

  const [tab, setTab] = useState("eleve");
  const [classeFiltre, setClasseFiltre] = useState("");
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(1);
  const [taille, setTaille] = useState(25);
  const { data, loading, reload } = useFetch(
    () => documentsGeneresApi.list({
      categorie: tab, classe: tab === "eleve" ? classeFiltre || undefined : undefined,
      search: recherche.trim() || undefined, page, page_size: taille,
    }),
    [tab, classeFiltre, recherche, page, taille],
  );
  const classes = useClasses(etablissementId);
  // Liste complète du personnel (enseignants compris), jusqu'à 5000
  const { data: employes } = useFetch(
    () => employesApi.list({ etablissement: etablissementId, page_size: 5000, ordering: "nom" }), [etablissementId],
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const rows = data?.results || [];
  const changerOnglet = (cle) => { setTab(cle); setPage(1); setClasseFiltre(""); setRecherche(""); };

  const handleDelete = async (doc) => {
    if (!window.confirm(`Supprimer définitivement le document ${doc.reference} ?`)) return;
    setDeletingId(doc.id);
    try {
      await documentsGeneresApi.remove(doc.id);
      notify("Document supprimé.", "success");
      reload();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Documents administratifs"
        subtitle="Certificats, convocations, fiches et attestations — par classe pour les élèves, et pour tout le personnel"
        actions={
          <button onClick={() => setModalOpen(true)} className="btn-primary">
            <Plus size={16} /> Générer un document
          </button>
        }
      />

      <div className="mb-4 inline-flex flex-wrap rounded-xl bg-slate-100 p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => changerOnglet(t.key)}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
              tab === t.key ? "bg-white text-brand-600 shadow-sm" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-2">
        <label className="relative block">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            className="input pl-9"
            placeholder={tab === "eleve" ? "Rechercher (référence, élève, matricule)…" : "Rechercher (référence, employé)…"}
            value={recherche} onChange={(e) => { setRecherche(e.target.value); setPage(1); }}
          />
        </label>
        {tab === "eleve" && (
          <select className="input" value={classeFiltre} onChange={(e) => { setClasseFiltre(e.target.value); setPage(1); }}>
            <option value="">Toutes les classes</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{libelleClasse(c)}</option>)}
          </select>
        )}
      </div>

      <DataTable
        loading={loading}
        rows={rows}
        columns={[
          { key: "reference", header: "Référence" },
          { key: "type_document", header: "Type", render: (r) => TYPE_LABELS[r.type_document] || r.type_document },
          tab === "eleve"
            ? { key: "eleve_nom", header: "Élève", render: (r) => r.eleve_nom || "—" }
            : { key: "employe_nom", header: "Employé", render: (r) => r.employe_nom || r.objet || "—" },
          { key: "created_at", header: "Créé le", render: (r) => new Date(r.created_at).toLocaleDateString("fr-FR") },
          {
            key: "actions", header: "",
            render: (r) => (
              <div className="flex items-center justify-end gap-1.5">
                <button
                  onClick={() => downloadAuthFile(documentsGeneresApi.pdfPath(r.id), `${r.reference}.pdf`)}
                  className="flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline"
                >
                  <Download size={14} /> PDF
                </button>
                <button
                  onClick={() => handleDelete(r)}
                  disabled={deletingId === r.id}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  title="Supprimer"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ),
          },
        ]}
      />
      <div className="mt-4">
        <Pagination
          page={page} taille={taille} total={data?.count || 0} chargement={loading} libelle="document(s)"
          onPage={setPage} onTaille={(t) => { setTaille(t); setPage(1); }}
        />
      </div>

      {modalOpen && (
        <GenerateurDocument
          tab={tab}
          classes={classes}
          employes={employes?.results || []}
          onClose={() => setModalOpen(false)}
          onDone={() => { setModalOpen(false); setPage(1); reload(); }}
        />
      )}
    </div>
  );
}

/** Fenêtre de génération : élèves (toute une classe ou un seul élève) ou employés. */
function GenerateurDocument({ tab, classes, employes, onClose, onDone }) {
  const { notify } = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [mode, setMode] = useState("classe"); // "classe" | "eleve" (onglet élèves)
  const [classe, setClasse] = useState("");
  const [coches, setCoches] = useState(new Set());
  const [rechercheEleve, setRechercheEleve] = useState("");
  const [rechercheEmploye, setRechercheEmploye] = useState("");
  const [typeEmploye, setTypeEmploye] = useState("");
  const [saving, setSaving] = useState(false);

  const activeTab = TABS.find((t) => t.key === tab);
  const meta = TYPE_META[form.type_document] || {};

  // Liste complète des élèves de la classe choisie
  const { data: elevesClasse, loading: chargementEleves } = useFetch(
    () => (classe ? elevesApi.list({ classe, page_size: 5000 }) : Promise.resolve({ results: [] })), [classe],
  );
  const eleves = useMemo(() => elevesClasse?.results || [], [elevesClasse]);
  useEffect(() => { setCoches(new Set(eleves.map((e) => String(e.id)))); }, [eleves]);

  const filtreEleve = rechercheEleve.trim().toLowerCase();
  const elevesVisibles = eleves.filter((e) => !filtreEleve || `${e.nom_complet} ${e.matricule || ""}`.toLowerCase().includes(filtreEleve));
  const filtreEmploye = rechercheEmploye.trim().toLowerCase();
  const employesVisibles = employes.filter((e) => (!typeEmploye || e.type_employe === typeEmploye)
    && (!filtreEmploye || `${e.prenom} ${e.nom} ${e.matricule || ""} ${e.poste || ""}`.toLowerCase().includes(filtreEmploye)));
  const typesPresents = [...new Set(employes.map((e) => e.type_employe).filter(Boolean))];
  const employeChoisi = employes.find((e) => String(e.id) === String(form.employe));

  const basculer = (id) => setCoches((avant) => {
    const suite = new Set(avant);
    if (suite.has(id)) suite.delete(id); else suite.add(id);
    return suite;
  });
  const toutCocher = (valeur) => setCoches(valeur ? new Set(eleves.map((e) => String(e.id))) : new Set());

  const champsCommuns = () => ({
    objet: form.objet,
    date_evenement: form.date_evenement || null,
    date_fin_evenement: form.date_fin_evenement || null,
    lieu_evenement: form.lieu_evenement,
  });

  const genererClasse = async () => {
    if (!classe) { notify("Choisissez une classe.", "error"); return; }
    if (coches.size === 0) { notify("Cochez au moins un élève.", "error"); return; }
    const tous = coches.size === eleves.length;
    const reponse = await documentsGeneresApi.genererClasse({
      type_document: form.type_document, classe, eleves: tous ? [] : [...coches], ...champsCommuns(),
    });
    const nombre = reponse.headers["x-documents-generes"] || coches.size;
    const url = window.URL.createObjectURL(new Blob([reponse.data], { type: "application/pdf" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    notify(`${nombre} document(s) générés : un seul PDF prêt à imprimer.`, "success");
  };

  const genererUn = async () => {
    const doc = await documentsGeneresApi.create({
      type_document: form.type_document,
      eleve: tab === "eleve" ? (form.eleve || null) : null,
      employe: tab === "employe" ? (form.employe || null) : null,
      ...champsCommuns(),
    });
    notify("Document créé, génération du PDF...", "success");
    await downloadAuthFile(documentsGeneresApi.pdfPath(doc.id), `${doc.reference}.pdf`);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (tab === "eleve" && mode === "classe") await genererClasse();
      else await genererUn();
      onDone();
    } catch (err) {
      notify(await messageErreurBlob(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const libelleBouton = tab === "eleve" && mode === "classe" ? `Générer ${coches.size} document(s)` : "Générer";

  return (
    <Modal
      open onClose={onClose} width="max-w-2xl"
      title={tab === "eleve" ? "Générer un document élève" : "Générer un document employé"}
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Annuler</button>
        <button className="btn-primary" disabled={saving} form="doc-form">
          {saving && <Loader2 size={15} className="animate-spin" />} {libelleBouton}
        </button>
      </>}
    >
      <form id="doc-form" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="label">Type de document</label>
          <select
            required className="input" value={form.type_document}
            onChange={(e) => setForm({ ...form, type_document: e.target.value })}
          >
            <option value="">Sélectionner...</option>
            {activeTab.types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>

        {tab === "eleve" ? (
          <>
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
              {[{ cle: "classe", label: "Toute une classe", icone: School }, { cle: "eleve", label: "Un seul élève", icone: User }].map((o) => (
                <button key={o.cle} type="button" onClick={() => setMode(o.cle)}
                  className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    mode === o.cle ? "bg-white text-brand-600 shadow-sm" : "text-slate-500 hover:text-slate-800"
                  }`}>
                  <o.icone size={15} /> {o.label}
                </button>
              ))}
            </div>
            <div>
              <label className="label">Classe</label>
              <select required className="input" value={classe}
                onChange={(e) => { setClasse(e.target.value); setForm({ ...form, eleve: "" }); setRechercheEleve(""); }}>
                <option value="">Sélectionner une classe...</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{libelleClasse(c)} — {c.effectif_actuel ?? 0} élève(s)</option>)}
              </select>
            </div>

            {classe && (
              chargementEleves && eleves.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 size={15} className="animate-spin" /> Chargement des élèves...</p>
              ) : eleves.length === 0 ? (
                <p className="text-sm text-slate-400">Aucun élève inscrit dans cette classe.</p>
              ) : mode === "classe" ? (
                <div className="rounded-xl border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
                    <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                      <input type="checkbox" checked={coches.size === eleves.length} onChange={(e) => toutCocher(e.target.checked)} />
                      Tous les élèves
                      <span className="font-normal text-slate-400">({coches.size} / {eleves.length})</span>
                    </label>
                    <input className="input w-48 py-1.5 text-xs" placeholder="Rechercher un élève…" value={rechercheEleve}
                      onChange={(e) => setRechercheEleve(e.target.value)} />
                  </div>
                  <ul className="max-h-60 divide-y divide-slate-50 overflow-y-auto">
                    {elevesVisibles.map((el) => (
                      <li key={el.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 text-sm hover:bg-slate-50">
                          <input type="checkbox" checked={coches.has(String(el.id))} onChange={() => basculer(String(el.id))} />
                          <span className="text-slate-700">{el.nom_complet}</span>
                          {el.matricule && <span className="text-xs text-slate-400">{el.matricule}</span>}
                        </label>
                      </li>
                    ))}
                  </ul>
                  <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
                    Un document par élève coché, rassemblés dans un seul PDF (une page par élève) prêt à imprimer.
                  </p>
                </div>
              ) : (
                <div>
                  <label className="label">Élève concerné ({eleves.length} dans la classe)</label>
                  <select required className="input" value={form.eleve} onChange={(e) => setForm({ ...form, eleve: e.target.value })}>
                    <option value="">Sélectionner un élève...</option>
                    {eleves.map((el) => (
                      <option key={el.id} value={el.id}>{el.nom_complet} {el.matricule ? `(${el.matricule})` : ""}</option>
                    ))}
                  </select>
                </div>
              )
            )}
          </>
        ) : (
          <div>
            <label className="label">
              Employé concerné <span className="font-normal text-slate-400">({employes.length} au total)</span>
              {!meta.employeRequired && form.type_document && " — optionnel pour un stagiaire externe"}
            </label>
            <div className="mb-2 grid gap-2 sm:grid-cols-2">
              <label className="relative block">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input className="input py-2 pl-8 text-sm" placeholder="Rechercher (nom, matricule, poste)…"
                  value={rechercheEmploye} onChange={(e) => setRechercheEmploye(e.target.value)} />
              </label>
              <select className="input py-2 text-sm" value={typeEmploye} onChange={(e) => setTypeEmploye(e.target.value)}>
                <option value="">Tout le personnel</option>
                {typesPresents.map((t) => <option key={t} value={t}>{TYPES_EMPLOYE_LABELS[t] || t}</option>)}
              </select>
            </div>
            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200">
              {employesVisibles.length === 0 ? (
                <p className="p-3 text-sm text-slate-400">{employes.length ? "Aucun employé ne correspond." : "Aucun employé enregistré."}</p>
              ) : (
                <ul className="divide-y divide-slate-50">
                  {employesVisibles.map((emp) => {
                    const choisi = String(emp.id) === String(form.employe);
                    return (
                      <li key={emp.id}>
                        <button type="button" onClick={() => setForm({ ...form, employe: choisi ? "" : String(emp.id) })}
                          className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${choisi ? "bg-brand-50 text-brand-700" : "text-slate-700 hover:bg-slate-50"}`}>
                          <span className="flex items-center gap-2">
                            <Users size={14} className={choisi ? "text-brand-600" : "text-slate-300"} />
                            <span className="font-medium">{emp.prenom} {emp.nom}</span>
                            {emp.matricule && <span className="text-xs text-slate-400">{emp.matricule}</span>}
                          </span>
                          <span className="text-xs text-slate-400">{TYPES_EMPLOYE_LABELS[emp.type_employe] || emp.type_employe}{emp.actif === false ? " · inactif" : ""}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {/* Champ caché : rend le choix obligatoire pour les documents RH */}
            <input tabIndex={-1} className="sr-only" required={!!meta.employeRequired} value={form.employe} onChange={() => {}}
              aria-hidden="true" onInvalid={(e) => e.target.setCustomValidity("Choisissez un employé dans la liste.")}
              onInput={(e) => e.target.setCustomValidity("")} />
            {employeChoisi && <p className="mt-1.5 text-sm text-slate-600">Sélectionné : <strong>{employeChoisi.prenom} {employeChoisi.nom}</strong></p>}
          </div>
        )}

        {meta.showDate && (
          <div>
            <label className="label">{meta.dateLabel}</label>
            <input type="date" className="input" value={form.date_evenement} onChange={(e) => setForm({ ...form, date_evenement: e.target.value })} />
          </div>
        )}
        {meta.showFinDate && (
          <div>
            <label className="label">{meta.finDateLabel}</label>
            <input type="date" className="input" value={form.date_fin_evenement} onChange={(e) => setForm({ ...form, date_fin_evenement: e.target.value })} />
          </div>
        )}
        {meta.showLieu && (
          <div>
            <label className="label">{meta.lieuLabel}</label>
            <input className="input" value={form.lieu_evenement} onChange={(e) => setForm({ ...form, lieu_evenement: e.target.value })} />
          </div>
        )}
        <div>
          <label className="label">{meta.objetLabel || "Objet / précisions"}</label>
          <textarea className="input" rows={3} value={form.objet} onChange={(e) => setForm({ ...form, objet: e.target.value })} />
        </div>
      </form>
    </Modal>
  );
}
