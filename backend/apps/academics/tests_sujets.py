"""Sujets d'évaluation : rédaction ou dépôt par l'enseignant, mise en page A4, impression par l'administration."""
import datetime
import io

import pypdfium2 as pdfium
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from PIL import Image
from rest_framework.test import APIClient

from apps.academics.models import SujetEvaluation
from apps.accounts.models import User
from apps.communication.models import Notification
from apps.core.models import Matiere, Periode
from apps.core.tests import creer_etablissement
from apps.staff.models import Enseignant
from apps.students.models import Inscription

URL = "/api/v1/sujets/"


def client_de(user):
    c = APIClient(HTTP_HOST="localhost")
    c.force_authenticate(user)
    return c


def pdf_de_test(pages=2):
    tampon = io.BytesIO()
    from reportlab.pdfgen import canvas

    c = canvas.Canvas(tampon)
    for i in range(pages):
        c.drawString(100, 700, f"Exercice {i + 1} : calculer 3 + 4")
        c.showPage()
    c.save()
    return tampon.getvalue()


class SujetsTests(TestCase):
    def setUp(self):
        self.etab, self.classe, eleve = creer_etablissement("SUJ")
        Inscription.objects.create(eleve=eleve, classe=self.classe, annee_scolaire=self.classe.annee_scolaire)
        self.periode = Periode.objects.create(annee_scolaire=self.classe.annee_scolaire, numero=1,
                                              date_debut=datetime.date(2026, 10, 1), date_fin=datetime.date(2026, 12, 20))
        self.maths = Matiere.objects.create(etablissement=self.etab, nom="Mathématiques", coefficient_defaut=4)

        def compte(email, role):
            u = User.objects.create_user(email=email, password="x", role=role, first_name="A", last_name=email[:4], etablissement_courant=self.etab)
            u.etablissements.add(self.etab)
            return u

        self.admin = compte("admin@suj.ml", "admin")
        self.surveillant = compte("surv@suj.ml", "surveillant")
        self.comptable = compte("compta@suj.ml", "comptable")
        self.prof = compte("prof@suj.ml", "enseignant")
        self.autre_prof = compte("autre@suj.ml", "enseignant")
        Enseignant.objects.create(etablissement=self.etab, user=self.prof, nom="DIARRA", prenom="Oumar")
        Enseignant.objects.create(etablissement=self.etab, user=self.autre_prof, nom="TOURE", prenom="Awa")
        self.eleve_user = User.objects.create_user(email="eleve@suj.ml", password="x", role="eleve")

    def creer(self, client=None, **extra):
        donnees = {"classe": self.classe.id, "matiere": self.maths.id, "periode": self.periode.id, "type_sujet": "composition",
                   "date_epreuve": "2026-12-08", "duree": "2 heures", "consignes": "Calculatrice interdite.",
                   "contenu": "# Exercice 1\nRésoudre x² − 5x + 6 = 0.\n\n# Exercice 2\nCalculer √49 et 2π ≈ ?", **extra}
        return (client or client_de(self.prof)).post(URL, donnees, format="multipart")

    def test_redaction_envoi_et_impression(self):
        r = self.creer()
        self.assertEqual(r.status_code, 201, r.data)
        sujet = SujetEvaluation.objects.get()
        self.assertEqual((sujet.enseignant.nom, sujet.statut, sujet.etablissement), ("DIARRA", "brouillon", self.etab))
        self.assertEqual(r.data["intitule"], "Composition — Trimestre 1")
        self.assertEqual(r.data["effectif"], 1)

        # Brouillon : invisible pour l'administration, le surveillant et les autres enseignants
        for u in (self.admin, self.surveillant, self.autre_prof):
            self.assertEqual(client_de(u).get(URL).data["count"], 0, u.role)
        # Le PDF A4 se génère pour l'enseignant (aperçu)
        r = client_de(self.prof).get(f"{URL}{sujet.id}/pdf/")
        self.assertEqual(r.status_code, 200)
        doc = pdfium.PdfDocument(b"".join(r.streaming_content))
        largeur, hauteur = doc[0].get_size()
        self.assertEqual((round(largeur), round(hauteur)), (595, 842))  # A4 en points
        texte = doc[0].get_textpage().get_text_range()
        for attendu in ("ÉCOLE SUJ", "COMPOSITION — TRIMESTRE 1", "Mathématiques", "Calculatrice interdite", "x²", "√49", "Page 1 / 1"):
            self.assertIn(attendu, texte)

        r = client_de(self.prof).post(f"{URL}{sujet.id}/envoyer/")
        self.assertEqual(r.data["statut"], "envoye")
        self.assertEqual(set(Notification.objects.values_list("destinataire__email", flat=True)), {"admin@suj.ml", "surv@suj.ml"})
        self.assertEqual(client_de(self.surveillant).get(URL).data["count"], 1)
        self.assertEqual(client_de(self.surveillant).get(f"{URL}{sujet.id}/pdf/").status_code, 200)

        # Le surveillant ne modifie pas le sujet, mais le marque imprimé
        self.assertEqual(client_de(self.surveillant).patch(f"{URL}{sujet.id}/", {"duree": "3 h"}, format="multipart").status_code, 403)
        r = client_de(self.surveillant).post(f"{URL}{sujet.id}/imprime/")
        self.assertEqual((r.data["statut"], r.data["imprime_par_nom"]), ("imprime", "A surv"))
        # Imprimé : plus de modification ni de suppression
        self.assertEqual(client_de(self.prof).patch(f"{URL}{sujet.id}/", {"duree": "3 h"}, format="multipart").status_code, 403)
        self.assertEqual(client_de(self.prof).delete(f"{URL}{sujet.id}/").status_code, 403)

    def test_depot_pdf_et_photo(self):
        r = self.creer(contenu="", fichier=SimpleUploadedFile("sujet.pdf", pdf_de_test(2), content_type="application/pdf"))
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data["a_un_fichier"])
        r = client_de(self.prof).get(f"{URL}{r.data['id']}/pdf/")
        doc = pdfium.PdfDocument(b"".join(r.streaming_content))
        self.assertGreaterEqual(len(doc), 2)  # chaque page du PDF déposé, réduite au format A4

        tampon = io.BytesIO()
        Image.new("RGB", (1200, 1700), "white").save(tampon, format="JPEG")
        r = self.creer(contenu="", fichier=SimpleUploadedFile("photo.jpg", tampon.getvalue(), content_type="image/jpeg"))
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(client_de(self.prof).get(f"{URL}{r.data['id']}/pdf/").status_code, 200)

    def test_refus(self):
        r = self.creer(contenu="")
        self.assertIn("contenu", r.data)
        r = self.creer(contenu="", fichier=SimpleUploadedFile("sujet.docx", b"PK\x03\x04 word", content_type="application/msword"))
        self.assertIn("Word", str(r.data["fichier"]))
        # Élève, parent, comptable : aucun accès
        for u in (self.eleve_user, self.comptable):
            self.assertEqual(client_de(u).get(URL).status_code, 403)
            self.assertEqual(self.creer(client=client_de(u)).status_code, 403)
        # Une classe d'un autre établissement est refusée
        _, autre_classe, _ = creer_etablissement("AUT")
        self.assertEqual(self.creer(classe=autre_classe.id, periode="").status_code, 403)
