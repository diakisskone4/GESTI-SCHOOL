"""Mise en page A4 des sujets d'évaluation (devoirs, compositions, examens trimestriels).

Première page : en-tête de l'établissement (le même que les documents administratifs), titre de
l'épreuve, tableau Classe / Matière / Durée..., consignes encadrées, puis le sujet. Pages suivantes :
rappel de l'épreuve en haut et numéro de page en bas.

Le sujet est soit écrit dans l'application (texte : une ligne commençant par « # » devient un titre),
soit déposé en PDF ou en photo : chaque page est alors réduite pour tenir dans la feuille A4.
"""
import io
import os
from xml.sax.saxutils import escape

from django.utils import timezone
from PIL import Image as PILImage, ImageOps
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import BaseDocTemplate, Flowable, Frame, PageTemplate, Paragraph, Spacer, Table, TableStyle

from apps.core.pdf_utils import _dessiner_entete_document

LARGEUR, HAUTEUR = A4
MARGE = 18 * mm
BLEU = colors.HexColor("#0c3d78")
GRIS = colors.HexColor("#475569")
FILET = colors.HexColor("#cbd5e1")

TYPES_ACCEPTES = {"application/pdf": "pdf", "image/jpeg": "image", "image/png": "image", "image/webp": "image"}
TAILLE_MAX = 10 * 1024 * 1024
PAGES_MAX = 20

# Police libre couvrant les accents et les symboles mathématiques (√, π, ≤, ², °, Δ…)
_POLICES = os.path.join(os.path.dirname(__file__), "polices")
_police_prete = False


def _polices():
    global _police_prete
    if not _police_prete:
        pdfmetrics.registerFont(TTFont("Sujet", os.path.join(_POLICES, "DejaVuSans.ttf")))
        pdfmetrics.registerFont(TTFont("Sujet-Gras", os.path.join(_POLICES, "DejaVuSans-Bold.ttf")))
        pdfmetrics.registerFont(TTFont("Sujet-Italique", os.path.join(_POLICES, "DejaVuSans-Oblique.ttf")))
        pdfmetrics.registerFontFamily("Sujet", normal="Sujet", bold="Sujet-Gras", italic="Sujet-Italique", boldItalic="Sujet-Gras")
        _police_prete = True


def _styles():
    _polices()
    return {
        "titre": ParagraphStyle("titre", fontName="Sujet-Gras", fontSize=15.5, leading=19, alignment=TA_CENTER, textColor=BLEU),
        "matiere": ParagraphStyle("matiere", fontName="Sujet-Gras", fontSize=12.5, leading=16, alignment=TA_CENTER, spaceBefore=2),
        "info": ParagraphStyle("info", fontName="Sujet", fontSize=9.5, leading=12.5),
        "consignes": ParagraphStyle("consignes", fontName="Sujet-Italique", fontSize=10, leading=14),
        "intertitre": ParagraphStyle("intertitre", fontName="Sujet-Gras", fontSize=12, leading=16, spaceBefore=10, spaceAfter=4, textColor=BLEU),
        "texte": ParagraphStyle("texte", fontName="Sujet", fontSize=11, leading=16, spaceAfter=7),
    }


# ---------------------------------------------------------------------------
# Fichier déposé : vérification et conversion en images de pages
# ---------------------------------------------------------------------------
class FichierRefuse(ValueError):
    pass


def verifier_fichier(nom, contenu):
    """Type MIME du fichier (PDF ou image) s'il peut être mis en page, sinon FichierRefuse."""
    if not contenu:
        raise FichierRefuse("Le fichier est vide.")
    if len(contenu) > TAILLE_MAX:
        raise FichierRefuse("Le fichier dépasse 10 Mo.")
    if contenu[:5] == b"%PDF-":
        import pypdfium2 as pdfium

        try:
            nb = len(pdfium.PdfDocument(contenu))
        except Exception as exc:  # noqa: BLE001 - PDF abîmé ou protégé
            raise FichierRefuse("Ce PDF ne peut pas être lu (abîmé ou protégé par un mot de passe).") from exc
        if nb > PAGES_MAX:
            raise FichierRefuse(f"Le PDF compte {nb} pages : {PAGES_MAX} au maximum.")
        return "application/pdf"
    try:
        image = PILImage.open(io.BytesIO(contenu))
        image.verify()
    except Exception as exc:  # noqa: BLE001
        extension = os.path.splitext(nom or "")[1].lower()
        if extension in (".doc", ".docx", ".odt"):
            raise FichierRefuse("Les fichiers Word ne sont pas acceptés : enregistrez le sujet en PDF depuis Word, ou photographiez-le.") from exc
        raise FichierRefuse("Déposez le sujet en PDF ou en photo (JPG, PNG, WEBP).") from exc
    type_mime = PILImage.MIME.get(image.format)
    if type_mime not in TYPES_ACCEPTES:
        raise FichierRefuse("Déposez le sujet en PDF ou en photo (JPG, PNG, WEBP).")
    return type_mime


