import io
from decimal import Decimal, InvalidOperation

import openpyxl
from django.db import transaction
from django.db.models import Count, F, ProtectedError, Q
from django.http import FileResponse, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.academics.models import (
    Bulletin, Evaluation, Examen, MoyenneMatiere, Note, SujetEvaluation, TableauHonneur, TypeEvaluation,
)
from apps.academics.serializers import (
    BulletinSerializer,
    EvaluationSerializer,
    ExamenSerializer,
    MoyenneMatiereSerializer,
    NoteSerializer,
    SujetEvaluationSerializer,
    TableauHonneurSerializer,
    TypeEvaluationSerializer,
)
from apps.academics.services import (
    calculer_moyenne_generale_et_rangs,
    calculer_moyennes_matiere,
    generer_pdf_bulletin,
    moyenne_ponderee,
)
from apps.core.models import Classe, Periode
from apps.core.pagination import PaginationAjustable, PaginationListeComplete
from apps.core.permissions import IsAdmin, IsAdminOrEnseignantReadWrite, IsAdminOrReadOnly
from apps.core.tenancy import EtablissementScopedMixin, classe_du_perimetre, verifier_etablissement


TYPES_EVALUATION_PAR_DEFAUT = [
    {"nom": "Interrogation", "ponderation": Decimal("1"), "ordre": 1},
    {"nom": "Devoir", "ponderation": Decimal("1"), "ordre": 2},
    {"nom": "Composition", "ponderation": Decimal("2"), "ordre": 3},
]


class TypeEvaluationViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    """Types d'évaluation et leur poids : lecture pour tous, modification par l'administration."""
    etablissement_field = "etablissement"
    queryset = TypeEvaluation.objects.all()
    serializer_class = TypeEvaluationSerializer
    permission_classes = [IsAdminOrReadOnly]
    filterset_fields = ["etablissement"]

    def perform_destroy(self, instance):
        try:
            instance.delete()
        except ProtectedError:
            raise serializers.ValidationError(
                {"detail": "Ce type est utilisé par des évaluations : supprimez-les ou changez leur type d'abord."}
            )

    @action(detail=False, methods=["post"])
    def initialiser(self, request):
        """Crée les types par défaut (Interrogation ×1, Devoir ×1, Composition ×2) s'ils n'existent pas."""
        etablissement_id = verifier_etablissement(request.user, request.data.get("etablissement"))
        if not etablissement_id:
            raise serializers.ValidationError({"etablissement": "Établissement requis."})
        for t in TYPES_EVALUATION_PAR_DEFAUT:
            TypeEvaluation.objects.get_or_create(
                etablissement_id=etablissement_id, nom=t["nom"],
                defaults={"ponderation": t["ponderation"], "ordre": t["ordre"]},
            )
        types = TypeEvaluation.objects.filter(etablissement_id=etablissement_id)
        return Response(TypeEvaluationSerializer(types, many=True).data)


class EvaluationViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    """Évaluations (colonnes du carnet de notes) et saisie groupée des notes."""
    etablissement_field = "classe__etablissement"
    etablissement_coherence = ("classe__etablissement", "matiere__etablissement", "type_evaluation__etablissement")
    serializer_class = EvaluationSerializer
    permission_classes = [IsAdminOrEnseignantReadWrite]
    filterset_fields = ["classe", "matiere", "periode", "type_evaluation"]

    def get_queryset(self):
        qs = Evaluation.objects.select_related("type_evaluation", "matiere", "classe", "periode")
        user = self.request.user
        if user.est_admin or user.est_enseignant:
            return qs
        if user.est_eleve:
            return qs.filter(classe__inscriptions__eleve__user=user).distinct()
        if user.est_parent:
            return qs.filter(classe__inscriptions__eleve__parents_lies__parent=user).distinct()
        return qs.none()

    def _enseignant(self):
        from apps.staff.models import Enseignant
        return Enseignant.objects.filter(user=self.request.user).first()

    def perform_create(self, serializer):
        serializer.save(enseignant=self._enseignant())

    def perform_update(self, serializer):
        evaluation = serializer.save()
        # Les notes recopient le type, le barème et la date de leur évaluation (utilisés par le calcul des moyennes).
        evaluation.notes.update(
            type_evaluation=evaluation.type_evaluation, bareme=evaluation.bareme,
            date_evaluation=evaluation.date_evaluation, matiere=evaluation.matiere, periode=evaluation.periode,
        )

    @action(detail=False, methods=["get"])
    def carnet(self, request):
        """Carnet de notes d'une classe pour une matière et une période :
        évaluations (colonnes), élèves (lignes), notes et moyenne pondérée de chaque élève."""
        from apps.students.models import Inscription

        user = request.user
        if not (user.est_admin or user.est_enseignant):
            raise PermissionDenied("Réservé à l'administration et aux enseignants.")
        params = request.query_params
        manquants = [p for p in ("classe", "matiere", "periode") if not params.get(p)]
        if manquants:
            raise serializers.ValidationError({p: "Paramètre requis." for p in manquants})

        classe = classe_du_perimetre(user, params["classe"])
        evaluations = list(
            self.get_queryset().filter(classe=classe, matiere_id=params["matiere"], periode_id=params["periode"])
        )
        inscriptions = (
            Inscription.objects.filter(classe=classe, statut="active")
            .select_related("eleve").order_by("eleve__nom", "eleve__prenom")
        )
        notes = Note.objects.filter(
            inscription__in=inscriptions, matiere_id=params["matiere"], periode_id=params["periode"],
        ).select_related("type_evaluation")
        par_inscription = {}
        for note in notes:
            par_inscription.setdefault(note.inscription_id, []).append(note)

        eleves = []
        for insc in inscriptions:
            notes_eleve = par_inscription.get(insc.id, [])
            moyenne = moyenne_ponderee(notes_eleve)
            eleves.append({
                "inscription": insc.id,
                "nom": f"{insc.eleve.nom} {insc.eleve.prenom}",
                "matricule": insc.eleve.matricule,
                "notes": {str(n.evaluation_id): str(n.valeur) for n in notes_eleve if n.evaluation_id},
                "notes_hors_evaluation": [n.valeur_sur_20 for n in notes_eleve if not n.evaluation_id],
                "moyenne": float(moyenne) if moyenne is not None else None,
            })
        types = TypeEvaluation.objects.filter(etablissement=classe.etablissement)
        return Response({
            "types": TypeEvaluationSerializer(types, many=True).data,
            "evaluations": EvaluationSerializer(evaluations, many=True).data,
            "eleves": eleves,
        })

    @action(detail=True, methods=["post"])
    def saisir_notes(self, request, pk=None):
        """Enregistre les notes d'une évaluation en une fois.
        Corps : {"notes": [{"inscription": id, "valeur": "14.5"}, ...]} ; une valeur vide efface la note."""
        evaluation = self.get_object()
        inscriptions_valides = {
            str(i) for i in evaluation.classe.inscriptions.filter(statut="active").values_list("id", flat=True)
        }
        erreurs, a_enregistrer, a_effacer = {}, [], []
        for ligne in request.data.get("notes") or []:
            inscription_id = str(ligne.get("inscription"))
            if inscription_id not in inscriptions_valides:
                erreurs[inscription_id] = "Cet élève n'est pas inscrit dans cette classe."
                continue
            valeur = ligne.get("valeur")
            if valeur in (None, ""):
                a_effacer.append(inscription_id)
                continue
            try:
                valeur = Decimal(str(valeur).replace(",", "."))
            except InvalidOperation:
                erreurs[inscription_id] = "Note invalide."
                continue
            if valeur < 0 or valeur > evaluation.bareme:
                erreurs[inscription_id] = f"La note doit être comprise entre 0 et {evaluation.bareme:g}."
                continue
            a_enregistrer.append((inscription_id, valeur))
        if erreurs:
            return Response(
                {"detail": "Certaines notes sont invalides.", "erreurs": erreurs}, status=status.HTTP_400_BAD_REQUEST
            )

        enseignant = self._enseignant() or evaluation.enseignant
        with transaction.atomic():
            evaluation.notes.filter(inscription_id__in=a_effacer).delete()
            for inscription_id, valeur in a_enregistrer:
                Note.objects.update_or_create(
                    evaluation=evaluation, inscription_id=inscription_id,
                    defaults={
                        "valeur": valeur, "bareme": evaluation.bareme, "matiere": evaluation.matiere,
                        "periode": evaluation.periode, "type_evaluation": evaluation.type_evaluation,
                        "date_evaluation": evaluation.date_evaluation, "enseignant": enseignant,
                    },
                )
        return Response({"enregistrees": len(a_enregistrer), "effacees": len(a_effacer)})


