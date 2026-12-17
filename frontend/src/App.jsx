import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import ProtectedRoute from "./routes/ProtectedRoute";
import InstallPrompt from "./components/InstallPrompt";
import DashboardLayout from "./components/layout/DashboardLayout";

import Login from "./pages/auth/Login";

// Chaque écran est téléchargé à la première ouverture (et non tous au démarrage)
const Register = lazy(() => import("./pages/auth/Register"));
const DashboardRouter = lazy(() => import("./pages/dashboard/DashboardRouter"));
const EtablissementsPage = lazy(() => import("./pages/core/EtablissementsPage"));
const ClassesPage = lazy(() => import("./pages/core/ClassesPage"));
const AnneesScolairesPage = lazy(() => import("./pages/core/AnneesScolairesPage"));
const PeriodesPage = lazy(() => import("./pages/core/PeriodesPage"));
const EmploiDuTempsPage = lazy(() => import("./pages/core/EmploiDuTempsPage"));
const ElevesPage = lazy(() => import("./pages/students/ElevesPage"));
const EleveDetailPage = lazy(() => import("./pages/students/EleveDetailPage"));
const AbsencesPage = lazy(() => import("./pages/students/AbsencesPage"));
const CartesScolairesPage = lazy(() => import("./pages/students/CartesScolairesPage"));
const LiensParentsElevesPage = lazy(() => import("./pages/students/LiensParentsElevesPage"));
const EnseignantsPage = lazy(() => import("./pages/staff/EnseignantsPage"));
const BulletinsPage = lazy(() => import("./pages/academics/BulletinsPage"));
const TableauHonneurPage = lazy(() => import("./pages/academics/TableauHonneurPage"));
const PassagesPage = lazy(() => import("./pages/academics/PassagesPage"));
const SujetsPage = lazy(() => import("./pages/academics/SujetsPage"));
const DocumentsPage = lazy(() => import("./pages/documents/DocumentsPage"));
const FacturesPage = lazy(() => import("./pages/finance/FacturesPage"));
const PaiePage = lazy(() => import("./pages/payroll/PaiePage"));
const MessagesPage = lazy(() => import("./pages/communication/MessagesPage"));
const AnnoncesPage = lazy(() => import("./pages/communication/AnnoncesPage"));
const StatistiquesPage = lazy(() => import("./pages/reporting/StatistiquesPage"));
const ProfilePage = lazy(() => import("./pages/profile/ProfilePage"));
const UtilisateursPage = lazy(() => import("./pages/accounts/UtilisateursPage"));
const ArchivesPage = lazy(() => import("./pages/donnees/ArchivesPage"));
const CorbeillePage = lazy(() => import("./pages/donnees/CorbeillePage"));
const AccesSuspendu = lazy(() => import("./pages/auth/AccesSuspendu"));

// Console de l'équipe développeurs : chargée à part, jamais incluse dans le code des établissements
const ConsoleLayout = lazy(() => import("./pages/console/ConsoleLayout"));
const ConsoleDashboard = lazy(() => import("./pages/console/ConsoleDashboard"));
const ConsoleEtablissements = lazy(() => import("./pages/console/ConsoleEtablissements"));
const ConsoleEquipe = lazy(() => import("./pages/console/ConsoleEquipe"));
const ConsoleDemandes = lazy(() => import("./pages/console/ConsoleDemandes"));
const InscriptionEquipe = lazy(() => import("./pages/console/InscriptionEquipe"));

const ADMIN_ROLES = ["admin", "superadmin"];
const FINANCE_ROLES = ["admin", "superadmin", "comptable"];
const ACADEMIC_ROLES = ["admin", "superadmin", "enseignant"];
const VIE_SCOLAIRE_ROLES = [...ACADEMIC_ROLES, "surveillant"];

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Suspense fallback={null}>
          <Routes>
            <Route path="/connexion" element={<Login />} />
            <Route path="/acces-suspendu" element={<AccesSuspendu />} />
            {/* Inscription privée de l'équipe (adresse non référencée, code d'invitation exigé) */}
            <Route path="/equipe/inscription" element={<InscriptionEquipe />} />

            <Route element={<ProtectedRoute espace="console" />}>
              <Route element={<ConsoleLayout />}>
                <Route path="/console" element={<ConsoleDashboard />} />
                <Route path="/console/etablissements" element={<ConsoleEtablissements />} />
                <Route path="/console/equipe" element={<ConsoleEquipe />} />
                <Route path="/console/demandes" element={<ConsoleDemandes />} />
              </Route>
            </Route>
            <Route path="/inscription" element={<Register />} />
            <Route path="/inscription/:role" element={<Register />} />

            <Route element={<ProtectedRoute />}>
              <Route element={<DashboardLayout />}>
                <Route path="/" element={<DashboardRouter />} />
                <Route path="/profil" element={<ProfilePage />} />
                <Route path="/messages" element={<MessagesPage />} />
                <Route path="/annonces" element={<AnnoncesPage />} />

                <Route element={<ProtectedRoute roles={ADMIN_ROLES} />}>
                  <Route path="/etablissements" element={<EtablissementsPage />} />
                  <Route path="/utilisateurs" element={<UtilisateursPage />} />
                  <Route path="/classes" element={<ClassesPage />} />
                  <Route path="/annees-scolaires" element={<AnneesScolairesPage />} />
                  <Route path="/periodes" element={<PeriodesPage />} />
                  <Route path="/emploi-du-temps" element={<EmploiDuTempsPage />} />
                  <Route path="/eleves" element={<ElevesPage />} />
                  <Route path="/eleves/:id" element={<EleveDetailPage />} />
                  <Route path="/liens-parents-eleves" element={<LiensParentsElevesPage />} />
                  <Route path="/enseignants" element={<EnseignantsPage />} />
                  <Route path="/cartes-scolaires" element={<CartesScolairesPage />} />
                  <Route path="/documents" element={<DocumentsPage />} />
                  <Route path="/statistiques" element={<StatistiquesPage />} />
                  <Route path="/archives" element={<ArchivesPage />} />
                  <Route path="/corbeille" element={<CorbeillePage />} />
                </Route>

                <Route element={<ProtectedRoute roles={ACADEMIC_ROLES} />}>
                  <Route path="/academique/bulletins" element={<BulletinsPage />} />
                  <Route path="/tableau-honneur" element={<TableauHonneurPage />} />
                  <Route path="/passages" element={<PassagesPage />} />
                </Route>

                <Route element={<ProtectedRoute roles={VIE_SCOLAIRE_ROLES} />}>
                  <Route path="/absences" element={<AbsencesPage />} />
                  <Route path="/sujets" element={<SujetsPage />} />
                </Route>

                <Route element={<ProtectedRoute roles={FINANCE_ROLES} />}>
                  <Route path="/finance/factures" element={<FacturesPage />} />
                  <Route path="/paie" element={<PaiePage />} />
                </Route>
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
          <InstallPrompt />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
