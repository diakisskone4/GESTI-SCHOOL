import api from "./client";

/** Petites fonctions CRUD génériques réutilisées par tous les modules. */
const resource = (path) => ({
  list: (params) => api.get(`${path}/`, { params }).then((r) => r.data),
  get: (id) => api.get(`${path}/${id}/`).then((r) => r.data),
  create: (data) => api.post(`${path}/`, data).then((r) => r.data),
  update: (id, data) => api.patch(`${path}/${id}/`, data).then((r) => r.data),
  remove: (id) => api.delete(`${path}/${id}/`),
});

// --- Auth / comptes -------------------------------------------------------
export const authApi = {
  login: (email, password) => api.post("/auth/login/", { email, password }).then((r) => r.data),
  me: () => api.get("/auth/me/").then((r) => r.data),
  updateMe: (data) => api.patch("/auth/me/", data).then((r) => r.data),
  changePassword: (data) => api.post("/auth/change-password/", data).then((r) => r.data),
  register: (data) => api.post("/auth/register/", data).then((r) => r.data),
  registerOptions: (params) => api.get("/auth/register/options/", { params }).then((r) => r.data),
  logout: (refresh) => api.post("/auth/logout/", { refresh }),
};
export const usersApi = resource("/utilisateurs");
export const liensParentEleveApi = resource("/liens-parent-eleve");

// --- Core -------------------------------------------------------------
export const etablissementsApi = resource("/etablissements");
export const anneesScolairesApi = {
  ...resource("/annees-scolaires"),
  genererPeriodes: (id, type_periode = "trimestre") =>
    api.post(`/annees-scolaires/${id}/generer_periodes/`, { type_periode }).then((r) => r.data),
};
export const periodesApi = resource("/periodes");
export const niveauxApi = resource("/niveaux");
export const seriesApi = resource("/series");
export const classesApi = resource("/classes");
export const matieresApi = resource("/matieres");
export const emploisDuTempsApi = resource("/emplois-du-temps");
export const journalActiviteApi = resource("/journal-activite");

// --- Students -----------------------------------------------------------
export const elevesApi = {
  ...resource("/eleves"),
  historique: (id) => api.get(`/eleves/${id}/historique/`).then((r) => r.data),
  exportExcelPath: (classe) => `/eleves/export_excel/${classe ? `?classe=${classe}` : ""}`,
  importerAnalyser: (fichier, classe) => {
    const fd = new FormData();
    fd.append("fichier", fichier);
    if (classe) fd.append("classe", classe);
    return api.post("/eleves/importer/analyser/", fd).then((r) => r.data);
  },
  importer: (lignes) => api.post("/eleves/importer/", { lignes }).then((r) => r.data),
};
export const archivesElevesApi = {
  list: (params) => api.get("/archives-eleves/", { params }).then((r) => r.data),
  creer: (portee = "eleves") => api.post("/archives-eleves/creer/", { portee }).then((r) => r.data),
  telechargerPath: (id) => `/archives-eleves/${id}/telecharger/`,
};
export const corbeilleApi = {
  list: (params) => api.get("/corbeille/", { params }).then((r) => r.data),
  restaurer: (id) => api.post(`/corbeille/${id}/restaurer/`).then((r) => r.data),
  supprimer: (id) => api.delete(`/corbeille/${id}/`),
  vider: () => api.post("/corbeille/vider/").then((r) => r.data),
};
export const inscriptionsApi = resource("/inscriptions");
export const absencesApi = {
  ...resource("/absences"),
  // Classes avec effectif, absents et retards du jour
  classes: (date) => api.get("/absences/classes/", { params: { date } }).then((r) => r.data),
  // Appel d'une classe : tous les élèves inscrits et leur état du jour
  appel: (classe, date) => api.get("/absences/appel/", { params: { classe, date } }).then((r) => r.data),
  enregistrerAppel: (classe, date, lignes) => api.post("/absences/appel/", { classe, date, lignes }).then((r) => r.data),
};
export const sanctionsRecompensesApi = resource("/sanctions-recompenses");
export const cartesScolairesApi = {
  ...resource("/cartes-scolaires"),
  genererPourInscription: (inscription) =>
    api.post("/cartes-scolaires/generer_pour_inscription/", { inscription }).then((r) => r.data),
  genererPourEleve: (eleve) =>
    api.post("/cartes-scolaires/generer_pour_eleve/", { eleve }).then((r) => r.data),
  genererPourClasse: (classe) =>
    api.post("/cartes-scolaires/generer_pour_classe/", { classe }).then((r) => r.data),
  pdfPath: (id) => `/cartes-scolaires/${id}/pdf/`,
};