def _scoper_par_eleve_ou_parent(qs, user, chemin="inscription__eleve"):
    """Restreint un queryset aux données du propre profil élève (ou de l'enfant, pour un parent).
    Admin et enseignant voient tout ; les autres rôles ne voient rien."""
    if user.est_admin or user.est_enseignant:
        return qs
    if user.est_eleve:
        return qs.filter(**{f"{chemin}__user": user})
    if user.est_parent:
        return qs.filter(**{f"{chemin}__parents_lies__parent": user})
    return qs.none()


class NoteViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    etablissement_coherence = ("inscription__eleve__etablissement", "matiere__etablissement")
    serializer_class = NoteSerializer
    permission_classes = [IsAdminOrEnseignantReadWrite]
    filterset_fields = ["inscription", "matiere", "periode", "type_evaluation", "enseignant", "evaluation"]
    search_fields = ["inscription__eleve__nom", "inscription__eleve__prenom"]

    def get_queryset(self):
        qs = Note.objects.select_related("inscription__eleve", "matiere", "periode")
        return _scoper_par_eleve_ou_parent(qs, self.request.user)

    def perform_create(self, serializer):
        from apps.staff.models import Enseignant
        enseignant = Enseignant.objects.filter(user=self.request.user).first()
        serializer.save(enseignant=enseignant or serializer.validated_data.get("enseignant"))


