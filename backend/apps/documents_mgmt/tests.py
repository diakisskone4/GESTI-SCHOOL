"""Documents administratifs : génération par classe et listes complètes."""
import datetime

import pypdfium2 as pdfium
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.core.tests import creer_etablissement
from apps.documents_mgmt.models import DocumentGenere
from apps.staff.models import Employe
from apps.students.models import Eleve, Inscription

URL = "/api/v1/documents/"


class DocumentsParClasseTests(TestCase):
    def setUp(self):
        self.etab, self.classe, eleve = creer_etablissement("DOC")
        self.autre_etab, self.autre_classe, _ = creer_etablissement("AUT")
        self.eleves = [eleve]
        Inscription.objects.create(eleve=eleve, classe=self.classe, annee_scolaire=self.classe.annee_scolaire)
        for i in range(29):
            e = Eleve.objects.create(etablissement=self.etab, nom=f"NOM{i:02d}", prenom="Awa", sexe="F",
                                     date_naissance=datetime.date(2012, 1, 1))
            Inscription.objects.create(eleve=e, classe=self.classe, annee_scolaire=self.classe.annee_scolaire)
            self.eleves.append(e)
        self.admin = User.objects.create_user(email="admin@doc.ml", password="x", role="admin", first_name="A", last_name="B",
                                              etablissement_courant=self.etab)
        self.admin.etablissements.add(self.etab)
        self.client = APIClient(HTTP_HOST="localhost")
        self.client.force_authenticate(self.admin)

    def test_toute_la_classe_dans_un_seul_pdf(self):
        r = self.client.post(URL + "generer_classe/", {
            "classe": self.classe.id, "type_document": "convocation_reunion",
            "date_evenement": "2027-01-15", "lieu_evenement": "la salle de réunion", "objet": "Réunion des parents",
        }, format="json")
        self.assertEqual(r.status_code, 200, getattr(r, "data", None))
        self.assertEqual(r["X-Documents-Generes"], "30")
        pdf = pdfium.PdfDocument(b"".join(r.streaming_content))
        self.assertEqual(len(pdf), 30)
        self.assertEqual(DocumentGenere.objects.filter(type_document="convocation_reunion").count(), 30)
        self.assertEqual(DocumentGenere.objects.filter(inscription__classe=self.classe).count(), 30)
        # Liste filtrée par onglet et par classe, toutes les lignes sur une page
        liste = self.client.get(URL, {"categorie": "eleve", "classe": self.classe.id, "page_size": 5000}).data
        self.assertEqual(liste["count"], 30)
        self.assertEqual(len(liste["results"]), 30)
        self.assertEqual(self.client.get(URL, {"categorie": "employe"}).data["count"], 0)

    def test_eleves_choisis_seulement(self):
        choisis = [str(e.id) for e in self.eleves[:3]]
        r = self.client.post(URL + "generer_classe/", {"classe": self.classe.id, "type_document": "certificat_frequentation",
                                                       "eleves": choisis}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r["X-Documents-Generes"], "3")
        self.assertEqual(set(DocumentGenere.objects.values_list("eleve_id", flat=True)), {e.id for e in self.eleves[:3]})

    def test_refus(self):
        # Document employé, classe d'un autre établissement, classe vide de ce choix
        r = self.client.post(URL + "generer_classe/", {"classe": self.classe.id, "type_document": "attestation_travail"}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.post(URL + "generer_classe/", {"classe": self.autre_classe.id, "type_document": "certificat_frequentation"}, format="json")
        self.assertEqual(r.status_code, 404)
        r = self.client.post(URL + "generer_classe/", {"classe": self.classe.id, "type_document": "certificat_frequentation",
                                                       "eleves": ["00000000-0000-0000-0000-000000000000"]}, format="json")
        self.assertEqual(r.status_code, 400)
        comptable = User.objects.create_user(email="c@doc.ml", password="x", role="comptable", etablissement_courant=self.etab)
        comptable.etablissements.add(self.etab)
        c = APIClient(HTTP_HOST="localhost")
        c.force_authenticate(comptable)
        self.assertEqual(c.post(URL + "generer_classe/", {"classe": self.classe.id, "type_document": "certificat_frequentation"},
                                format="json").status_code, 403)
        self.assertEqual(DocumentGenere.objects.count(), 0)

    def test_liste_complete_des_employes(self):
        for i in range(60):
            Employe.objects.create(etablissement=self.etab, nom=f"EMP{i:03d}", prenom="X", type_employe="administratif")
        r = self.client.get("/api/v1/employes/", {"page_size": 5000})
        self.assertEqual(len(r.data["results"]), 60)
