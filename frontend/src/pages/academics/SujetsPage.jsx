import { useMemo, useRef, useState } from "react";
import {
  CheckCircle2, Download, Eye, FileUp, Loader2, NotebookPen, Pencil, Plus, Printer, Search, Send, Trash2, X,
} from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import Modal from "../../components/ui/Modal";
import Pagination from "../../components/ui/Pagination";
import { useFetch } from "../../hooks/useFetch";
import { useAuth } from "../../context/AuthContext";
import { useToast, extractErrorMessage } from "../../context/ToastContext";
import { classesApi, enseignantsApi, matieresApi, periodesApi, sujetsApi } from "../../api/endpoints";
import { downloadAuthFile } from "../../utils/download";

const TYPES = [
  { value: "interrogation", label: "Interrogation" },
  { value: "devoir", label: "Devoir" },
  { value: "composition", label: "Composition" },
  { value: "examen", label: "Examen trimestriel" },
];
const BADGES = {
  brouillon: "bg-slate-100 text-slate-600",
  envoye: "bg-amber-100 text-amber-800",
  imprime: "bg-emerald-100 text-emerald-800",
};
const FORMATS_ACCEPTES = ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";
const VIDE = {
  classe: "", matiere: "", periode: "", enseignant: "", type_sujet: "devoir", titre: "",
  date_epreuve: "", duree: "", consignes: "", contenu: "",
};
const dateFr = (d) => (d ? new Date(d).toLocaleDateString("fr-FR") : "—");
const nomFichier = (s) => `${s.intitule} - ${s.matiere_nom} - ${s.classe_nom}.pdf`.replace(/[\\/:*?"<>|]/g, "-");

/**
 * Sujets d'évaluation : l'enseignant écrit son sujet (ou dépose un PDF / une photo), le relit en A4 avec
 * l'en-tête de l'établissement puis l'envoie ; l'administration et les surveillants le téléchargent,
 * l'impriment pour toute la classe et le marquent « imprimé ». Les élèves et les parents n'y ont pas accès.
 */
export default function SujetsPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const etablissementId = user?.etablissement_courant;
  const estEnseignant = user?.role === "enseignant";
  const estSurveillant = user?.role === "surveillant";
  const estAdmin = !!user?.est_admin;
  const peutImprimer = estAdmin || estSurveillant;
  const peutEcrire = estAdmin || estEnseignant;

  const onglets = estEnseignant
    ? [{ cle: "", label: "Tous" }, { cle: "brouillon", label: "Brouillons" }, { cle: "envoye", label: "Envoyés" }, { cle: "imprime", label: "Imprimés" }]
    : [{ cle: "envoye", label: "À imprimer" }, { cle: "imprime", label: "Imprimés" }, { cle: "", label: "Tous" }];
  const [statut, setStatut] = useState(onglets[0].cle);
  const [classeFiltre, setClasseFiltre] = useState("");
  const [typeFiltre, setTypeFiltre] = useState("");
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(1);
  const [taille, setTaille] = useState(25);

  const { data: classesData } = useFetch(
    () => classesApi.list({ etablissement: etablissementId, page_size: 5000 }).catch(() => ({ results: [] })), [etablissementId],
  );
  const classes = useMemo(() => classesData?.results || [], [classesData]);

  const { data, loading, reload } = useFetch(
    () => sujetsApi.list({
      statut: statut || undefined, classe: classeFiltre || undefined, type_sujet: typeFiltre || undefined,
      search: recherche.trim() || undefined, page, page_size: taille,
    }),
    [statut, classeFiltre, typeFiltre, recherche, page, taille],
  );
  const sujets = data?.results || [];

  const [edition, setEdition] = useState(null); // null | {} (nouveau) | sujet
  const [aSupprimer, setASupprimer] = useState(null);
  const [aImprimer, setAImprimer] = useState(null);
  const [occupe, setOccupe] = useState(null);

  const changerFiltre = (setter) => (valeur) => { setter(valeur); setPage(1); };

  const agir = async (cle, action, message) => {
    setOccupe(cle);
    try {
      await action();
      if (message) notify(message, "success");
      reload();
      return true;
    } catch (err) {
      notify(extractErrorMessage(err), "error");
      return false;
    } finally {
      setOccupe(null);
    }
  };

  const ouvrirPdf = (sujet, telecharger = false) =>
    agir(`pdf-${sujet.id}`, () => downloadAuthFile(sujetsApi.pdfPath(sujet.id), nomFichier(sujet), { open: !telecharger }));

  return (
    <div>
      <PageHeader
        title="Sujets d'évaluation"
        subtitle={estEnseignant
          ? "Écrivez ou déposez vos sujets de devoir, de composition et d'examen : ils sont mis en page en A4 avec l'en-tête de l'établissement, puis envoyés à l'administration pour l'impression."
          : "Les sujets envoyés par les enseignants, prêts à imprimer en A4 avec l'en-tête de l'établissement."}
        actions={peutEcrire && (
          <button className="btn-primary" onClick={() => setEdition({})}>
            <Plus size={16} /> Nouveau sujet
          </button>
        )}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {onglets.map((o) => (
          <button
            key={o.cle || "tous"}
            onClick={() => changerFiltre(setStatut)(o.cle)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${statut === o.cle ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-3">
        <label className="relative block">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            className="input pl-9" placeholder="Rechercher (titre, matière, classe, enseignant)…"
            value={recherche} onChange={(e) => changerFiltre(setRecherche)(e.target.value)}
          />
        </label>
        <select className="input" value={classeFiltre} onChange={(e) => changerFiltre(setClasseFiltre)(e.target.value)}>
          <option value="">Toutes les classes</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.nom}{c.annee_scolaire_libelle ? ` (${c.annee_scolaire_libelle})` : ""}</option>)}
        </select>
        <select className="input" value={typeFiltre} onChange={(e) => changerFiltre(setTypeFiltre)(e.target.value)}>
          <option value="">Tous les types</option>
          {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </div>

      <div className="card overflow-hidden">
        {loading && sujets.length === 0 ? (
          <p className="flex items-center justify-center gap-2 p-10 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Chargement...</p>
        ) : sujets.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <NotebookPen size={32} className="mx-auto mb-3 text-slate-300" />
            {estEnseignant ? "Aucun sujet ici. Cliquez sur « Nouveau sujet » pour écrire ou déposer votre premier sujet." : "Aucun sujet à afficher pour le moment."}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {sujets.map((s) => {
              const modifiable = s.statut !== "imprime" && peutEcrire && (estEnseignant || s.statut === "brouillon" || estAdmin);
              return (
                <li key={s.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-slate-800">{s.intitule}</p>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGES[s.statut]}`}>{s.statut_label}</span>
                      {s.a_un_fichier && <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs text-sky-700">Fichier déposé</span>}
                    </div>
                    <p className="mt-1 text-sm text-slate-600">
                      {s.matiere_nom} · {s.classe_nom}{s.periode_libelle ? ` · ${s.periode_libelle}` : ""}
                      {!estEnseignant && s.enseignant_nom ? ` · ${s.enseignant_nom}` : ""}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Épreuve : {dateFr(s.date_epreuve)}{s.duree ? ` · Durée : ${s.duree}` : ""} · {s.effectif} copie(s) à imprimer
                      {s.statut === "imprime" && ` · Imprimé le ${dateFr(s.imprime_le)}${s.imprime_par_nom ? ` par ${s.imprime_par_nom}` : ""}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="btn-secondary" onClick={() => ouvrirPdf(s)} disabled={occupe === `pdf-${s.id}`} title="Voir le sujet en A4">
                      {occupe === `pdf-${s.id}` ? <Loader2 size={15} className="animate-spin" /> : <Eye size={15} />} Aperçu
                    </button>
                    <button className="btn-secondary" onClick={() => ouvrirPdf(s, true)} title="Télécharger le PDF A4">
                      <Download size={15} /> PDF
                    </button>
                    {s.statut === "brouillon" && peutEcrire && (
                      <button className="btn-primary" disabled={occupe === `env-${s.id}`}
                        onClick={() => agir(`env-${s.id}`, () => sujetsApi.envoyer(s.id), "Sujet envoyé : l'administration et les surveillants sont prévenus.")}>
                        {occupe === `env-${s.id}` ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Envoyer
                      </button>
                    )}
                    {s.statut === "envoye" && peutImprimer && (
                      <button className="btn-primary" onClick={() => setAImprimer(s)}>
                        <Printer size={15} /> Imprimer
                      </button>
                    )}
                    {modifiable && (
                      <>
                        <button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => setEdition(s)} title="Modifier" aria-label="Modifier">
                          <Pencil size={16} />
                        </button>
                        <button className="rounded-lg p-2 text-rose-500 hover:bg-rose-50" onClick={() => setASupprimer(s)} title="Supprimer" aria-label="Supprimer">
                          <Trash2 size={16} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="border-t border-slate-100 p-4">
          <Pagination
            page={page} taille={taille} total={data?.count || 0} chargement={loading} libelle="sujet(s)"
            onPage={setPage} onTaille={(t) => { setTaille(t); setPage(1); }}
          />
        </div>
      </div>

      {edition && (
        <EditeurSujet
          sujet={edition.id ? edition : null}
          classes={classes}
          etablissementId={etablissementId}
          estAdmin={estAdmin}
          onClose={() => setEdition(null)}
          onSaved={(sujet, apercu) => {
            setEdition(null);
            reload();
            if (apercu) ouvrirPdf(sujet);
          }}
        />
      )}

      <Modal
        open={!!aImprimer} onClose={() => setAImprimer(null)} title="Imprimer le sujet"
        footer={(
          <>
            <button className="btn-secondary" onClick={() => setAImprimer(null)}>Fermer</button>
            <button className="btn-primary" disabled={occupe === "imprime"}
              onClick={async () => {
                const ok = await agir("imprime", () => sujetsApi.imprime(aImprimer.id), "Sujet marqué comme imprimé.");
                if (ok) setAImprimer(null);
              }}>
              {occupe === "imprime" ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Marquer comme imprimé
            </button>
          </>
        )}
      >
        {aImprimer && (
          <div className="space-y-4 text-sm text-slate-600">
            <p>
              <strong className="text-slate-800">{aImprimer.intitule}</strong> — {aImprimer.matiere_nom}, {aImprimer.classe_nom}
            </p>
            <div className="rounded-xl bg-brand-50 p-4 text-brand-900">
              <p className="text-3xl font-bold tabular-nums">{aImprimer.effectif}</p>
              <p>copie(s) à imprimer (élèves inscrits dans la classe)</p>
            </div>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Ouvrez le PDF A4 et lancez l'impression (format A4, échelle 100 %).</li>
              <li>Une fois les copies prêtes, marquez le sujet comme imprimé : il ne pourra plus être modifié.</li>
            </ol>
            <button className="btn-secondary w-full justify-center" onClick={() => ouvrirPdf(aImprimer)}>
              <Printer size={15} /> Ouvrir le PDF pour l'imprimer
            </button>
          </div>
        )}
      </Modal>

      <Modal
        open={!!aSupprimer} onClose={() => setASupprimer(null)} title="Supprimer le sujet"
        footer={(
          <>
            <button className="btn-secondary" onClick={() => setASupprimer(null)}>Annuler</button>
            <button className="btn-danger" disabled={occupe === "supprimer"}
              onClick={async () => {
                const ok = await agir("supprimer", () => sujetsApi.remove(aSupprimer.id), "Sujet supprimé.");
                if (ok) setASupprimer(null);
              }}>
              <Trash2 size={15} /> Supprimer
            </button>
          </>
        )}
      >
        {aSupprimer && <p className="text-sm text-slate-600">Supprimer définitivement le sujet « {aSupprimer.intitule} » ({aSupprimer.matiere_nom}, {aSupprimer.classe_nom}) ?</p>}
      </Modal>
    </div>
  );
}

/** Formulaire d'écriture ou de dépôt d'un sujet. */
function EditeurSujet({ sujet, classes, etablissementId, estAdmin, onClose, onSaved }) {
  const { notify } = useToast();
  const [form, setForm] = useState(() => (sujet
    ? Object.fromEntries(Object.keys(VIDE).map((k) => [k, sujet[k] ?? ""]))
    : VIDE));
  const [mode, setMode] = useState(sujet?.a_un_fichier && !sujet?.contenu ? "fichier" : "ecrire");
  const [fichier, setFichier] = useState(null);
  const [retirerFichier, setRetirerFichier] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);
  const [erreurs, setErreurs] = useState({});
  const inputFichier = useRef(null);
  const zoneTexte = useRef(null);

  const set = (champ) => (e) => setForm((f) => ({ ...f, [champ]: e.target.value }));
  const classe = classes.find((c) => String(c.id) === String(form.classe));

  const { data: matieresData } = useFetch(
    () => matieresApi.list({ etablissement: etablissementId, page_size: 5000 }).catch(() => ({ results: [] })), [etablissementId],
  );
  const { data: periodesData } = useFetch(
    () => (classe ? periodesApi.list({ annee_scolaire: classe.annee_scolaire, page_size: 50 }) : Promise.resolve({ results: [] })),
    [classe?.annee_scolaire],
  );
  const { data: enseignantsData } = useFetch(
    () => (estAdmin ? enseignantsApi.list({ page_size: 5000 }).catch(() => ({ results: [] })) : Promise.resolve({ results: [] })), [estAdmin],
  );

  /** Insère un symbole à l'endroit du curseur dans la zone d'écriture. */
  const inserer = (symbole) => {
    const zone = zoneTexte.current;
    if (!zone) return;
    const debut = zone.selectionStart ?? form.contenu.length;
    const fin = zone.selectionEnd ?? debut;
    const contenu = form.contenu.slice(0, debut) + symbole + form.contenu.slice(fin);
    setForm((f) => ({ ...f, contenu }));
    requestAnimationFrame(() => { zone.focus(); zone.setSelectionRange(debut + symbole.length, debut + symbole.length); });
  };

  const enregistrer = async (apercu) => {
    setErreurs({});
    const fd = new FormData();
    Object.entries(form).forEach(([k, v]) => {
      if (k === "enseignant" && !estAdmin) return;
      fd.append(k, v ?? "");
    });
    if (fichier) fd.append("fichier", fichier);
    else if (retirerFichier) fd.append("retirer_fichier", "true");
    setEnregistrement(true);
    try {
      const resultat = sujet ? await sujetsApi.update(sujet.id, fd) : await sujetsApi.create(fd);
      notify(sujet ? "Sujet mis à jour." : "Sujet enregistré en brouillon.", "success");
      onSaved(resultat, apercu);
    } catch (err) {
      const donnees = err?.response?.data;
      if (donnees && typeof donnees === "object" && !Array.isArray(donnees)) setErreurs(donnees);
      notify(extractErrorMessage(err), "error");
    } finally {
      setEnregistrement(false);
    }
  };

  const erreur = (champ) => erreurs[champ] && <p className="mt-1 text-xs text-rose-600">{[].concat(erreurs[champ]).join(" ")}</p>;
  const fichierExistant = sujet?.a_un_fichier && !retirerFichier && !fichier;

  return (
    <Modal
      open onClose={onClose} width="max-w-3xl"
      title={sujet ? "Modifier le sujet" : "Nouveau sujet"}
      footer={(
        <>
          <button className="btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn-secondary" disabled={enregistrement} onClick={() => enregistrer(true)}>
            <Eye size={15} /> Enregistrer et voir en A4
          </button>
          <button className="btn-primary" disabled={enregistrement} onClick={() => enregistrer(false)}>
            {enregistrement && <Loader2 size={15} className="animate-spin" />} Enregistrer
          </button>
        </>
      )}
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Classe *</label>
            <select className="input" value={form.classe} onChange={(e) => setForm((f) => ({ ...f, classe: e.target.value, periode: "" }))}>
              <option value="">Choisir une classe</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.nom}{c.annee_scolaire_libelle ? ` (${c.annee_scolaire_libelle})` : ""}</option>)}
            </select>
            {erreur("classe")}
          </div>
          <div>
            <label className="label">Matière *</label>
            <select className="input" value={form.matiere} onChange={set("matiere")}>
              <option value="">Choisir une matière</option>
              {(matieresData?.results || []).map((m) => <option key={m.id} value={m.id}>{m.nom}</option>)}
            </select>
            {erreur("matiere")}
          </div>
          <div>
            <label className="label">Type d'épreuve</label>
            <select className="input" value={form.type_sujet} onChange={set("type_sujet")}>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Trimestre / période</label>
            <select className="input" value={form.periode} onChange={set("periode")} disabled={!classe}>
              <option value="">{classe ? "Aucune" : "Choisissez d'abord la classe"}</option>
              {(periodesData?.results || []).map((p) => <option key={p.id} value={p.id}>{p.libelle}</option>)}
            </select>
            {erreur("periode")}
          </div>
          <div>
            <label className="label">Date de l'épreuve</label>
            <input type="date" className="input" value={form.date_epreuve || ""} onChange={set("date_epreuve")} />
          </div>
          <div>
            <label className="label">Durée</label>
            <input className="input" placeholder="Ex : 2 heures" value={form.duree} onChange={set("duree")} maxLength={40} />
          </div>
          <div className={estAdmin ? "" : "sm:col-span-2"}>
            <label className="label">Titre (facultatif)</label>
            <input className="input" placeholder="Par défaut : « Composition — Trimestre 1 »" value={form.titre} onChange={set("titre")} maxLength={200} />
          </div>
          {estAdmin && (
            <div>
              <label className="label">Enseignant</label>
              <select className="input" value={form.enseignant || ""} onChange={set("enseignant")}>
                <option value="">—</option>
                {(enseignantsData?.results || []).map((e) => <option key={e.id} value={e.id}>{e.nom_complet || `${e.prenom || ""} ${e.nom || ""}`.trim()}</option>)}
              </select>
            </div>
          )}
        </div>

        <div>
          <label className="label">Consignes aux élèves (facultatif)</label>
          <textarea className="input min-h-[60px]" placeholder="Ex : Calculatrice interdite. Les réponses doivent être justifiées."
            value={form.consignes} onChange={set("consignes")} />
        </div>

        <div className="rounded-2xl border border-slate-200">
          <div className="flex border-b border-slate-200 text-sm">
            {[{ cle: "ecrire", label: "Écrire le sujet", icone: Pencil }, { cle: "fichier", label: "Déposer un fichier (PDF ou photo)", icone: FileUp }].map((o) => (
              <button key={o.cle} type="button" onClick={() => setMode(o.cle)}
                className={`flex flex-1 items-center justify-center gap-2 px-3 py-2.5 font-medium ${mode === o.cle ? "border-b-2 border-brand-600 text-brand-700" : "text-slate-500 hover:bg-slate-50"}`}>
                <o.icone size={15} /> {o.label}
              </button>
            ))}
          </div>
          <div className="p-3">
            {mode === "ecrire" ? (
              <>
                <div className="mb-2 flex flex-wrap gap-1">
                  {["²", "³", "√", "π", "×", "÷", "≤", "≥", "≠", "≈", "±", "∞", "°", "α", "β", "Δ", "→", "∈", "½", "¼"].map((sym) => (
                    <button key={sym} type="button" onClick={() => inserer(sym)}
                      className="min-w-8 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm text-slate-700 hover:bg-slate-50">
                      {sym}
                    </button>
                  ))}
                </div>
                <textarea
                  ref={zoneTexte}
                  className="input min-h-[280px] font-mono text-sm leading-relaxed"
                  placeholder={"# Exercice 1 (5 points)\n1) Calculer √49 + 3².\n2) Résoudre l'équation 2x + 5 = 11.\n\n# Exercice 2 (5 points)\n…"}
                  value={form.contenu} onChange={set("contenu")}
                />
                <p className="mt-1 text-xs text-slate-500">Une ligne qui commence par « # » devient un titre (Exercice 1, Partie A…). Laissez une ligne vide entre deux paragraphes.</p>
              </>
            ) : (
              <>
                <input ref={inputFichier} type="file" accept={FORMATS_ACCEPTES} className="hidden"
                  onChange={(e) => { setFichier(e.target.files?.[0] || null); setRetirerFichier(false); }} />
                {fichier || fichierExistant ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-sm">
                    <span className="truncate text-slate-700"><FileUp size={15} className="mr-1.5 inline" />{fichier ? fichier.name : sujet.fichier_nom}</span>
                    <div className="flex shrink-0 gap-2">
                      <button type="button" className="btn-secondary" onClick={() => inputFichier.current?.click()}>Remplacer</button>
                      <button type="button" className="rounded-lg p-2 text-rose-500 hover:bg-rose-50" aria-label="Retirer le fichier"
                        onClick={() => { setFichier(null); if (sujet?.a_un_fichier) setRetirerFichier(true); if (inputFichier.current) inputFichier.current.value = ""; }}>
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => inputFichier.current?.click()}
                    className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-sm text-slate-500 hover:border-brand-400 hover:bg-brand-50/40">
                    <FileUp size={28} className="text-slate-400" />
                    <span className="font-medium text-slate-700">Choisir un PDF ou une photo du sujet</span>
                    <span className="text-xs">PDF (20 pages max.), JPG, PNG ou WEBP — 10 Mo max. Chaque page est ajustée en A4 sous l'en-tête de l'établissement.</span>
                    <span className="text-xs">Fichier Word : enregistrez-le d'abord en PDF (Fichier › Enregistrer sous › PDF).</span>
                  </button>
                )}
                {erreur("fichier")}
                {form.contenu && <p className="mt-2 text-xs text-slate-500">Le texte écrit dans l'onglet « Écrire le sujet » sera ajouté après le fichier.</p>}
              </>
            )}
            {erreur("non_field_errors")}
          </div>
        </div>
      </div>
    </Modal>
  );
}