class MoyenneMatiereViewSet(EtablissementScopedMixin, viewsets.ReadOnlyModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    serializer_class = MoyenneMatiereSerializer
    permission_classes = [IsAuthenticated]
    filterset_fields = ["inscription", "matiere", "periode"]

    def get_queryset(self):
        qs = MoyenneMatiere.objects.select_related("inscription__eleve", "matiere", "periode")
        return _scoper_par_eleve_ou_parent(qs, self.request.user)


class BulletinViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    """Bulletins. Admin/enseignant : tout. Élève/parent : uniquement les bulletins
    de leur(s) propre(s) enfant(s) (accès restreint côté requête)."""
    etablissement_field = "inscription__eleve__etablissement"
    serializer_class = BulletinSerializer
    # Tous les bulletins d'une classe en une fois (?page_size= jusqu'à 5000)
    pagination_class = PaginationListeComplete
    filterset_fields = ["inscription", "inscription__eleve", "inscription__classe", "periode", "valide"]

    def get_queryset(self):
        qs = Bulletin.objects.select_related("inscription__eleve", "inscription__classe", "periode").order_by(
            "inscription__classe__nom", F("rang").asc(nulls_last=True), "inscription__eleve__nom", "inscription__eleve__prenom", "id",
        )
        user = self.request.user
        if user.est_admin or user.est_enseignant:
            return qs
        if user.est_eleve:
            return qs.filter(inscription__eleve__user=user)
        if user.est_parent:
            return qs.filter(inscription__eleve__parents_lies__parent=user)
        return qs.none()

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy", "calculer"):
            return [IsAdmin()]
        return [IsAuthenticated()]

    @action(detail=False, methods=["post"])
    def calculer(self, request):
        """Calcule moyennes matières, moyenne générale et rangs pour une classe/période."""
        classe = classe_du_perimetre(request.user, request.data.get("classe"))
        periode = get_object_or_404(Periode, pk=request.data.get("periode"), annee_scolaire=classe.annee_scolaire)
        calculer_moyennes_matiere(classe, periode)
        bulletins = calculer_moyenne_generale_et_rangs(classe, periode)
        return Response({
            "detail": f"{len(bulletins)} bulletins calculés pour {classe.nom} - {periode.libelle}.",
            "bulletins": BulletinSerializer(bulletins, many=True).data,
        })

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """Génère et renvoie le PDF du bulletin. Ajouter ?taille=a5 pour la version compacte A5
        (générée à la volée, non archivée) ; par défaut, le format A4 officiel est généré et archivé.

        Note : le paramètre ne peut pas s'appeler "format" — c'est un nom réservé par Django
        REST Framework pour la négociation de contenu (ex: ?format=json), ce qui provoquerait
        un échec silencieux de la négociation de contenu (renvoyant à tort un 404)."""
        bulletin = self.get_object()
        format_page = "a5" if request.query_params.get("taille") == "a5" else "a4"

        if format_page == "a5":
            buffer = generer_pdf_bulletin(bulletin, format_page="a5")
            return FileResponse(buffer, as_attachment=False,
                                 filename=f"bulletin_{bulletin.inscription.eleve.matricule}_{bulletin.periode_id}_a5.pdf",
                                 content_type="application/pdf")

        generer_pdf_bulletin(bulletin)
        bulletin.refresh_from_db()
        return FileResponse(bulletin.fichier_pdf.open("rb"), as_attachment=False,
                             filename=bulletin.fichier_pdf.name.split("/")[-1], content_type="application/pdf")


class TableauHonneurViewSet(EtablissementScopedMixin, viewsets.ReadOnlyModelViewSet):
    etablissement_field = "inscription__eleve__etablissement"
    queryset = TableauHonneur.objects.select_related("inscription__eleve", "inscription__classe", "periode")
    serializer_class = TableauHonneurSerializer
    permission_classes = [IsAuthenticated]
    filterset_fields = ["periode", "niveau", "inscription__classe"]


class ExamenViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    etablissement_field = "etablissement"
    etablissement_coherence = ("etablissement", "classe__etablissement", "matiere__etablissement")
    queryset = Examen.objects.select_related("classe", "matiere", "periode").prefetch_related("surveillants")
    serializer_class = ExamenSerializer
    permission_classes = [IsAdmin]
    filterset_fields = ["etablissement", "classe", "matiere", "periode", "statut", "date_examen"]


class ExportResultatsView(viewsets.ViewSet):
    """Export des résultats d'une classe/période en PDF ou Excel."""
    permission_classes = [IsAdmin]

    @action(detail=False, methods=["get"])
    def excel(self, request):
        classe_id = request.query_params.get("classe")
        periode_id = request.query_params.get("periode")
        classe_du_perimetre(request.user, classe_id)
        bulletins = Bulletin.objects.filter(inscription__classe_id=classe_id, periode_id=periode_id).select_related(
            "inscription__eleve"
        ).order_by("rang")

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Résultats"
        ws.append(["Rang", "Matricule", "Nom", "Prénom", "Moyenne Générale", "Mention"])
        for b in bulletins:
            ws.append([b.rang, b.inscription.eleve.matricule, b.inscription.eleve.nom,
                       b.inscription.eleve.prenom, float(b.moyenne_generale or 0), b.mention])

        buffer = io.BytesIO()
        wb.save(buffer)
        buffer.seek(0)
        response = HttpResponse(
            buffer.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = "attachment; filename=resultats.xlsx"
        return response


class PremiersDeClasseView(viewsets.ViewSet):
    """Tableau d'honneur des premiers de chaque classe (lus dans les bulletins) et son affiche.

    GET  /tableau-honneur/laureats/?periode=&nombre=   lauréats par classe (nombre = 1 à 3 premiers)
    POST /tableau-honneur/calculer/  {periode}           calcule moyennes et rangs de toutes les classes
    GET  /tableau-honneur/affiche/?periode=&nombre=&fichier=png|pdf
    POST /tableau-honneur/publier/   {periode, nombre, titre, message, public_cible, epinglee}
    """

    def get_permissions(self):
        if self.action in ("calculer", "publier"):
            return [IsAdmin()]
        from apps.core.permissions import IsEnseignant

        return [IsEnseignant()]

    def _contexte(self, source):
        from apps.core.models import Etablissement

        etablissement_id = verifier_etablissement(self.request.user, source.get("etablissement"))
        if not etablissement_id:
            raise serializers.ValidationError({"etablissement": "Choisissez d'abord un établissement."})
        etablissement = get_object_or_404(Etablissement, pk=etablissement_id)
        periode = get_object_or_404(
            Periode.objects.select_related("annee_scolaire"), pk=source.get("periode"),
            annee_scolaire__etablissement=etablissement,
        )
        try:
            nombre = min(max(int(source.get("nombre") or 1), 1), 3)
        except (TypeError, ValueError):
            nombre = 1
        return etablissement, periode, nombre

    @action(detail=False, methods=["get"])
    def laureats(self, request):
        from apps.academics.tableau_honneur import laureats

        etablissement, periode, nombre = self._contexte(request.query_params)
        resultats, sans_resultats = laureats(etablissement, periode, nombre)
        return Response({
            "periode": {"id": periode.pk, "libelle": periode.libelle, "annee_scolaire": periode.annee_scolaire.libelle},
            "nombre": nombre,
            "classes": [
                {
                    "id": classe.pk, "nom": classe.nom, "niveau": classe.niveau.nom,
                    "laureats": [
                        {
                            "eleve_id": str(b.inscription.eleve_id), "prenom": b.inscription.eleve.prenom,
                            "nom": b.inscription.eleve.nom, "matricule": b.inscription.eleve.matricule,
                            "sexe": b.inscription.eleve.sexe, "moyenne": b.moyenne_generale, "rang": b.rang,
                            "effectif": b.effectif_classe, "mention": b.mention,
                            "photo": request.build_absolute_uri(b.inscription.eleve.photo.url) if b.inscription.eleve.photo else None,
                        }
                        for b in bulletins
                    ],
                }
                for classe, bulletins in resultats
            ],
            "classes_sans_resultats": [{"id": c.pk, "nom": c.nom} for c in sans_resultats],
        })

    @action(detail=False, methods=["post"])
    def calculer(self, request):
        from apps.academics.tableau_honneur import calculer_toutes_les_classes

        etablissement, periode, _ = self._contexte(request.data)
        with transaction.atomic():
            nombre = calculer_toutes_les_classes(etablissement, periode)
        return Response({"detail": f"Moyennes et rangs calculés pour {nombre} classe(s) — {periode.libelle}."})

    @action(detail=False, methods=["get"])
    def affiche(self, request):
        from apps.academics.tableau_honneur import affiche_en_octets, generer_affiche, laureats

        etablissement, periode, nombre = self._contexte(request.query_params)
        resultats, _ = laureats(etablissement, periode, nombre)
        # « fichier » et non « format » : ?format= est réservé par Django REST Framework
        format_fichier = "pdf" if request.query_params.get("fichier") == "pdf" else "png"
        contenu = affiche_en_octets(generer_affiche(etablissement, periode, resultats), format_fichier)
        reponse = HttpResponse(contenu, content_type="application/pdf" if format_fichier == "pdf" else "image/png")
        nom = f"tableau_honneur_{etablissement.sigle}_{periode.libelle}".replace(" ", "_")
        reponse["Content-Disposition"] = f'inline; filename="{nom}.{format_fichier}"'
        return reponse

    @action(detail=False, methods=["post"])
    def publier(self, request):
        """Publie l'affiche comme annonce (visible selon le public choisi), avec la liste des lauréats en texte."""
        from apps.academics.tableau_honneur import affiche_en_octets, generer_affiche, laureats, moyenne_texte, rang_texte
        from apps.communication.models import Annonce, ImageAnnonce
        from apps.communication.serializers import AnnonceSerializer

        etablissement, periode, nombre = self._contexte(request.data)
        resultats, _ = laureats(etablissement, periode, nombre)
        if not resultats:
            raise serializers.ValidationError({"detail": "Aucun lauréat pour cette période : calculez d'abord les moyennes."})
        public = request.data.get("public_cible") or "tous"
        if public not in dict(Annonce.PUBLIC_CHOICES) or public == "classe":
            raise serializers.ValidationError({"public_cible": "Public cible invalide."})

        lignes = [str(request.data.get("message") or "").strip() or
                  f"Félicitations aux meilleurs élèves du {periode.libelle} ({periode.annee_scolaire.libelle}) !", ""]
        for classe, bulletins in resultats:
            for b in bulletins:
                eleve = b.inscription.eleve
                rang = f"{rang_texte(b.rang)} — " if nombre > 1 else ""
                lignes.append(f"• {classe.nom} : {rang}{eleve.prenom} {eleve.nom.upper()} — {moyenne_texte(b.moyenne_generale)}/20")
        image = generer_affiche(etablissement, periode, resultats)
        contenu = affiche_en_octets(image, "jpeg")
        titre = str(request.data.get("titre") or "").strip() or f"Tableau d'honneur — {periode.libelle}"
        epinglee = str(request.data.get("epinglee", "true")).lower() in ("true", "1", "on")

        with transaction.atomic():
            annonce = Annonce.objects.create(
                etablissement=etablissement, auteur=request.user, titre=titre[:200], contenu="\n".join(lignes),
                public_cible=public, epinglee=epinglee,
            )
            ImageAnnonce.objects.create(
                annonce=annonce, contenu=contenu, type_mime="image/jpeg", nom_fichier=f"tableau_honneur_{periode.libelle}.jpg",
                largeur=image.width, hauteur=image.height, taille=len(contenu),
            )
        return Response(AnnonceSerializer(annonce, context={"request": request}).data, status=status.HTTP_201_CREATED)


class PassagesView(viewsets.ViewSet):
    """Passage en classe supérieure (fin d'année) : décisions par classe, modification, transfert.

    GET   /passages/?annee=            vue d'ensemble (année courante par défaut)
    POST  /passages/calculer/          recalcule les décisions automatiques
    PATCH /passages/<decision_id>/     décision du conseil de classe {decision: admis|redouble|fin_cycle|auto, motif}
    POST  /passages/transferer/        inscrit les élèves dans l'année suivante
    POST  /passages/annuler/           annule le transfert (inscriptions sans notes)
    """

    def get_permissions(self):
        if self.action == "list":
            from apps.core.permissions import IsEnseignant

            return [IsEnseignant()]
        return [IsAdmin()]

    def _annee(self, source):
        from apps.core.models import AnneeScolaire, Etablissement

        etablissement_id = verifier_etablissement(self.request.user, source.get("etablissement"))
        if not etablissement_id:
            raise serializers.ValidationError({"etablissement": "Choisissez d'abord un établissement."})
        etablissement = get_object_or_404(Etablissement, pk=etablissement_id)
        annees = AnneeScolaire.objects.filter(etablissement=etablissement)
        if source.get("annee"):
            annee = get_object_or_404(annees, pk=source.get("annee"))
        else:
            annee = annees.filter(est_courante=True).first() or annees.order_by("-date_debut").first()
            if annee is None:
                raise serializers.ValidationError({"detail": "Aucune année scolaire."})
        return etablissement, annee

    def list(self, request):
        from apps.academics.models import DecisionPassage
        from apps.academics.passages import annee_suivante, derniere_periode, libelle_decision, niveau_suivant

        etablissement, annee = self._annee(request.query_params)
        periodes = list(Periode.objects.filter(annee_scolaire=annee).order_by("numero"))
        derniere = derniere_periode(annee)
        decisions = {
            d.inscription_id: d for d in DecisionPassage.objects.filter(inscription__annee_scolaire=annee)
            .select_related("inscription_suivante__classe")
        }
        moyennes = {}
        for b in Bulletin.objects.filter(periode__annee_scolaire=annee, moyenne_generale__isnull=False).values(
                "inscription_id", "periode_id", "moyenne_generale"):
            moyennes.setdefault(b["inscription_id"], {})[b["periode_id"]] = b["moyenne_generale"]

        classes = []
        totaux = {"admis": 0, "redouble": 0, "fin_cycle": 0, "sans_resultat": 0, "transferes": 0}
        for classe in Classe.objects.filter(etablissement=etablissement, annee_scolaire=annee).select_related("niveau").order_by("niveau__ordre", "nom"):
            suivant = niveau_suivant(classe.niveau)
            eleves = []
            for insc in classe.inscriptions.filter(annee_scolaire=annee, statut="active").select_related("eleve"):
                d = decisions.get(insc.pk)
                if d is None:
                    totaux["sans_resultat"] += 1
                else:
                    totaux[d.decision] += 1
                    totaux["transferes"] += bool(d.inscription_suivante_id)
                eleves.append({
                    "inscription": str(insc.pk), "eleve": f"{insc.eleve.prenom} {insc.eleve.nom.upper()}",
                    "matricule": insc.eleve.matricule,
                    "moyennes": [moyennes.get(insc.pk, {}).get(p.pk) for p in periodes],
                    "decision": None if d is None else {
                        "id": d.pk, "decision": d.decision, "libelle": libelle_decision(d), "admis": d.est_admis,
                        "moyenne_annuelle": d.moyenne_annuelle, "rang": d.rang_annuel, "manuelle": d.manuelle, "motif": d.motif,
                        "transfere_vers": d.inscription_suivante.classe.nom if d.inscription_suivante_id else None,
                    },
                })
            eleves.sort(key=lambda e: (e["decision"] is None, e["decision"]["rang"] if e["decision"] else 0, e["eleve"]))
            classes.append({"id": classe.pk, "nom": classe.nom, "niveau": classe.niveau.nom,
                            "niveau_suivant": suivant.nom if suivant else None, "eleves": eleves})
        suivante = annee_suivante(annee)
        return Response({
            "annee": {"id": annee.pk, "libelle": annee.libelle},
            "seuil": etablissement.moyenne_passage,
            "etablissement": etablissement.pk,
            "periodes": [{"id": p.pk, "libelle": p.libelle} for p in periodes],
            "derniere_periode": derniere.libelle if derniere else None,
            "annee_suivante": suivante.libelle if suivante else None,
            "totaux": totaux,
            "classes": classes,
        })

    @action(detail=False, methods=["post"])
    def calculer(self, request):
        from apps.academics.passages import calculer_decisions_annee

        etablissement, annee = self._annee(request.data)
        with transaction.atomic():
            nombre = calculer_decisions_annee(etablissement, annee)
        return Response({"detail": f"{nombre} décision(s) calculée(s) pour {annee.libelle}."})

    def partial_update(self, request, pk=None):
        from apps.academics.models import DecisionPassage
        from apps.academics.passages import modifier_decision

        etablissement, _ = self._annee({})
        decision = get_object_or_404(DecisionPassage.objects.select_related("inscription__classe__niveau"),
                                     pk=pk, inscription__classe__etablissement=etablissement)
        modifier_decision(decision, request.data.get("decision"), request.data.get("motif", ""))
        return Response({"detail": "Décision enregistrée."})

    @action(detail=False, methods=["post"])
    def transferer(self, request):
        from apps.academics.passages import transferer

        etablissement, annee = self._annee(request.data)
        resume = transferer(etablissement, annee)
        return Response({**resume, "detail": (
            f"Transfert vers {resume['annee_suivante']} : {resume['admis']} élève(s) en classe supérieure, "
            f"{resume['redoublants']} redoublant(s), {resume['fin_cycle']} en fin de cycle."
        )})

    @action(detail=False, methods=["post"])
    def annuler(self, request):
        from apps.academics.passages import annuler_transfert

        etablissement, annee = self._annee(request.data)
        resultat = annuler_transfert(etablissement, annee)
        detail = f"{resultat['annulees']} inscription(s) de l'année suivante annulée(s)."
        if resultat["conservees"]:
            detail += f" {len(resultat['conservees'])} conservée(s) car elles ont déjà des notes."
        return Response({**resultat, "detail": detail})


class SujetEvaluationViewSet(EtablissementScopedMixin, viewsets.ModelViewSet):
    """Sujets de devoirs, compositions et examens trimestriels.

    - Enseignant : écrit ou dépose ses sujets, les envoie à l'administration ; il ne voit que les siens.
    - Administration et surveillant : voient les sujets envoyés, les téléchargent en A4 et les marquent imprimés.
      L'administration peut aussi créer un sujet pour un enseignant.
    - Élèves, parents et comptable : aucun accès (sujets confidentiels jusqu'à l'épreuve).
    """
    etablissement_field = "etablissement"
    etablissement_coherence = ("etablissement", "classe__etablissement", "matiere__etablissement")
    serializer_class = SujetEvaluationSerializer
    pagination_class = PaginationAjustable
    filterset_fields = ["classe", "matiere", "periode", "type_sujet", "statut", "enseignant"]
    search_fields = ["titre", "matiere__nom", "classe__nom", "enseignant__nom", "enseignant__prenom"]

    def get_permissions(self):
        return [PeutGererSujets()]

    def get_queryset(self):
        qs = SujetEvaluation.objects.select_related(
            "classe__annee_scolaire", "matiere", "periode", "enseignant", "etablissement", "imprime_par",
        ).defer("fichier_contenu").annotate(
            effectif_classe=Count("classe__inscriptions", filter=Q(classe__inscriptions__statut="active"), distinct=True)
        ).order_by("-created_at", "id")
        user = self.request.user
        if self.action == "pdf":
            qs = qs.defer(None)
        if user.est_enseignant:
            return qs.filter(enseignant__user=user)
        if user.est_admin:
            return qs.filter(Q(auteur=user) | ~Q(statut="brouillon"))
        if user.est_surveillant:
            return qs.exclude(statut="brouillon")
        return qs.none()

    def _modifiable(self, sujet):
        if sujet.statut == "imprime":
            raise PermissionDenied("Ce sujet est déjà imprimé : il ne peut plus être modifié.")

    def perform_create(self, serializer):
        user = self.request.user
        from apps.core.tenancy import etablissement_actif_id
        from apps.staff.models import Enseignant

        actif = etablissement_actif_id(user)
        if actif in (None, -1):
            raise PermissionDenied("Choisissez d'abord un établissement.")
        enseignant = serializer.validated_data.get("enseignant")
        if user.est_enseignant:
            enseignant = Enseignant.objects.filter(user=user, etablissement_id=actif).first()
            if enseignant is None:
                raise PermissionDenied("Votre compte n'est relié à aucune fiche enseignant de cet établissement.")
        serializer.save(etablissement_id=actif, auteur=user, enseignant=enseignant)

    def perform_update(self, serializer):
        self._modifiable(serializer.instance)
        if self.request.user.est_enseignant:
            serializer.validated_data.pop("enseignant", None)
        serializer.save()

    def perform_destroy(self, instance):
        self._modifiable(instance)
        instance.delete()

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """Le sujet mis en page en A4, avec l'en-tête de l'établissement."""
        from apps.academics.sujets import generer_sujet_pdf, nom_fichier_pdf

        sujet = self.get_object()
        return FileResponse(generer_sujet_pdf(sujet), as_attachment=False, filename=nom_fichier_pdf(sujet), content_type="application/pdf")

    @action(detail=True, methods=["post"])
    def envoyer(self, request, pk=None):
        """L'enseignant transmet le sujet : l'administration et les surveillants sont prévenus."""
        sujet = self.get_object()
        if sujet.statut != "brouillon":
            raise PermissionDenied("Ce sujet a déjà été envoyé.")
        sujet.statut, sujet.envoye_le = "envoye", timezone.now()
        sujet.save(update_fields=["statut", "envoye_le", "updated_at"])
        from apps.accounts.models import User
        from apps.communication.services import notifier_utilisateur

        auteur = str(sujet.enseignant) if sujet.enseignant_id else request.user.get_full_name()
        destinataires = User.objects.filter(
            Q(role__in=["admin", "surveillant"]), etablissements=sujet.etablissement, is_active=True,
        ).exclude(pk=request.user.pk).distinct()
        for destinataire in destinataires:
            notifier_utilisateur(destinataire, "Sujet à imprimer",
                                 f"{auteur} a envoyé le sujet « {sujet.intitule} » de {sujet.matiere.nom} pour la classe {sujet.classe.nom}.")
        return Response(self.get_serializer(sujet).data)

    @action(detail=True, methods=["post"])
    def imprime(self, request, pk=None):
        """L'administration ou le surveillant indique que les copies du sujet sont imprimées."""
        if not (request.user.est_admin or request.user.est_surveillant):
            raise PermissionDenied("Seuls l'administration et les surveillants impriment les sujets.")
        sujet = self.get_object()
        if sujet.statut == "brouillon":
            raise PermissionDenied("Ce sujet n'a pas encore été envoyé par l'enseignant.")
        sujet.statut, sujet.imprime_le, sujet.imprime_par = "imprime", timezone.now(), request.user
        sujet.save(update_fields=["statut", "imprime_le", "imprime_par", "updated_at"])
        return Response(self.get_serializer(sujet).data)


class PeutGererSujets(IsAuthenticated):
    def has_permission(self, request, view):
        u = request.user
        return super().has_permission(request, view) and (u.est_admin or u.est_enseignant or u.est_surveillant) and (
            request.method in ("GET", "HEAD", "OPTIONS") or view.action in ("imprime",) or not u.est_surveillant
        )
