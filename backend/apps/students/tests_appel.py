"""Tests de l'appel par classe (Absences & retards)."""
import datetime

from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.core.tests import creer_etablissement
from apps.students.models import Absence, Inscription
from apps.students.tests import ElevesTestsBase

JOUR = "2026-11-30"


class AppelParClasseTests(ElevesTestsBase):
    def appel(self, classe=None, **params):
        return self.client.get("/api/v1/absences/appel/", {"classe": (classe or self.classe_a).id, "date": JOUR, **params})

    def test_liste_complete_de_la_classe(self):
        r = self.appel()
        self.assertEqual(r.status_code, 200, r.data)
        # 1 élève de départ + 20 élèves NOMxx dans la classe A (voir ElevesTestsBase)
        self.assertEqual(r.data["effectif"], 21)
        self.assertEqual(len(r.data["eleves"]), 21)
        self.assertTrue(all(e["statut"] == "present" for e in r.data["eleves"]))
        self.assertEqual(self.appel(self.classe_b).data["effectif"], 10)

    def test_enregistrer_puis_corriger_l_appel(self):
        eleves = self.appel().data["eleves"]
        lignes = [{"inscription": e["inscription"], "statut": "present"} for e in eleves]
        lignes[0].update(statut="absence", motif="Malade")
        lignes[1].update(statut="retard", duree_minutes_retard=15)
        r = self.client.post("/api/v1/absences/appel/", {"classe": self.classe_a.id, "date": JOUR, "lignes": lignes}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data["absents"], r.data["retards"]), (1, 1))
        self.assertEqual(Absence.objects.filter(date=JOUR).count(), 2)
        retard = Absence.objects.get(type_evenement="retard")
        self.assertEqual((retard.duree_minutes_retard, retard.signale_par), (15, self.admin))

        # Deuxième appel du même jour : l'absent est finalement présent, le retard devient absence justifiée
        lignes[0]["statut"] = "present"
        lignes[1].update(statut="absence", justifiee=True)
        r = self.client.post("/api/v1/absences/appel/", {"classe": self.classe_a.id, "date": JOUR, "lignes": lignes}, format="json")
        self.assertEqual((r.data["absents"], r.data["retards"]), (1, 0))
        seule = Absence.objects.get(date=JOUR)
        self.assertEqual((seule.type_evenement, seule.justifiee, seule.duree_minutes_retard), ("absence", True, None))

        # Résumé par classe : effectif et absents du jour
        classes = self.client.get("/api/v1/absences/classes/", {"date": JOUR}).data["classes"]
        a = next(c for c in classes if c["id"] == self.classe_a.id)
        self.assertEqual((a["effectif"], a["absents"], a["retards"]), (21, 1, 0))
        # Historique filtré par classe
        self.assertEqual(self.client.get("/api/v1/absences/", {"inscription__classe": self.classe_b.id}).data["count"], 0)

    def test_eleve_d_une_autre_classe_ignore(self):
        autre = Inscription.objects.filter(classe=self.classe_b).first()
        lignes = [{"inscription": str(autre.pk), "statut": "absence"}]
        self.client.post("/api/v1/absences/appel/", {"classe": self.classe_a.id, "date": JOUR, "lignes": lignes}, format="json")
        self.assertFalse(Absence.objects.exists())

    def test_cloisonnement_et_droits(self):
        _, classe_ailleurs, _ = creer_etablissement("AIL")
        self.assertEqual(self.appel(classe_ailleurs).status_code, 404)
        self.assertEqual(self.client.get("/api/v1/absences/appel/", {"classe": "x"}).status_code, 400)
        self.assertEqual(self.appel(date="30/11/2026").status_code, 400)

        prof = User.objects.create_user(email="prof@csm.ml", password="x", role="enseignant", etablissement_courant=self.etab)
        prof.etablissements.add(self.etab)
        parent = User.objects.create_user(email="parent@csm.ml", password="x", role="parent")
        client = APIClient(HTTP_HOST="localhost")
        client.force_authenticate(prof)
        self.assertEqual(client.get("/api/v1/absences/appel/", {"classe": self.classe_a.id}).status_code, 200)
        client.force_authenticate(parent)
        self.assertEqual(client.get("/api/v1/absences/appel/", {"classe": self.classe_a.id}).status_code, 403)
        self.assertEqual(client.get("/api/v1/absences/classes/").status_code, 403)

    def test_grande_classe_liste_complete(self):
        """Plus de 300 élèves dans une classe : tous sont renvoyés, sans pagination."""
        from apps.students.models import Eleve

        eleves = Eleve.objects.bulk_create([
            Eleve(etablissement=self.etab, nom=f"GRAND{i:03d}", prenom="Ali", sexe="M", matricule=f"GS-GRD-{i:04d}",
                  date_naissance=datetime.date(2010, 1, 1) + datetime.timedelta(days=i))
            for i in range(320)
        ])
        Inscription.objects.bulk_create([
            Inscription(eleve=e, classe=self.classe_b, annee_scolaire=self.classe_b.annee_scolaire) for e in eleves
        ])
        with self.assertNumQueries(4):  # nombre de requêtes constant, quel que soit l'effectif
            r = self.appel(self.classe_b)
        self.assertEqual((r.data["effectif"], len(r.data["eleves"])), (330, 330))
        a = next(c for c in self.client.get("/api/v1/absences/classes/").data["classes"] if c["id"] == self.classe_b.id)
        self.assertEqual(a["effectif"], 330)

    def test_date_par_defaut_aujourd_hui(self):
        r = self.client.get("/api/v1/absences/classes/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["date"], datetime.date.today())
