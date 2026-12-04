"""Facturation par classe et listes complètes (factures, employés, bulletins de paie)."""
import datetime
from decimal import Decimal

from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.core.tests import creer_etablissement
from apps.finance.models import FactureFrais, Paiement, TypeFrais
from apps.payroll.models import BulletinPaie
from apps.staff.models import Employe
from apps.students.models import Inscription
from apps.students.tests import ElevesTestsBase


class FacturationParClasseTests(ElevesTestsBase):
    def setUp(self):
        super().setUp()
        self.scolarite = TypeFrais.objects.create(etablissement=self.etab, nom="Scolarité")
        self.comptable = User.objects.create_user(email="compta@csm.ml", password="x", role="comptable", etablissement_courant=self.etab)
        self.comptable.etablissements.add(self.etab)
        self.client.force_authenticate(self.comptable)

    def facturer(self, classe, inscriptions, **extra):
        return self.client.post("/api/v1/factures/par_classe/", {
            "classe": classe.id, "inscriptions": inscriptions, "type_frais": self.scolarite.id,
            "montant_du": "45000", "date_echeance": "2026-12-31", "libelle": "Scolarité T1", **extra,
        }, format="json")

    def test_liste_complete_et_facturation_de_toute_la_classe(self):
        r = self.client.get("/api/v1/factures/eleves_classe/", {"classe": self.classe_a.id})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data["effectif"], len(r.data["eleves"])), (21, 21))

        tous = [e["inscription"] for e in r.data["eleves"]]
        r = self.facturer(self.classe_a, tous)
        self.assertEqual((r.status_code, r.data["creees"]), (201, 21))
        self.assertEqual(FactureFrais.objects.filter(inscription__classe=self.classe_a).count(), 21)

        # Un paiement partiel réduit le reste à payer de l'élève et de la classe
        facture = FactureFrais.objects.filter(inscription__classe=self.classe_a).first()
        Paiement.objects.create(facture=facture, montant=Decimal("15000"), mode_paiement="especes")
        eleves = self.client.get("/api/v1/factures/eleves_classe/", {"classe": self.classe_a.id}).data["eleves"]
        e = next(x for x in eleves if x["inscription"] == str(facture.inscription_id))
        self.assertEqual((e["factures_ouvertes"], e["reste"]), (1, 30000.0))
        classes = self.client.get("/api/v1/factures/classes/").data["classes"]
        a = next(c for c in classes if c["id"] == self.classe_a.id)
        self.assertEqual((a["effectif"], a["factures_ouvertes"], a["reste"]), (21, 21, 21 * 45000.0 - 15000))
        b = next(c for c in classes if c["id"] == self.classe_b.id)
        self.assertEqual((b["effectif"], b["factures_ouvertes"], b["reste"]), (10, 0, 0))

        # Liste des factures : filtre par classe et toutes les lignes sur une page
        r = self.client.get("/api/v1/factures/", {"inscription__classe": self.classe_a.id, "page_size": 100})
        self.assertEqual((r.data["count"], len(r.data["results"])), (21, 21))
        self.assertEqual(r.data["results"][0]["classe_nom"], self.classe_a.nom)

    def test_eleves_hors_classe_et_autre_etablissement_refuses(self):
        autre = str(Inscription.objects.filter(classe=self.classe_b).first().pk)
        self.assertEqual(self.facturer(self.classe_a, [autre]).status_code, 400)
        _, classe_ailleurs, _ = creer_etablissement("AIL")
        self.assertEqual(self.client.get("/api/v1/factures/eleves_classe/", {"classe": classe_ailleurs.id}).status_code, 404)
        frais_ailleurs = TypeFrais.objects.create(etablissement=classe_ailleurs.etablissement, nom="Autre")
        une = [str(Inscription.objects.filter(classe=self.classe_a).first().pk)]
        self.assertEqual(self.facturer(self.classe_a, une, type_frais=frais_ailleurs.id).status_code, 403)
        self.assertFalse(FactureFrais.objects.exists())

    def test_reserve_a_l_administration_et_a_la_comptabilite(self):
        prof = User.objects.create_user(email="prof@csm.ml", password="x", role="enseignant", etablissement_courant=self.etab)
        client = APIClient(HTTP_HOST="localhost")
        client.force_authenticate(prof)
        self.assertEqual(client.get("/api/v1/factures/classes/").status_code, 403)
        self.assertEqual(client.get("/api/v1/factures/eleves_classe/", {"classe": self.classe_a.id}).status_code, 403)


class ListesCompletesPaieTests(ElevesTestsBase):
    def test_tous_les_employes_et_tous_les_bulletins_du_mois(self):
        employes = Employe.objects.bulk_create([
            Employe(etablissement=self.etab, nom=f"EMP{i:03d}", prenom="Awa", matricule=f"EMPT{i:04d}", type_employe="administratif")
            for i in range(60)
        ])
        BulletinPaie.objects.bulk_create([
            BulletinPaie(employe=e, mois=11, annee=2026, salaire_base=Decimal("100000")) for e in employes
        ])
        r = self.client.get("/api/v1/employes/", {"page_size": 5000})
        self.assertEqual((r.data["count"], len(r.data["results"])), (60, 60))
        r = self.client.get("/api/v1/bulletins-paie/", {"mois": 11, "annee": 2026, "page_size": 5000})
        self.assertEqual((r.data["count"], len(r.data["results"])), (60, 60))
        # Sans page_size, la pagination par défaut reste de 25
        self.assertEqual(len(self.client.get("/api/v1/employes/").data["results"]), 25)
