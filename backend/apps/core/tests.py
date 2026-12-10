"""Tests du cloisonnement multi-établissements (apps/core/tenancy.py)."""
import datetime

from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.core.models import AnneeScolaire, Classe, CreneauEmploiDuTemps, Etablissement, Matiere, Niveau, Serie
from apps.students.models import Eleve, Inscription


def creer_etablissement(sigle):
    etab = Etablissement.objects.create(nom=f"École {sigle}", sigle=sigle)
    annee = AnneeScolaire.objects.create(
        etablissement=etab, libelle="2026-2027", est_courante=True,
        date_debut=datetime.date(2026, 10, 1), date_fin=datetime.date(2027, 7, 31),
    )
    niveau = Niveau.objects.create(etablissement=etab, nom="6e", cycle="secondaire_1", ordre=1)
    classe = Classe.objects.create(etablissement=etab, annee_scolaire=annee, niveau=niveau, nom=f"6e {sigle}")
    eleve = Eleve.objects.create(etablissement=etab, nom="ELEVE", prenom=sigle, sexe="M", date_naissance=datetime.date(2012, 1, 1))
    return etab, classe, eleve


class CloisonnementEtablissementsTests(TestCase):
    def setUp(self):
        self.etab_a, self.classe_a, self.eleve_a = creer_etablissement("AAA")
        self.etab_b, self.classe_b, self.eleve_b = creer_etablissement("BBB")
        self.admin_a = User.objects.create_user(
            email="admin.a@test.ml", password="x", role="admin", first_name="A", last_name="A",
            etablissement_courant=self.etab_a,
        )
        self.admin_a.etablissements.add(self.etab_a)
        self.client = APIClient(HTTP_HOST="localhost")
        self.client.force_authenticate(self.admin_a)

    def test_ne_voit_que_les_donnees_de_son_etablissement(self):
        eleves = self.client.get("/api/v1/eleves/").data["results"]
        self.assertEqual([e["id"] for e in eleves], [str(self.eleve_a.id)])
        self.assertEqual(self.client.get(f"/api/v1/classes/{self.classe_b.id}/").status_code, 404)
        etabs = [e["sigle"] for e in self.client.get("/api/v1/etablissements/").data["results"]]
        self.assertEqual(etabs, ["AAA"])

    def test_creation_rattachee_automatiquement(self):
        r = self.client.post("/api/v1/eleves/", {
            "nom": "NOUVEL", "prenom": "Eleve", "sexe": "F", "date_naissance": "2012-02-02",
        }, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(Eleve.objects.get(nom="NOUVEL").etablissement, self.etab_a)

    def test_ecriture_vers_un_autre_etablissement_refusee(self):
        r = self.client.post("/api/v1/eleves/", {
            "nom": "X", "prenom": "Y", "sexe": "M", "date_naissance": "2012-01-01", "etablissement": self.etab_b.id,
        }, format="json")
        self.assertEqual(r.status_code, 403)
        # Élève de A inscrit dans une classe de B : refusé, rien n'est créé
        r = self.client.post("/api/v1/inscriptions/", {
            "eleve": str(self.eleve_a.id), "classe": self.classe_b.id, "annee_scolaire": self.classe_b.annee_scolaire_id,
        }, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertFalse(Inscription.objects.filter(eleve=self.eleve_a).exists())

    def test_bascule_limitee_aux_etablissements_accessibles(self):
        r = self.client.patch("/api/v1/auth/me/", {"etablissement_courant": self.etab_b.id}, format="json")
        self.assertEqual(r.status_code, 403)
        self.admin_a.etablissements.add(self.etab_b)
        r = self.client.patch("/api/v1/auth/me/", {"etablissement_courant": self.etab_b.id}, format="json")
        self.assertEqual(r.status_code, 200)
        eleves = self.client.get("/api/v1/eleves/").data["results"]
        self.assertEqual([e["id"] for e in eleves], [str(self.eleve_b.id)])

    def test_profil_ne_permet_pas_de_changer_son_role(self):
        eleve = User.objects.create_user(email="e@test.ml", password="x", role="eleve", first_name="E", last_name="E")
        client = APIClient(HTTP_HOST="localhost")
        client.force_authenticate(eleve)
        self.assertEqual(client.patch("/api/v1/auth/me/", {"role": "admin"}, format="json").status_code, 400)
        eleve.refresh_from_db()
        self.assertEqual(eleve.role, "eleve")


@override_settings(STORAGES={
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
})
class AssurerSuperutilisateurTests(TestCase):
    def test_cree_puis_met_a_jour_le_mot_de_passe(self):
        import os
        from unittest import mock

        from django.core.management import call_command

        # Un ancien compte « admin » ne doit pas bloquer la création
        User.objects.create_user(email="ancien@test.ml", password="x", username="admin")
        with mock.patch.dict(os.environ, {"DJANGO_SUPERUSER_EMAIL": "Chef@Test.ml", "DJANGO_SUPERUSER_PASSWORD": "Premier-mdp-1"}):
            call_command("assurer_superutilisateur", stdout=open(os.devnull, "w"))
        chef = User.objects.get(email__iexact="chef@test.ml")
        self.assertTrue(chef.is_superuser and chef.is_staff and chef.check_password("Premier-mdp-1"))
        with mock.patch.dict(os.environ, {"DJANGO_SUPERUSER_EMAIL": "chef@test.ml", "DJANGO_SUPERUSER_PASSWORD": "Nouveau-mdp-2"}):
            call_command("assurer_superutilisateur", stdout=open(os.devnull, "w"))
        chef.refresh_from_db()
        self.assertTrue(chef.check_password("Nouveau-mdp-2"))
        self.assertEqual(User.objects.filter(email__iexact="chef@test.ml").count(), 1)
        # Connexion réelle à /admin
        self.assertTrue(self.client.login(email="chef@test.ml", password="Nouveau-mdp-2"))
        self.assertEqual(self.client.get("/admin/", HTTP_HOST="localhost").status_code, 200)


class ListeMatieresTests(TestCase):
    def test_les_200_premieres_matieres_ajoutees(self):
        etab, _, _ = creer_etablissement("MAT")
        Matiere.objects.bulk_create([Matiere(etablissement=etab, nom=f"Matière {i:03d}") for i in range(230)])
        admin = User.objects.create_user(email="m@mat.ml", password="x", role="admin", etablissement_courant=etab)
        admin.etablissements.add(etab)
        client = APIClient(HTTP_HOST="localhost")
        client.force_authenticate(admin)
        r = client.get("/api/v1/matieres/", {"etablissement": etab.id})
        self.assertEqual(r.data["count"], 230)
        self.assertEqual(len(r.data["results"]), 200)
        self.assertEqual(r.data["results"][0]["nom"], "Matière 000")  # ordre d'ajout
        self.assertEqual(r.data["results"][-1]["nom"], "Matière 199")
        self.assertEqual(len(client.get("/api/v1/matieres/", {"page_size": 500}).data["results"]), 230)


class ListesClassesNiveauxSeriesTests(TestCase):
    """Page « Classes & Niveaux » : 100 derniers enregistrés, et aucune liste coupée à 25."""

    def test_100_derniers_et_liste_entiere(self):
        etab, classe, eleve = creer_etablissement("LST")
        creer_etablissement("AUT")  # un autre établissement ne doit jamais apparaître
        annee, niveau = classe.annee_scolaire, classe.niveau
        for i in range(129):
            Niveau.objects.create(etablissement=etab, nom=f"N{i:03d}", cycle="primaire", ordre=5)
            Serie.objects.create(niveau=niveau, nom=f"S{i:03d}")
            Classe.objects.create(etablissement=etab, annee_scolaire=annee, niveau=niveau, nom=f"C{i:03d}")
            Matiere.objects.create(etablissement=etab, nom=f"M{i:03d}")
        Inscription.objects.create(eleve=eleve, classe=classe, annee_scolaire=annee)
        admin = User.objects.create_user(email="l@lst.ml", password="x", role="admin", etablissement_courant=etab)
        admin.etablissements.add(etab)
        client = APIClient(HTTP_HOST="localhost")
        client.force_authenticate(admin)

        # (adresse, préfixe, total) : classes et niveaux comptent aussi celui de creer_etablissement
        for url, prefixe, total in [("classes", "C", 130), ("niveaux", "N", 130), ("series", "S", 129), ("matieres", "M", 129)]:
            with self.subTest(url):
                params = {"ordering": "-created_at,-id", "page_size": 100}
                p1 = client.get(f"/api/v1/{url}/", {**params, "page": 1}).data
                p2 = client.get(f"/api/v1/{url}/", {**params, "page": 2}).data
                self.assertEqual((p1["count"], len(p1["results"]), len(p2["results"])), (total, 100, total - 100))
                self.assertEqual(p1["results"][0]["nom"], f"{prefixe}128")  # le dernier enregistré en tête
                self.assertEqual(len({x["id"] for x in p1["results"] + p2["results"]}), total)  # ni doublon ni oubli
                # Menus déroulants : tout est renvoyé sans paramètre
                self.assertEqual(len(client.get(f"/api/v1/{url}/").data["results"]), total)

        classes = client.get("/api/v1/classes/").data["results"]
        self.assertEqual({c["nom"]: c["effectif_actuel"] for c in classes if c["effectif_actuel"]}, {classe.nom: 1})
        with CaptureQueriesContext(connection) as requetes:
            client.get("/api/v1/classes/", {"page_size": 100})
        self.assertLess(len(requetes), 10)  # et non une requête par classe


class ListeEmploisDuTempsTests(TestCase):
    def test_tous_les_creneaux_enregistres_sont_renvoyes(self):
        etab, classe, _ = creer_etablissement("EDT")
        autre_etab, autre_classe, _ = creer_etablissement("AUT")
        matiere = Matiere.objects.create(etablissement=etab, nom="Maths")
        autre_matiere = Matiere.objects.create(etablissement=autre_etab, nom="Maths")
        horaire = {"heure_debut": datetime.time(8), "heure_fin": datetime.time(10)}
        CreneauEmploiDuTemps.objects.bulk_create(
            [CreneauEmploiDuTemps(classe=classe, matiere=matiere, jour=i % 6, **horaire) for i in range(60)]
        )
        CreneauEmploiDuTemps.objects.create(classe=autre_classe, matiere=autre_matiere, jour=0, **horaire)
        admin = User.objects.create_user(email="e@edt.ml", password="x", role="admin", etablissement_courant=etab)
        admin.etablissements.add(etab)
        client = APIClient(HTTP_HOST="localhost")
        client.force_authenticate(admin)
        r = client.get("/api/v1/emplois-du-temps/", {"classe__etablissement": etab.id})
        self.assertEqual(r.data["count"], 60)
        self.assertEqual(len(r.data["results"]), 60)  # pas de coupure à 25, rien de l'autre établissement