def _pages_du_fichier(contenu, type_mime):
    """Une image (PIL, RVB) par page du fichier déposé."""
    if type_mime == "application/pdf":
        import pypdfium2 as pdfium

        document = pdfium.PdfDocument(contenu)
        return [document[i].render(scale=200 / 72).to_pil().convert("RGB") for i in range(len(document))]
    image = ImageOps.exif_transpose(PILImage.open(io.BytesIO(contenu))).convert("RGB")
    image.thumbnail((2480, 2480))  # 200 ppp sur une page A4 suffisent à l'impression
    return [image]


class ImageAjustee(Flowable):
    """Image réduite pour tenir dans la place disponible, sans jamais être agrandie ni déformée.
    S'il reste trop peu de place sur la page, elle passe entière à la page suivante."""

    def __init__(self, image, hauteur_page_pleine):
        super().__init__()
        self.image = image
        self.hauteur_page_pleine = hauteur_page_pleine

    def wrap(self, largeur_dispo, hauteur_dispo):
        largeur, hauteur = self.image.size
        echelle = min(largeur_dispo / largeur, hauteur_dispo / hauteur)
        place_pleine = min(largeur_dispo / largeur, self.hauteur_page_pleine / hauteur)
        if echelle < place_pleine * 0.7 and hauteur_dispo < self.hauteur_page_pleine * 0.95:
            return largeur_dispo, hauteur_dispo + 1  # trop serrée ici : page suivante
        self.l, self.h = largeur * echelle, hauteur * echelle
        self.decalage = (largeur_dispo - self.l) / 2
        return largeur_dispo, self.h

    def draw(self):
        tampon = io.BytesIO()
        self.image.save(tampon, format="JPEG", quality=88)
        tampon.seek(0)
        self.canv.drawImage(ImageReader(tampon), self.decalage, 0, width=self.l, height=self.h)
        self.canv.setStrokeColor(FILET)
        self.canv.setLineWidth(0.4)
        self.canv.rect(self.decalage, 0, self.l, self.h)


# ---------------------------------------------------------------------------
# Texte écrit dans l'application
# ---------------------------------------------------------------------------
def _paragraphes(texte, styles):
    """Blocs séparés par une ligne vide ; « # » en début de ligne : intertitre."""
    elements, bloc = [], []

    def vider():
        if bloc:
            elements.append(Paragraph("<br/>".join(escape(l) for l in bloc), styles["texte"]))
            bloc.clear()

    for ligne in (texte or "").replace("\r\n", "\n").split("\n"):
        brute = ligne.rstrip()
        if not brute.strip():
            vider()
        elif brute.lstrip().startswith("#"):
            vider()
            elements.append(Paragraph(escape(brute.lstrip().lstrip("#").strip()), styles["intertitre"]))
        else:
            # Les espaces en début de ligne (retraits) sont gardés
            retrait = len(brute) - len(brute.lstrip(" "))
            bloc.append("\u00a0" * retrait + brute.lstrip(" "))
    vider()
    return elements


# ---------------------------------------------------------------------------
# Document
# ---------------------------------------------------------------------------
class _CanevasNumerote(canvas.Canvas):
    """Écrit « Page n / N » une fois le nombre total de pages connu."""

    def __init__(self, *args, pied="", **kwargs):
        super().__init__(*args, **kwargs)
        self._pages = []
        self._pied = pied

    def showPage(self):
        self._pages.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total = len(self._pages)
        for etat in self._pages:
            self.__dict__.update(etat)
            self.setFont("Sujet", 8)
            self.setFillColor(GRIS)
            self.drawString(MARGE, 10 * mm, self._pied)
            self.drawRightString(LARGEUR - MARGE, 10 * mm, f"Page {self._pageNumber} / {total}")
            super().showPage()
        super().save()