// --- Staff ----------------------------------------------------------------
export const employesApi = resource("/employes");
export const enseignantsApi = {
  ...resource("/enseignants"),
  moi: () => api.get("/enseignants/moi/").then((r) => r.data),
  exportExcelPath: () => "/enseignants/export_excel/",
  tableauDeBord: (id) => api.get(`/enseignants/${id}/tableau_de_bord/`).then((r) => r.data),
};
export const affectationsApi = resource("/affectations");
export const presencesEmployesApi = resource("/presences-employes");
export const documentsPedagogiquesApi = resource("/documents-pedagogiques");

// --- Academics --------------------------------------------------------
export const typesEvaluationApi = {
  ...resource("/types-evaluation"),
  initialiser: (etablissement) => api.post("/types-evaluation/initialiser/", { etablissement }).then((r) => r.data),
};
export const evaluationsApi = {
  ...resource("/evaluations"),
  carnet: (params) => api.get("/evaluations/carnet/", { params }).then((r) => r.data),
  saisirNotes: (id, notes) => api.post(`/evaluations/${id}/saisir_notes/`, { notes }).then((r) => r.data),
};
export const notesApi = resource("/notes");
export const moyennesMatieresApi = resource("/moyennes-matieres");
export const bulletinsApi = {
  ...resource("/bulletins"),
  calculer: (classe, periode) => api.post("/bulletins/calculer/", { classe, periode }).then((r) => r.data),
  pdfPath: (id) => `/bulletins/${id}/pdf/`,
  pdfPathA5: (id) => `/bulletins/${id}/pdf/?taille=a5`,
};
export const tableauxHonneurApi = resource("/tableaux-honneur");
/** Sujets de devoirs, compositions et examens : écrits ou déposés par l'enseignant, imprimés en A4 par l'administration. */
export const sujetsApi = {
  ...resource("/sujets"),
  // Toujours en multipart : le sujet peut contenir un fichier (PDF ou photo)
  create: (formData) => api.post("/sujets/", formData).then((r) => r.data),
  update: (id, formData) => api.patch(`/sujets/${id}/`, formData).then((r) => r.data),
  pdfPath: (id) => `/sujets/${id}/pdf/`,
  envoyer: (id) => api.post(`/sujets/${id}/envoyer/`).then((r) => r.data),
  imprime: (id) => api.post(`/sujets/${id}/imprime/`).then((r) => r.data),
};
/** Passage en classe supérieure : décisions de fin d'année et transfert vers l'année suivante. */
export const passagesApi = {
  vue: (params) => api.get("/passages/", { params }).then((r) => r.data),
  calculer: (annee) => api.post("/passages/calculer/", { annee }).then((r) => r.data),
  modifier: (id, decision, motif = "") => api.patch(`/passages/${id}/`, { decision, motif }).then((r) => r.data),
  transferer: (annee) => api.post("/passages/transferer/", { annee }).then((r) => r.data),
  annuler: (annee) => api.post("/passages/annuler/", { annee }).then((r) => r.data),
};
/** Tableau d'honneur des premiers de chaque classe (lu dans les bulletins) et son affiche. */
export const tableauHonneurApi = {
  laureats: (params) => api.get("/tableau-honneur/laureats/", { params }).then((r) => r.data),
  calculer: (periode) => api.post("/tableau-honneur/calculer/", { periode }).then((r) => r.data),
  affichePath: (periode, nombre, fichier = "png") => `/tableau-honneur/affiche/?periode=${periode}&nombre=${nombre}&fichier=${fichier}`,
  publier: (data) => api.post("/tableau-honneur/publier/", data).then((r) => r.data),
};
export const examensApi = resource("/examens");
export const exportsApi = {
  excelPath: (classe, periode) => `/exports/excel/?classe=${classe}&periode=${periode}`,
};

// --- Documents administratifs -----------------------------------------
export const documentsGeneresApi = {
  ...resource("/documents"),
  pdfPath: (id) => `/documents/${id}/pdf/`,
  // Même document pour toute une classe (ou les élèves cochés) : un seul PDF qui les rassemble
  genererClasse: (data) => api.post("/documents/generer_classe/", data, { responseType: "blob" }),
};

