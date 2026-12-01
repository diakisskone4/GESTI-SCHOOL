import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CheckCheck, Clock, ListChecks, Loader2, Plus, Save, Search, UserCheck, UserX, Users, X } from "lucide-react";
import PageHeader from "../../components/ui/PageHeader";
import DataTable from "../../components/ui/DataTable";
import Modal from "../../components/ui/Modal";
import Pagination from "../../components/ui/Pagination";
import { useFetch } from "../../hooks/useFetch";
import { useToast, extractErrorMessage } from "../../context/ToastContext";
import { absencesApi } from "../../api/endpoints";

const aujourdhui = () => new Date().toLocaleDateString("en-CA"); // AAAA-MM-JJ, fuseau du navigateur

const STATUTS = [
  { code: "present", libelle: "Présent", icone: UserCheck, actif: "bg-emerald-600 text-white", inactif: "text-emerald-700 hover:bg-emerald-50" },
  { code: "absence", libelle: "Absent", icone: UserX, actif: "bg-rose-600 text-white", inactif: "text-rose-700 hover:bg-rose-50" },
  { code: "retard", libelle: "Retard", icone: Clock, actif: "bg-amber-500 text-white", inactif: "text-amber-700 hover:bg-amber-50" },
];

/** Appel d'une classe : tous les élèves inscrits, chacun présent, absent ou en retard. */
function AppelClasse({ classe, date, onFermer, onEnregistre, ref }) {
  const { notify } = useToast();
  const [appel, setAppel] = useState(null);
  const [lignes, setLignes] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [saving, setSaving] = useState(false);
  const [recherche, setRecherche] = useState("");

  useEffect(() => {
    let annule = false;
    setChargement(true);
    absencesApi
      .appel(classe.id, date)
      .then((d) => {
        if (annule) return;
        setAppel(d);
        setLignes(d.eleves);
      })
      .catch((err) => notify(extractErrorMessage(err), "error"))
      .finally(() => !annule && setChargement(false));
    return () => { annule = true; };
  }, [classe.id, date]); // eslint-disable-line react-hooks/exhaustive-deps

  const modifier = (inscription, champs) =>
    setLignes((prec) => prec.map((l) => (l.inscription === inscription ? { ...l, ...champs } : l)));
  const tousPresents = () => setLignes((prec) => prec.map((l) => ({ ...l, statut: "present", justifiee: false, motif: "" })));

  const compte = (statut) => lignes.filter((l) => l.statut === statut).length;
  const modifiees = appel ? lignes.filter((l, i) => JSON.stringify(l) !== JSON.stringify(appel.eleves[i])).length : 0;
  const affichees = lignes.filter((l) =>
    `${l.nom} ${l.prenom} ${l.matricule}`.toLowerCase().includes(recherche.trim().toLowerCase())
  );

  const enregistrer = async () => {
    setSaving(true);
    try {
      const d = await absencesApi.enregistrerAppel(classe.id, date, lignes);
      setAppel(d);
      setLignes(d.eleves);
      notify(`Appel enregistré : ${d.absents} absent(s), ${d.retards} retard(s) sur ${d.effectif} élève(s).`, "success");
      onEnregistre();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section ref={ref} className="card scroll-mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Appel — Classe {classe.nom}</h2>
          <p className="text-xs text-slate-500">
            {new Date(`${date}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            {appel ? ` · ${appel.classe.annee_scolaire}` : ""}
          </p>
        </div>
        <button onClick={onFermer} className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Fermer l'appel">
          <X size={18} />
        </button>
      </div>

      {chargement ? (
        <div className="flex items-center justify-center p-12"><Loader2 className="animate-spin text-brand-600" size={28} /></div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-sm">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 font-semibold text-brand-700">
              <Users size={15} /> <span className="tabular-nums">{lignes.length}</span> élève(s) dans la classe
            </span>
            <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-700"><span className="tabular-nums">{compte("present")}</span> présent(s)</span>
            <span className="rounded-full bg-rose-50 px-3 py-1 font-semibold text-rose-700"><span className="tabular-nums">{compte("absence")}</span> absent(s)</span>
            <span className="rounded-full bg-amber-50 px-3 py-1 font-semibold text-amber-700"><span className="tabular-nums">{compte("retard")}</span> retard(s)</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher un élève..." className="input w-56 py-1.5 pl-9 text-xs" />
              </div>
              <button onClick={tousPresents} className="btn-secondary py-1.5 text-xs"><CheckCheck size={14} /> Tous présents</button>
            </div>
          </div>

          {lignes.length === 0 ? (
            <p className="px-5 pb-8 pt-4 text-center text-sm text-slate-500">Aucun élève inscrit dans cette classe.</p>
          ) : (
            <div className="max-h-[60vh] overflow-auto border-t border-slate-100">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="w-10 px-4 py-2">N°</th>
                    <th className="px-2 py-2">Élève</th>
                    <th className="px-2 py-2">Présence</th>
                    <th className="px-2 py-2">Justifiée</th>
                    <th className="px-2 py-2">Motif</th>
                  </tr>
                </thead>
                <tbody>
                  {affichees.map((l) => (
                    <tr key={l.inscription} className={`border-t border-slate-100 ${l.statut === "absence" ? "bg-rose-50/40" : l.statut === "retard" ? "bg-amber-50/40" : ""}`}>
                      <td className="px-4 py-2 text-xs tabular-nums text-slate-400">{lignes.indexOf(l) + 1}</td>
                      <td className="px-2 py-2" translate="no">
                        <div className="font-semibold text-slate-900">{l.nom} {l.prenom}</div>
                        <div className="font-mono text-[11px] text-slate-400">{l.matricule}</div>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5" role="radiogroup" aria-label="Présence">
                            {STATUTS.map(({ code, libelle, icone: Icone, actif, inactif }) => (
                              <button
                                key={code}
                                type="button"
                                role="radio"
                                aria-checked={l.statut === code}
                                onClick={() => modifier(l.inscription, { statut: code, ...(code === "present" ? { justifiee: false, motif: "" } : {}) })}
                                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${l.statut === code ? actif : inactif}`}
                              >
                                <Icone size={13} /> {libelle}
                              </button>
                            ))}
                          </div>
                          {l.statut === "retard" && (
                            <label className="flex items-center gap-1 text-xs text-slate-500">
                              <input
                                type="number" min="1" max="600" className="input w-16 py-1 text-xs"
                                value={l.duree_minutes_retard ?? ""}
                                onChange={(e) => modifier(l.inscription, { duree_minutes_retard: e.target.value ? Number(e.target.value) : null })}
                              />
                              min
                            </label>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="checkbox" disabled={l.statut === "present"} checked={l.justifiee}
                          onChange={(e) => modifier(l.inscription, { justifiee: e.target.checked })}
                          aria-label="Justifiée"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          className="input py-1 text-xs" disabled={l.statut === "present"} value={l.motif}
                          placeholder={l.statut === "present" ? "" : "Motif (facultatif)"}
                          onChange={(e) => modifier(l.inscription, { motif: e.target.value })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
            {modifiees > 0 && <span className="text-xs text-amber-700">{modifiees} modification(s) non enregistrée(s)</span>}
            <button onClick={enregistrer} disabled={saving || lignes.length === 0} className="btn-primary">
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              Enregistrer l'appel
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** Signalement d'un seul élève : on choisit la classe, puis l'élève parmi tous ceux de la classe. */
function SignalementModal({ open, onClose, classes, dateInitiale, onEnregistre }) {
  const { notify } = useToast();
  const vide = { classe: "", inscription: "", statut: "absence", date: dateInitiale, justifiee: false, motif: "", duree_minutes_retard: "" };
  const [form, setForm] = useState(vide);
  const [eleves, setEleves] = useState(null);
  const [saving, setSaving] = useState(false);
  const [recherche, setRecherche] = useState("");

  useEffect(() => { if (open) { setForm({ ...vide, date: dateInitiale }); setEleves(null); setRecherche(""); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!form.classe) return;
    setEleves(null);
    absencesApi.appel(form.classe, form.date).then((d) => setEleves(d.eleves)).catch((err) => notify(extractErrorMessage(err), "error"));
  }, [form.classe, form.date]); // eslint-disable-line react-hooks/exhaustive-deps

  const envoyer = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await absencesApi.enregistrerAppel(form.classe, form.date, [{
        inscription: form.inscription, statut: form.statut, justifiee: form.justifiee, motif: form.motif,
        duree_minutes_retard: form.duree_minutes_retard || null,
      }]);
      notify("Enregistré.", "success");
      onEnregistre();
      onClose();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open} onClose={onClose} title="Signaler une absence / un retard"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Annuler</button>
        <button className="btn-primary" disabled={saving || !form.inscription} form="absence-form">
          {saving && <Loader2 size={16} className="animate-spin" />} Enregistrer
        </button>
      </>}
    >
      <form id="absence-form" onSubmit={envoyer} className="space-y-4">
        <div>
          <label className="label">Classe</label>
          {/* Un bouton par classe : un clic charge la liste complète de ses élèves */}
          <div className="flex flex-wrap gap-2">
            {classes.map((c) => {
              const choisie = String(form.classe) === String(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={choisie}
                  onClick={() => { setForm({ ...form, classe: c.id, inscription: "" }); setRecherche(""); }}
                  className={`rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors ${
                    choisie ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-brand-400 hover:bg-brand-50"
                  }`}
                >
                  <span translate="no">{c.nom}</span>{" "}
                  <span className={`text-xs font-normal ${choisie ? "text-white/80" : "text-slate-400"}`}>({c.effectif})</span>
                </button>
              );
            })}
          </div>
        </div>
        {form.classe && (
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="label mb-0">
                Élève {eleves && <span className="font-normal text-slate-400">({eleves.length} élève(s) dans la classe)</span>}
              </label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher un élève..." className="input w-48 py-1 pl-9 text-xs" />
              </div>
            </div>
            {!eleves ? (
              <div className="flex justify-center py-6"><Loader2 className="animate-spin text-brand-600" size={22} /></div>
            ) : eleves.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500">Aucun élève inscrit dans cette classe.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200" role="radiogroup" aria-label="Élève">
                {eleves
                  .filter((el) => `${el.nom} ${el.prenom} ${el.matricule}`.toLowerCase().includes(recherche.trim().toLowerCase()))
                  .map((el) => {
                    const choisi = form.inscription === el.inscription;
                    return (
                      <button
                        key={el.inscription}
                        type="button"
                        role="radio"
                        aria-checked={choisi}
                        onClick={() => setForm({ ...form, inscription: el.inscription })}
                        className={`flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-sm last:border-b-0 ${
                          choisi ? "bg-brand-50 font-semibold text-brand-700" : "hover:bg-slate-50"
                        }`}
                      >
                        <span translate="no">{el.nom} {el.prenom}</span>
                        <span className="flex items-center gap-2">
                          {el.statut !== "present" && (
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${el.statut === "absence" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                              {el.statut === "absence" ? "Absent" : "Retard"}
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-slate-400" translate="no">{el.matricule}</span>
                        </span>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Type</label>
            <select className="input" value={form.statut} onChange={(e) => setForm({ ...form, statut: e.target.value })}>
              <option value="absence">Absence</option>
              <option value="retard">Retard</option>
            </select>
          </div>
          <div>
            <label className="label">Date</label>
            <input required type="date" className="input" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </div>
        </div>
        {form.statut === "retard" && (
          <div>
            <label className="label">Durée du retard (minutes)</label>
            <input type="number" min="1" className="input" value={form.duree_minutes_retard} onChange={(e) => setForm({ ...form, duree_minutes_retard: e.target.value })} />
          </div>
        )}
        <div>
          <label className="label">Motif</label>
          <input className="input" value={form.motif} onChange={(e) => setForm({ ...form, motif: e.target.value })} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={form.justifiee} onChange={(e) => setForm({ ...form, justifiee: e.target.checked })} />
          Justifiée
        </label>
      </form>
    </Modal>
  );
}

export default function AbsencesPage() {
  const [date, setDate] = useState(aujourdhui);
  const [classeOuverte, setClasseOuverte] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Classes avec effectif complet et signalements du jour choisi
  const { data: resume, loading: chargementClasses, reload: rechargerClasses } = useFetch(() => absencesApi.classes(date), [date]);
  const classes = useMemo(() => resume?.classes || [], [resume]);

  // Historique, filtrable par classe
  const [filtreClasse, setFiltreClasse] = useState("");
  const [page, setPage] = useState(1);
  const [taille, setTaille] = useState(25);
  const { data, loading, reload } = useFetch(
    () => absencesApi.list({ inscription__classe: filtreClasse || undefined, page, page_size: taille }),
    [filtreClasse, page, taille]
  );

  const apresEnregistrement = () => { rechargerClasses(); reload(); };

  // À l'ouverture d'une classe, on fait défiler jusqu'à sa liste (sinon elle peut être hors de l'écran)
  const zoneAppel = useRef(null);
  useEffect(() => {
    if (classeOuverte) zoneAppel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [classeOuverte?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = classes.reduce((s, c) => ({ effectif: s.effectif + c.effectif, absents: s.absents + c.absents, retards: s.retards + c.retards }), { effectif: 0, absents: 0, retards: 0 });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Absences & retards"
        subtitle="Suivi de l'assiduité des élèves"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
              <CalendarDays size={16} className="text-slate-400" />
              <input type="date" value={date} max={aujourdhui()} onChange={(e) => e.target.value && setDate(e.target.value)} className="bg-transparent outline-none" aria-label="Date de l'appel" />
            </label>
            <button onClick={() => setModalOpen(true)} className="btn-primary">
              <Plus size={16} /> Signaler
            </button>
          </div>
        }
      />

      {/* Classes : effectif total et signalements du jour ; un clic ouvre l'appel de la classe */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Appel par classe</h2>
          {classes.length > 0 && (
            <p className="text-xs text-slate-500">
              <strong className="tabular-nums text-slate-700">{total.effectif}</strong> élève(s) dans <strong className="tabular-nums text-slate-700">{classes.length}</strong> classe(s) ·{" "}
              <strong className="tabular-nums text-rose-600">{total.absents}</strong> absent(s) ·{" "}
              <strong className="tabular-nums text-amber-600">{total.retards}</strong> retard(s)
            </p>
          )}
        </div>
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
                  <div className="mb-3 mt-2 flex flex-wrap gap-1 text-[11px] font-semibold">
                    <span className={`rounded-full px-2 py-0.5 ${c.absents ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-400"}`}>
                      <span className="tabular-nums">{c.absents}</span> abs.
                    </span>
                    <span className={`rounded-full px-2 py-0.5 ${c.retards ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-400"}`}>
                      <span className="tabular-nums">{c.retards}</span> ret.
                    </span>
                  </div>
                  <span
                    className={`mt-auto flex w-full items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 pt-1.5 text-[11px] font-semibold ${
                      ouverte ? "bg-brand-600 text-white" : "bg-brand-50 text-brand-700"
                    }`}
                  >
                    <ListChecks size={14} /> {ouverte ? "Liste ouverte" : "Liste complète"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {classeOuverte && (
        <AppelClasse
          ref={zoneAppel}
          key={`${classeOuverte.id}-${date}`}
          classe={classeOuverte}
          date={date}
          onFermer={() => setClasseOuverte(null)}
          onEnregistre={apresEnregistrement}
        />
      )}

      {/* Historique des signalements */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Historique des signalements</h2>
          <select className="input w-56 py-1.5 text-sm" value={filtreClasse} onChange={(e) => { setFiltreClasse(e.target.value); setPage(1); }}>
            <option value="">Toutes les classes</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
          </select>
        </div>
        <DataTable
          loading={loading}
          rows={data?.results || []}
          empty="Aucune absence enregistrée."
          columns={[
            { key: "eleve_nom", header: "Élève" },
            { key: "classe_nom", header: "Classe", render: (r) => r.classe_nom || "—" },
            { key: "date", header: "Date", render: (r) => new Date(`${r.date}T12:00:00`).toLocaleDateString("fr-FR") },
            {
              key: "type_evenement", header: "Type",
              render: (r) => (r.type_evenement === "absence" ? "Absence" : `Retard${r.duree_minutes_retard ? ` (${r.duree_minutes_retard} min)` : ""}`),
            },
            {
              key: "justifiee", header: "Justifiée",
              render: (r) => (
                <span className={`badge ${r.justifiee ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"}`}>
                  {r.justifiee ? "Oui" : "Non"}
                </span>
              ),
            },
            { key: "motif", header: "Motif", render: (r) => r.motif || "—" },
          ]}
        />
        <Pagination
          page={page} taille={taille} total={data?.count ?? 0} chargement={loading} libelle="signalement(s)"
          onPage={setPage} onTaille={(t) => { setTaille(t); setPage(1); }}
        />
      </section>

      <SignalementModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        classes={classes}
        dateInitiale={date}
        onEnregistre={apresEnregistrement}
      />
    </div>
  );
}