def generer_sujet_pdf(sujet):
    """PDF A4 (BytesIO) du sujet, prêt à imprimer."""
    styles = _styles()
    etablissement = sujet.etablissement
    classe, matiere = sujet.classe, sujet.matiere

    # Hauteur de l'en-tête de la première page, mesurée sur un brouillon
    brouillon = canvas.Canvas(io.BytesIO(), pagesize=A4)
    bas_entete = _dessiner_entete_document(brouillon, LARGEUR, MARGE, LARGEUR - MARGE, HAUTEUR - MARGE, etablissement)

    haut_suite = HAUTEUR - MARGE - 9 * mm
    bas = 18 * mm
    premiere = Frame(MARGE, bas, LARGEUR - 2 * MARGE, bas_entete - 5 * mm - bas, id="premiere", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    suite = Frame(MARGE, bas, LARGEUR - 2 * MARGE, haut_suite - bas, id="suite", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    rappel = f"{(etablissement.nom or '').upper()}  ·  {sujet.intitule}  ·  {matiere.nom}  ·  {classe.nom}"

    def page_premiere(c, _doc):
        _dessiner_entete_document(c, LARGEUR, MARGE, LARGEUR - MARGE, HAUTEUR - MARGE, etablissement)

    def page_suite(c, _doc):
        c.setFont("Sujet", 8.5)
        c.setFillColor(GRIS)
        c.drawString(MARGE, HAUTEUR - MARGE, rappel[:120])
        c.setStrokeColor(FILET)
        c.setLineWidth(0.5)
        c.line(MARGE, HAUTEUR - MARGE - 3 * mm, LARGEUR - MARGE, HAUTEUR - MARGE - 3 * mm)

    tampon = io.BytesIO()
    document = BaseDocTemplate(
        tampon, pagesize=A4, title=f"{sujet.intitule} — {matiere.nom} — {classe.nom}",
        author=etablissement.nom or "", creator="Gesti-Scolaire",
        pageTemplates=[PageTemplate(id="premiere", frames=[premiere], onPage=page_premiere, autoNextPageTemplate="suite"),
                       PageTemplate(id="suite", frames=[suite], onPage=page_suite)],
    )

    contenu = [Paragraph(escape(sujet.intitule.upper()), styles["titre"]), Paragraph(escape(matiere.nom), styles["matiere"]), Spacer(1, 6 * mm)]

    enseignant = str(sujet.enseignant) if sujet.enseignant_id else ""
    annee = classe.annee_scolaire.libelle if classe.annee_scolaire_id else ""
    cases = [
        ("Classe", classe.nom), ("Année scolaire", annee),
        ("Durée", sujet.duree), ("Date", sujet.date_epreuve.strftime("%d/%m/%Y") if sujet.date_epreuve else ""),
        ("Enseignant", enseignant), ("Coefficient", f"{matiere.coefficient_defaut:g}" if matiere.coefficient_defaut else ""),
    ]
    cases = [(n, v) for n, v in cases if v]
    if cases:
        lignes = []
        for i in range(0, len(cases), 2):
            paire = cases[i:i + 2] + [("", "")] * (2 - len(cases[i:i + 2]))
            lignes.append([Paragraph(f"<b>{escape(n)}</b>  {escape(str(v))}" if n else "", styles["info"]) for n, v in paire])
        tableau = Table(lignes, colWidths=[(LARGEUR - 2 * MARGE) / 2] * 2)
        tableau.setStyle(TableStyle([
            ("BOX", (0, 0), (-1, -1), 0.6, BLEU), ("INNERGRID", (0, 0), (-1, -1), 0.4, FILET),
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
            ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5), ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ]))
        contenu += [tableau, Spacer(1, 6 * mm)]

    if sujet.consignes.strip():
        encadre = Table([[Paragraph("<b>Consignes :</b> " + "<br/>".join(escape(l) for l in sujet.consignes.strip().splitlines()), styles["consignes"])]],
                        colWidths=[LARGEUR - 2 * MARGE])
        encadre.setStyle(TableStyle([
            ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#c99700")), ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fffbeb")),
            ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 7), ("LEFTPADDING", (0, 0), (-1, -1), 8), ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ]))
        contenu += [encadre, Spacer(1, 6 * mm)]

    if sujet.fichier_contenu:
        for i, image in enumerate(_pages_du_fichier(bytes(sujet.fichier_contenu), sujet.fichier_type)):
            # Espace seulement entre deux pages : après la dernière, il ferait naître une page blanche
            contenu += ([Spacer(1, 4 * mm)] if i else []) + [ImageAjustee(image, suite._aH)]
    texte = _paragraphes(sujet.contenu, styles)
    if sujet.fichier_contenu and texte:
        texte.insert(0, Spacer(1, 4 * mm))
    contenu += texte

    pied = f"{etablissement.nom or ''} — document généré le {timezone.localtime():%d/%m/%Y à %H:%M}"
    document.build(contenu, canvasmaker=lambda *a, **k: _CanevasNumerote(*a, pied=pied, **k))
    tampon.seek(0)
    return tampon


def nom_fichier_pdf(sujet):
    import re
    import unicodedata

    brut = f"{sujet.get_type_sujet_display()}_{sujet.matiere.nom}_{sujet.classe.nom}"
    ascii_ = unicodedata.normalize("NFKD", brut).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", ascii_).strip("_").lower() + ".pdf"