// --- Finance --------------------------------------------------------------
export const typesFraisApi = resource("/types-frais");
export const baremesFraisApi = resource("/baremes-frais");
export const boursesApi = resource("/bourses");
export const facturesApi = {
  ...resource("/factures"),
  pdfPath: (id) => `/factures/${id}/pdf/`,
  // Classes : effectif, factures non soldées et reste à recouvrer
  classes: () => api.get("/factures/classes/").then((r) => r.data),
  // Tous les élèves d'une classe avec ce qu'il leur reste à payer
  elevesClasse: (classe) => api.get("/factures/eleves_classe/", { params: { classe } }).then((r) => r.data),
  // Même facture pour plusieurs élèves d'une classe
  parClasse: (data) => api.post("/factures/par_classe/", data).then((r) => r.data),
};
export const paiementsApi = {
  ...resource("/paiements"),
  recuPath: (id) => `/paiements/${id}/recu/`,
};
export const dashboardFinancierApi = {
  get: (params) => api.get("/dashboard-financier/", { params }).then((r) => r.data),
};

// --- Paie -------------------------------------------------------------
export const elementsSalaireApi = resource("/elements-salaire");
export const contratsSalaireApi = resource("/contrats-salaire");
export const lignesBulletinPaieApi = resource("/lignes-bulletin-paie");
export const bulletinsPaieApi = {
  ...resource("/bulletins-paie"),
  recalculer: (id) => api.post(`/bulletins-paie/${id}/recalculer/`).then((r) => r.data),
  pdfPath: (id) => `/bulletins-paie/${id}/pdf/`,
};
export const avancesApi = resource("/avances");
export const dashboardPaieApi = {
  get: (params) => api.get("/dashboard-paie/", { params }).then((r) => r.data),
};

// --- Communication ----------------------------------------------------
export const messagesApi = {
  ...resource("/messages"),
  destinataires: () => api.get("/messages/destinataires/").then((r) => r.data),
  marquerLu: (id) => api.post(`/messages/${id}/marquer_lu/`).then((r) => r.data),
  nonLus: () => api.get("/messages/non_lus/").then((r) => r.data),
};
export const annoncesApi = resource("/annonces");
export const notificationsApi = {
  ...resource("/notifications"),
  marquerLu: (id) => api.post(`/notifications/${id}/marquer_lu/`).then((r) => r.data),
  toutMarquerLu: () => api.post("/notifications/tout_marquer_lu/").then((r) => r.data),
  nonLues: () => api.get("/notifications/non_lues/").then((r) => r.data),
};

// --- Reporting --------------------------------------------------------
export const statistiquesApi = {
  parClasse: (classe, periode) => api.get("/statistiques/par_classe/", { params: { classe, periode } }).then((r) => r.data),
  vueEnsemble: (params) => api.get("/statistiques/vue_ensemble_etablissement/", { params }).then((r) => r.data),
  exportExcelPath: (etablissement) => `/statistiques/export_excel/?etablissement=${etablissement}`,
  exportCsvPath: (etablissement) => `/statistiques/export_csv/?etablissement=${etablissement}`,
};
export const rapportsApi = resource("/rapports");

// --- Console de l'équipe développeurs (invisible des établissements) ----
export const plateformeApi = {
  statistiques: () => api.get("/plateforme/statistiques/").then((r) => r.data),
  etablissements: {
    ...resource("/plateforme/etablissements"),
    remove: (id, confirmation) => api.delete(`/plateforme/etablissements/${id}/`, { params: { confirmation } }),
    activer: (id) => api.post(`/plateforme/etablissements/${id}/activer/`).then((r) => r.data),
    desactiver: (id, motif) => api.post(`/plateforme/etablissements/${id}/desactiver/`, { motif }).then((r) => r.data),
    historique: (id) => api.get(`/plateforme/etablissements/${id}/historique/`).then((r) => r.data),
    renouveler: (id, duree_mois) => api.post(`/plateforme/etablissements/${id}/renouveler/`, { duree_mois }).then((r) => r.data),
    notes: (id, notes) => api.patch(`/plateforme/etablissements/${id}/notes/`, { notes }).then((r) => r.data),
    ajouterAdministrateur: (id, data) => api.post(`/plateforme/etablissements/${id}/ajouter_administrateur/`, data).then((r) => r.data),
  },
  equipe: resource("/plateforme/equipe"),
  journal: resource("/plateforme/journal"),
  demandes: {
    ...resource("/plateforme/demandes"),
    notifications: () => api.get("/plateforme/demandes/notifications/").then((r) => r.data),
    prendreEnCharge: (id, forcer = false) => api.post(`/plateforme/demandes/${id}/prendre_en_charge/`, { forcer }).then((r) => r.data),
    liberer: (id) => api.post(`/plateforme/demandes/${id}/liberer/`).then((r) => r.data),
  },
  inscriptionEquipe: (data) => api.post("/plateforme/inscription-equipe/", data).then((r) => r.data),
};
